// Optional Windows recovery for an existing personal installation. No account
// enrollment, browser access, chat polling or credential management here.
import { readFile, writeFile, rename, unlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { connect } from "node:net";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { defaultDataDir, instanceIdentityPath } from "./instance-identity.mjs";
import { AttentionStore } from "./attention-store.mjs";
import { createDesktopGuard,desktopProbe,readDesktopHealth } from "./attention-desktop.mjs";

const base="http://127.0.0.1:43310";
const root=fileURLToPath(new URL("../../",import.meta.url));
const file=dir=>join(dir,"attention","uptime.json");
const runner=()=>join(process.env.LOCALAPPDATA,"Cantor","Tools","OpenAI","cantor-attention","run_cantor.py");
const digest=async path=>createHash("sha256").update(await readFile(path)).digest("hex");
const config=async dir=>JSON.parse(await readFile(file(dir),"utf8").catch(()=>"null"));
async function saveConfig(dir,data) {
  const target=file(dir), temp=target+"."+process.pid+".tmp";
  try {
    await writeFile(temp,JSON.stringify(data),{mode:0o600});
    await rename(temp,target);
  } finally { await unlink(temp).catch(()=>{}); }
}
function hasSources(dir) {
  const db=new AttentionStore(dir,Date.now,{readOnly:true});
  try {
    const sources=db.config();
    return sources.wechat===true || sources.qq===true;
  } finally {db.close();}
}

export function recoveryPlan({enabled,matched,integrated,adapter,mcp,tunnel,launcher}) {
  if (!enabled || !matched) return [];
  const actions=[];
  if (integrated===false && adapter===false) actions.push("adapter");
  if (mcp===false) actions.push("mcp");
  // Give the local listener time to start. The existing launcher validates
  // the local catalog, configuration and its own binary before starting.
  if (mcp===true && tunnel===false && launcher) actions.push("tunnel");
  return actions;
}

function listening(port) {
  return new Promise(resolve=>{
    const socket=connect({host:"127.0.0.1",port});
    const finish=value=>{socket.destroy();resolve(value);};
    socket.setTimeout(1500,()=>finish(null));
    socket.on("connect",()=>finish(true));
    socket.on("error",e=>finish(e.code==="ECONNREFUSED"?false:null));
  });
}
async function host(dir) {
  const response=await fetch(base+"/health?lite=1",{redirect:"error",signal:AbortSignal.timeout(2500),
    headers:{"X-Cantor-Probe":"host"}});
  const {instanceId}=JSON.parse(await readFile(instanceIdentityPath(dir),"utf8"));
  const h=await response.json();
  if (!response.ok || !instanceId || h.instanceId!==instanceId || !h.bootId || h.service!=="agent-control") throw Error("host");
  return h.bootId;
}
async function bridgeState(dir) {
  // Only the legacy process needs an adapter. Never inspect the alert body.
  const res=await fetch(base+"/api/attention/alerts",{redirect:"error",signal:AbortSignal.timeout(2500)});
  await res.body?.cancel();
  if (res.status!==404) return {integrated:res.ok?true:null};
  const marker=await readFile(join(dir,"apps","cantor-attention.json"),"utf8").catch(e=>{
    if(e.code!=="ENOENT")throw e; return "{}";
  });
  const a=JSON.parse(marker);
  if (!a.origin) return {integrated:false,adapter:false};
  const m=/^http:\/\/127\.0\.0\.1:([1-9][0-9]{3,4})$/.exec(a.origin);
  if (!m || Number(m[1])<1024 || Number(m[1])>65535 || !/^cantor-attention-[0-9a-f]{24}$/.test(a.id)) return {};
  return {integrated:false,adapter:await listening(Number(m[1]))};
}
function launch(action,settings) {
  const env={...process.env};
  for (const k of Object.keys(env)) if (/TOKEN|PASSWORD|SECRET|API_KEY|CANTOR_EVENT_|^NODE_OPTIONS$/i.test(k)) delete env[k];
  if (settings.dns==="cloudflare") env.CANTOR_EVENT_DNS="cloudflare";
  const args=action==="tunnel"?["-B",runner(),"start"]:
    ["--no-warnings",join(root,"pc-server","scripts",action==="mcp"?"attention-mcp.mjs":"attention-compat.mjs")];
  const child=spawn(action==="tunnel"?"python.exe":process.execPath,args,{
    env,cwd:root,windowsHide:true,shell:false,stdio:"ignore"
  });
  child.on("error",()=>{});
  child.unref();
}
export async function setAttentionRecovery(enabled,options={}) {
  const dir=defaultDataDir();
  if (process.platform!=="win32" || !existsSync(join(dir,"attention","inbox.sqlite"))) throw Error("missing installation");
  if (enabled) await host(dir);
  const data={enabled,desktop:enabled && options.desktop===true};
  if (enabled && options.tunnel) data.launcherHash=await digest(runner());
  if (enabled && options.dns==="cloudflare") data.dns="cloudflare";
  await saveConfig(dir,data);
}
export async function setDesktopRecovery(enabled) {
  const dir=defaultDataDir();
  const settings=await config(dir);
  if (process.platform!=="win32" || settings?.enabled!==true) throw Error("Attention recovery not enabled");
  if (enabled) {
    await host(dir);
    const state=await desktopProbe();
    if (!["running","missing"].includes(state)) throw Error("Unable to verify installed app");
  }
  // Preserve the existing local tunnel launcher fingerprint and DNS choice.
  await saveConfig(dir,{...settings,desktop:enabled});
}
export async function monitorAttention({legacy=false,inspect=false}={}) {
  if (process.platform!=="win32" || process.env.AGENT_CONTROL_DISABLE_AUTOMATIONS ||
      Number(process.env.PORT||43310)!==43310) return {enabled:false};
  const dir=defaultDataDir();
  if (!(await config(dir))?.enabled) return {enabled:false};
  let busy=false,boot,failures=0,interval;
  const backoff=new Map();
  const desktop=createDesktopGuard({dir,stillEnabled:async()=>{
    const current=await config(dir);
    return current?.enabled===true && current.desktop===true && boot===await host(dir) && hasSources(dir);
  }});
  async function step() {
    if (busy) return;
    busy=true;
    try {
      const settings=await config(dir);
      if (settings?.enabled!==true) { clearInterval(interval);return {enabled:false}; }
      const id=await host(dir);
      if (legacy && boot && id!==boot) {clearInterval(interval);return;}
      boot=id;
      failures=0;
      const run=hasSources(dir);
      const desktopEnabled=settings.desktop===true;
      // Desktop startup can take several seconds. Do not delay the collectors
      // or the relay, and never auto-start an app from a status-only command.
      if (!inspect && desktopEnabled) void desktop(run).catch(()=>{});
      const [bridge,mcp,tunnel]=await Promise.all([
        legacy||inspect ? bridgeState(dir):{integrated:true},listening(43319),listening(43320)
      ]);
      const launcher=!!settings.launcherHash && await digest(runner()).catch(()=>null)===settings.launcherHash;
      const initialized=["mcp-owner.key","mcp-address.txt"].every(name=>existsSync(join(dir,"attention",name)));
      const actions=recoveryPlan({enabled:run,matched:true,...bridge,mcp:initialized?mcp:null,tunnel,launcher:initialized&&launcher});
      if (!inspect) for (const action of actions) {
        if (Date.now()<(backoff.get(action)||0)) continue;
        backoff.set(action,Date.now()+(action==="tunnel"?180000:60000));
        launch(action,settings);
      }
      const result={enabled:true,monitoring:run,...bridge,mcp,tunnel,launcher,actions,desktopEnabled};
      if (inspect && desktopEnabled) {
        const [state,h]=await Promise.all([desktopProbe(),readDesktopHealth(dir)]);
        const age=h ? Date.now()-h.checkedAt : -1;
        result.desktop={state,monitorFresh:age>=0 && age<90000,checkedAt:h?.checkedAt||null,
          lastCheck:h?.state||null,lastAttempt:h?.lastAttempt||null};
      }
      return result;
    } catch {
      if (legacy && ++failures>=3) clearInterval(interval);
      return {enabled:true,unavailable:true};
    } finally {busy=false;}
  }
  if (!inspect) {
    interval=setInterval(()=>void step(),30000);
    if (!legacy) interval.unref();
  }
  return step();
}
