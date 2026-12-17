import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { defaultDataDir,instanceIdentityPath } from "../src/instance-identity.mjs";
import { AttentionService } from "../src/attention-service.mjs";
import { serveAttention } from "../src/attention-compat.mjs";

const dir=defaultDataDir();
const {instanceId}=JSON.parse(await readFile(instanceIdentityPath(dir),"utf8"));
const origin="http://127.0.0.1:"+Number(process.env.PORT || 43310);
async function probe(path) {
  const res=await fetch(origin+path,{redirect:"error",signal:AbortSignal.timeout(4000)});
  return {status:res.status,body:await res.json()};
}
const health=await probe("/health?lite=1");
if (!instanceId || health.body.service!=="agent-control" || health.body.instanceId!==instanceId || !health.body.bootId)
  throw new Error("无法确认当前主机");
if ((await probe("/api/attention/alerts")).status!==404) throw new Error("主机不需要兼容服务");
const verify=process.argv.includes("--verify");
const service=new AttentionService({dataDir:dir,start:!verify});
const adapter=await serveAttention({appsDir:join(dir,"apps"),instanceId,service});
let failed=0,closing=false;
async function stop() {
  if (closing) return;
  closing=true;
  clearInterval(timer);
  await adapter.close();
  await service.close();
}
const timer=setInterval(async()=>{
  try {
    const current=await probe("/health?lite=1");
    if (current.body.bootId!==health.body.bootId || current.body.instanceId!==instanceId) return await stop();
    failed=0;
  } catch {if (++failed>=3) await stop();}
},15000);
process.once("SIGINT",stop);
process.once("SIGTERM",stop);
if (verify) {
  try {
    const apps=await probe("/api/apps");
    if (!apps.body.apps.some(a=>a.id===adapter.id)) throw new Error("主机未发现扩展");
    const response=await fetch(origin+"/apps/"+adapter.id+"/api/attention",{
      method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({instanceId,operation:"alerts",input:{}}),signal:AbortSignal.timeout(5000)
    });
    if (!response.ok || !Array.isArray((await response.json()).alerts)) throw new Error("主机转发失败");
    console.log("已验证本机转发，未触发采集和通知");
  } finally { await stop(); }
} else {
  console.log("Cantor 关注正在前台运行。按 Ctrl+C 退出，桌面主机重启时自动退出。");
}
