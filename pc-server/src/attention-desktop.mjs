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
async function inspectDesktop(action) {
  if (process.platform!=="win32" || !process.env.SystemRoot || !["Probe","Start"].includes(action)) return {state:"unavailable"};
  const executable=join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
  const env={...process.env};
  for (const k of Object.keys(env)) if (/TOKEN|PASSWORD|SECRET|API_KEY|^NODE_OPTIONS$/i.test(k)) delete env[k];
  try {
    const args=["-NoLogo","-NoProfile","-NonInteractive","-WindowStyle","Hidden","-File",helper,"-Action",action];
    if (action==="Probe") args.push("-IncludeProcessId");
    const {stdout}=await execute(executable,args,
      {windowsHide:true,shell:false,env,timeout:action==="Start"?22000:9500,maxBuffer:4096});
    const status=stdout.trim();
    const match=/^running:([1-9]\d{0,9})$/.exec(status);
    if (match && action==="Probe" && Number(match[1])<=0x7fffffff) return {state:"running",pid:Number(match[1])};
    return {state:states.has(status)?status:"unknown"};
  } catch {return {state:"unknown"};}
}

export async function desktopProbe(action="Probe") {
  return (await inspectDesktop(action)).state;
}

// Reuse only a verified positive result. Signal zero checks liveness without
// sending a signal. A failed check is never evidence that we should launch.
// Re-check the package path and login session periodically to bound PID reuse.
export function createDesktopProbe({inspect=inspectDesktop,now=Date.now,
    alive=pid=>process.kill(pid,0)}={}) {
  let verified=null;
  return async action=>{
    const at=now();
    if (action==="Probe" && verified && at>=verified.last && at-verified.last<=90000 &&
        at-verified.since<600000) {
      try {
        if (alive(verified.pid)) {
          verified.last=at;
          return "running";
        }
      } catch { /* Process exited or access changed. Recheck with Windows. */ }
    }
    verified=null;
    const {state,pid}=await inspect(action);
    if (action==="Probe" && state==="running" && Number.isSafeInteger(pid) && pid>0 && pid<=0x7fffffff) {
      verified={pid,since:at,last:at};
    }
    return state;
  };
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
export function createDesktopGuard({dir,stillEnabled,probe,now=Date.now,
    load=()=>readDesktopHealth(dir),save=data=>saveHealth(dir,data)}) {
  let check=probe ?? createDesktopProbe({now});
  let lastAttempt,missingSince=null,inFlight;
  async function step(enabled) {
    if (lastAttempt===undefined) lastAttempt=(await load())?.lastAttempt||0;
    const checkedAt=now();
    if (lastAttempt>checkedAt) lastAttempt=0;
    if (!enabled && !probe) check=createDesktopProbe({now});
    let state=enabled?await check("Probe"):"paused";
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
        state=await check("Start");
      } else state="paused";
    }
    const data={state,checkedAt,lastAttempt};
    await save(data);
    return data;
  }
  return enabled=>inFlight??=step(enabled).finally(()=>{inFlight=null;});
}
