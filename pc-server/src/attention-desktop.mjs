import { execFile } from "node:child_process";
import { readFile, writeFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute=promisify(execFile);
const helper=fileURLToPath(new URL("../scripts/attention-desktop.ps1",import.meta.url));
const minDelay=30000, cooldown=300000;
const heartbeat=dir=>join(dir,"attention","desktop-health.json");
const states=new Set(["running","missing","unavailable","unknown","starting","started","paused","waiting","cooldown"]);

// Probe only the desktop client. This is not evidence of a signed-in session
// or of Dot's cloud-to-computer permission.
export async function desktopProbe(action="Probe") {
  if (process.platform!=="win32" || !process.env.SystemRoot || !["Probe","Start"].includes(action)) return "unavailable";
  const executable=join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
  const env={...process.env};
  for (const k of Object.keys(env)) if (/TOKEN|PASSWORD|SECRET|API_KEY|^NODE_OPTIONS$/i.test(k)) delete env[k];
  try {
    const {stdout}=await execute(executable,["-NoLogo","-NoProfile","-NonInteractive","-File",helper,"-Action",action],
      {windowsHide:true,shell:false,env,timeout:action==="Start"?22000:9500,maxBuffer:4096});
    const status=stdout.trim();
    return states.has(status)?status:"unknown";
  } catch {return "unknown";}
}

export async function readDesktopHealth(dir) {
  try {
    const {state,checkedAt,lastAttempt}=JSON.parse(await readFile(heartbeat(dir),"utf8"));
    if (!states.has(state) || !Number.isSafeInteger(checkedAt) || !Number.isSafeInteger(lastAttempt)) return null;
    return {state,checkedAt,lastAttempt};
  } catch {return null;}
}

async function saveHealth(dir,data) {
  const path=heartbeat(dir), temp=path+"."+process.pid+".tmp";
  try {
    await writeFile(temp,JSON.stringify(data),{mode:0o600});
    await rename(temp,path);
  } finally {await unlink(temp).catch(()=>{});}
}

// A missed probe is never grounds to open a window. Two positive absence
// checks must be consecutive, with a final opt-in and host check at launch.
export function createDesktopGuard({dir,stillEnabled,probe=desktopProbe,now=Date.now,
    load=()=>readDesktopHealth(dir),save=data=>saveHealth(dir,data)}) {
  let lastAttempt,missingSince=null,inFlight;
  async function step(enabled) {
    if (lastAttempt===undefined) lastAttempt=(await load())?.lastAttempt||0;
    const checkedAt=now();
    if (lastAttempt>checkedAt) lastAttempt=0;
    let state=enabled?await probe("Probe"):"paused";
    if (state!=="missing") missingSince=null;
    else if (lastAttempt && checkedAt-lastAttempt<cooldown) {
      missingSince=null;
      state="cooldown";
    } else if (missingSince===null || checkedAt<missingSince || checkedAt-missingSince>90000) {
      missingSince=checkedAt;
      state="waiting";
    } else if (checkedAt-missingSince<minDelay) state="waiting";
    else {
      missingSince=null;
      if (await stillEnabled()) {
        lastAttempt=checkedAt;
        await save({state:"starting",checkedAt,lastAttempt});
        state=await probe("Start");
      } else state="paused";
    }
    const data={state,checkedAt,lastAttempt};
    await save(data);
    return data;
  }
  return enabled=>inFlight??=step(enabled).finally(()=>{inFlight=null;});
}
