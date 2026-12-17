// Optional offline integration test with the official OpenAI tunnel-client.
// No user profile, hosted control plane, live collector, account or mobile device.
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { AttentionStore } from "../src/attention-store.mjs";
import { serveAttentionMcp } from "../src/attention-mcp.mjs";
import { createAlertPoller } from "../public/mobile-attention.js";
import { readTunnelProgress } from "../src/attention-tunnel-status.mjs";

const dir=await mkdtemp(join(tmpdir(),"cantor-offline-tunnel-"));
const db=new AttentionStore(dir);
const writer=new AttentionStore(dir);
const packets=[];
const server=await serveAttentionMcp({store:db,key:randomBytes(32),send:async(_url,packet)=>{
  const data=JSON.parse(packet.body);
  if (data.type==="verification") return {status:200,challenge:data.challenge};
  packets.push(data);
  return {status:200};
}});
const exe=process.argv[2] || "tunnel-client";
const healthFile=join(dir,"fixture-health.url");
const proxy=spawn(exe,["dev","proxy","--print-json","--listen","127.0.0.1:0",
  "--mcp-server-url",server.origin+server.endpoint,"--duration","35s","--health-url-file",healthFile],
  {windowsHide:true,stdio:["ignore","pipe","ignore"]});
const closed=once(proxy,"close").catch(()=>{});
try {
  let buffer="";
  const ready=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error("Tunnel readiness timeout")),15000);
    const finish=conn=>{
      clearTimeout(timer);
      if (!conn) reject(new Error("Unable to start local tunnel-client dev proxy"));
      else resolve(conn);
    };
    proxy.once("error",()=>finish());
    proxy.once("close",()=>finish());
    proxy.stdout.on("data",chunk=>{
      buffer+=chunk;
      if (buffer.length>8192) return finish();
      try { finish(JSON.parse(buffer)); } catch {}
    });
  });
  const url=new URL(ready.mcp_url);
  assert.equal(url.hostname,"127.0.0.1");
  assert.equal(url.protocol,"http:");
  const localHealth=new URL((await readFile(healthFile,"utf8")).trim());
  assert.equal(localHealth.hostname,"127.0.0.1");
  assert.equal(localHealth.protocol,"http:");
  console.log("PASS  OpenAI tunnel-client dev proxy on loopback");
  let next=0;
  let session;
  async function rpc(method,params={},notice=false) {
    const payload={jsonrpc:"2.0",method,params};
    if (!notice) payload.id=++next;
    const headers={"Content-Type":"application/json",Accept:"application/json, text/event-stream"};
    if (session) headers["Mcp-Session-Id"]=session;
    if (method!=="initialize") headers["MCP-Protocol-Version"]="2025-03-26";
    const r=await fetch(url,{method:"POST",headers,body:JSON.stringify(payload),redirect:"error",
      signal:AbortSignal.timeout(6500)});
    assert.ok(r.ok,method+" HTTP "+r.status);
    session=r.headers.get("Mcp-Session-Id") || session;
    if (notice) {await r.text();return;}
    const text=await r.text();
    const body=r.headers.get("content-type")?.includes("text/event-stream") ?
      text.split(/\r?\n/).find(row=>row.startsWith("data:"))?.slice(5) : text;
    const response=JSON.parse(body);
    assert.equal(response.id,payload.id);
    assert.ok(!response.error,method+" JSON-RPC error "+response.error?.code);
    return response.result;
  }
  const meta=await rpc("initialize",{protocolVersion:"2025-03-26",capabilities:{},
    clientInfo:{name:"offline-test",version:"1"}});
  assert.ok(meta.capabilities.events);
  await rpc("notifications/initialized",{},true);
  const tools=await rpc("tools/list");
  assert.deepEqual(tools.tools.map(i=>i.name),["cantor_connection"]);
  const catalog=await rpc("events/list");
  assert.equal(catalog.events[0].name,"cantor.preview.changed");
  const health=await readTunnelProgress(Number(localHealth.port));
  assert.equal(health.state,"responding");
  assert.ok(Object.keys(health).every(k=>["state","last","receivedCommand"].includes(k)));
  if (health.receivedCommand!==undefined) assert.equal(health.receivedCommand,true);
  console.log("PASS  confirmed local control-plane response and redacted health");
  console.log("PASS  initialize, tools/list, events/list");
  const filter={name:catalog.events[0].name,arguments:{},delivery:{mode:"webhook",url:"https://test.openai.com/fixture"}};
  const secret="whsec_"+randomBytes(32).toString("base64");
  writer.configure({wechat:true,qq:true,tray:false,generation:0});
  await rpc("events/subscribe",{...filter,delivery:{...filter.delivery,secret}});
  const status=await rpc("tools/call",{name:"cantor_connection",arguments:{}});
  assert.equal(JSON.parse(status.content[0].text).subscribed,true);
  console.log("PASS  subscribe and simulated signed challenge");
  for (const source of ["wechat","qq"]) {
    for (const preview of ["baseline","fictional content","fictional content"]) {
      writer.scan({[source]:{status:"ok",count:1,recognized:1,readable:1,
        rows:[{name:"fictional chat",preview}]}},1);
    }
  }
  const deadline=Date.now()+5500;
  while(packets.length<2 && Date.now()<deadline) await delay(50);
  assert.equal(packets.length,2);
  assert.doesNotMatch(JSON.stringify(packets),/fictional|wechat|qq|whsec_/);
  for (const packet of packets) {
    assert.deepEqual(Object.keys(packet.data),["id"]);
    const row=db.readSignal(packet.data.id);
    db.decide({...row,action:row.source==="qq"?"notify":"archive",summary:"fixture"});
  }
  const notifications=[];
  const poll=createAlertPoller({get:async()=>({alerts:writer.alerts()}),ready:()=>true,
    deliver:item=>{notifications.push(item);return true;},storage:{getItem:()=>null,setItem:()=>{}}});
  await poll();
  await poll();
  assert.equal(notifications.length,1);
  assert.deepEqual(db.status().dot.acceptedBySource,{wechat:1,qq:1});
  assert.deepEqual(db.status().dot.statesAfterDelivery,{archive:1,notify:1});
  assert.doesNotMatch(JSON.stringify(notifications),/fictional|fixture/);
  console.log("PASS  two local changes, one silent decision, one simulated mobile alert with deduplication");
  await rpc("events/unsubscribe",filter);
  assert.equal(db.status().dot.subscribed,false);
  console.log("PASS  unsubscribe");
} finally {
  if (proxy.exitCode===null) proxy.kill();
  await closed;
  await server.close();
  writer.close();
  db.close();
  await rm(dir,{recursive:true,force:true});
}
