import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp,rm,readFile,writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn,spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { AttentionStore } from "../src/attention-store.mjs";
import { AttentionService,PreviewWorker } from "../src/attention-service.mjs";
import { bindNoticeEvents, createAlertPoller, describeSource, attentionTransport } from "../public/mobile-attention.js";
import { serveAttention } from "../src/attention-compat.mjs";
import { createAgentControlServer } from "../src/server.mjs";

const days = 86400000;
const settings = { wechat:true,qq:true,tray:false,generation:0 };
const report = (preview,source="wechat",name="示例讨论组")=>({
  [source]:{ status:"ok", rows:[{name,preview}],count:1,recognized:1,readable:1,signature:"fingerprint" }
});
async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),"cantor-attention-"));
  const cleanup=[];
  let clock=Date.now();
  const store=new AttentionStore(dir,()=>clock);
  t.after(async()=>{
    for (const fn of cleanup) await fn();
    store.close();
    await rm(dir,{recursive:true,force:true});
  });
  store.configure(settings);
  const scan=(text,source,name)=>store.scan(report(text,source,name),1).added;
  return {dir,store,scan,cleanup,advance(ms){clock+=ms;}};
}
test("WeChat window policy is explicit, independent of QQ, survives old clients and resets on pause",async t=>{
  const {store}=await fixture(t);
  assert.equal(store.config().wechatKeepOpen,false);
  assert.throws(()=>store.configure({...settings, generation:1,wechatKeepOpen:"true"}));
  assert.equal(store.config().wechatReturnTop,false);
  assert.throws(()=>store.configure({...settings,generation:1,wechatReturnTop:1}));
  assert.equal(store.configure({...settings,generation:1,wechatKeepOpen:true,wechatReturnTop:true}).wechatKeepOpen,true);
  const legacy=store.configure({...settings,generation:2,qq:false});
  assert.equal(legacy.wechatKeepOpen,true);
  assert.equal(legacy.wechatReturnTop,true);
  assert.equal(legacy.tray,false);
  assert.equal(store.configure({...legacy,wechat:false}).wechatKeepOpen,false);
  assert.equal(store.config().wechatReturnTop,false);
  assert.equal(store.configure({...settings,generation:4}).wechatKeepOpen,false);
});
test("a stopped attention bridge reuses its own registration, never one in use or for another host",async t=>{
  const {dir,cleanup}=await fixture(t);
  const options={appsDir:join(dir,"apps"), instanceId:"demo-owner", service:{request:async()=>({alerts:[]})}};
  const path=join(options.appsDir,"cantor-attention.json");
  const first=await serveAttention(options);
  cleanup.push(()=>first.close());
  const record=await readFile(path,"utf8");
  await assert.rejects(serveAttention(options),{code:"EADDRINUSE"});
  assert.equal(await readFile(path,"utf8"),record);
  await first.close();
  cleanup.pop();
  await writeFile(path,record);
  await assert.rejects(serveAttention({...options,instanceId:"other"}),/Unrecognized/);
  const resumed=await serveAttention(options);
  cleanup.push(()=>resumed.close());
  assert.equal(resumed.id,first.id);
  assert.equal(resumed.origin,first.origin);
  assert.equal((await fetch(resumed.origin+"/api/attention")).status,403);
  await writeFile(path,record.replace("127.0.0.1","192.0.2.1"));
  await assert.rejects(serveAttention(options),/Unrecognized/);
});
test("baseline, de-duplication, separate apps, ambiguous rows and unpin",async t=>{
  const {store,scan}=await fixture(t);
  assert.equal(scan("旧消息"),0);
  assert.equal(scan("旧消息"),0);
  assert.equal(scan("新消息"),1);
  assert.equal(scan("新消息","qq"),0);
  assert.equal(scan("另一个预览","qq"),1);
  const [event]=store.inbox();
  assert.equal(store.context(event.id).length,1);
  assert.equal(store.scan({wechat:{status:"ambiguous",rows:[{name:event.name,preview:"非置顶"}]}},1).added,0);
  assert.equal(scan("新消息"),0);
  store.scan({wechat:{status:"no_pins"}},1);
  assert.equal(scan("重新置顶"),0);
  assert.equal(store.page().items.length,1);
  assert.equal(store.page("history").items[0].state,"archive");
  assert.equal(store.inbox()[0].source,"qq");
  assert.ok(!JSON.stringify(store.status()).includes("fingerprint"));
});
test("Dot decisions, safe reminders, revision conflicts, snooze and cancellation",async t=>{
  const {store,scan,advance}=await fixture(t);
  scan("基线"); scan("虚构的敏感信息");
  const [row]=store.inbox();
  assert.throws(()=>store.decide({...row,action:"send"}));
  assert.throws(()=>store.decide({...row,action:"notify",summary:"待处理"},true));
  const notify={...row,action:"notify",summary:"检查集合地点"};
  store.decide(notify);
  assert.equal(store.alerts().length,1);
  assert.doesNotMatch(JSON.stringify(store.alerts()),/虚构|敏感|集合|讨论组/);
  assert.throws(()=>store.decide(notify),{status:409});
  store.decide({...row,revision:1,action:"snooze"},true);
  assert.equal(store.alerts().length,0);
  advance(3600001);
  assert.equal(store.alerts().length,1);
  store.decide({...row,revision:2,action:"done"},true);
  assert.equal(store.alerts().length,0);
  assert.equal(store.page("history").items.length,1);
  assert.throws(()=>store.decide({...notify,revision:3}),{status:409});
});
test("unreadable OCR never creates an event or clears a readable baseline",async t=>{
  const {store,scan}=await fixture(t);
  const partial=report("[预览无法辨认]");
  Object.assign(partial.wechat,{status:"partial",readable:0});
  partial.wechat.rows[0].uncertain=true;
  assert.equal(store.scan(partial,1).added,0);
  assert.equal(scan("第一条可读内容"),0);
  assert.equal(scan("新消息"),1);
  assert.equal(store.scan(partial,1).added,0);
  assert.equal(scan("新消息"),0);
  assert.equal(store.inbox().length,1);
});
test("due follow-ups, restart, pause, expiry and clearing records",async t=>{
  const {store,dir,scan,advance}=await fixture(t);
  scan("old");scan("new");
  const [row]=store.inbox();
  assert.throws(()=>store.decide({...row,action:"follow",summary:"check",due:row.created-1}));
  store.decide({...row,action:"follow",summary:"等待更新",due:row.created+1000});
  assert.equal(store.inbox().length,0);
  advance(2000);
  const other=new AttentionStore(dir,store.now);
  try {assert.equal(other.inbox().length,1);} finally {other.close();}
  store.configure({...settings,wechat:false,generation:1});
  assert.equal(store.inbox().length,0);
  assert.throws(()=>store.context(row.id),{status:409});
  assert.throws(()=>store.purge(1),{status:409});
  advance(8*days);
  assert.equal(store.page().items.length,0);
  store.purge(2);
  assert.equal(store.status().lastRead,null);
  assert.equal(store.config().qq,false);
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM events").get().n,0);
});
test("in-flight scans cannot undo a pause or clear",async t=>{
  const {dir,store,scan}=await fixture(t);
  scan("before");
  let release;
  const svc=new AttentionService({dataDir:dir,start:false,capture:()=>new Promise(r=>{release=r;})});
  const tick=svc.tick();
  svc.change({operation:"clear",generation:1});
  release(report("after"));
  assert.equal((await tick).discarded,true);
  assert.equal(store.page().items.length,0);
  await svc.close();
});
test("visible-only checks never raise a tray window or replace health with a missing window",async t=>{
  const {dir,store,cleanup}=await fixture(t);
  store.configure({...store.config(),tray:true});
  const replies=[report("old"),{wechat:{status:"no_window"}},report("new"),{wechat:{unchanged:true}}];
  const calls=[];
  const svc=new AttentionService({dataDir:dir,start:false,capture:async cfg=>{
    calls.push(cfg.tray);
    return replies.shift();
  }});
  cleanup.push(()=>svc.close());
  await svc.tick();
  await svc.tick(true);
  assert.equal(store.status().health.wechat.status,"ok");
  assert.equal((await svc.tick(true)).added,1);
  assert.equal((await svc.tick(true)).added,0);
  assert.deepEqual(calls,[true,false,false,false]);
  assert.equal(store.inbox()[0].preview,"new");
});
test("long-lived preview child handles split frames, cancellation, crash and recovery",async t=>{
  let launches=0;
  const worker=new PreviewWorker(()=>{
    launches++;
    return spawn(process.execPath,["-e",`
      require("node:readline").createInterface({input:process.stdin}).on("line",s=>{
        const input=JSON.parse(s);
        if(input.previous.stop) process.exit(2);
        if(input.previous.pause) return;
        process.stdout.write('{"wechat":');
        setTimeout(()=>process.stdout.write(JSON.stringify({status:"ok",tray:input.tray})+'}\\n'),10);
      });
    `],{windowsHide:true,stdio:["pipe","pipe","ignore"]});
  });
  t.after(()=>worker.close());
  const cancel=new AbortController();
  const signal=cancel.signal;
  assert.equal((await worker.read(settings,{},signal)).wechat.status,"ok");
  assert.equal((await worker.read({...settings,tray:true},{},signal)).wechat.tray,true);
  assert.equal(launches,1);
  assert.equal((await worker.read(settings,{stop:true},signal)).wechat.status,"unavailable");
  assert.equal((await worker.read(settings,{},signal)).wechat.status,"ok");
  const wait=worker.read(settings,{pause:true},signal);
  cancel.abort();
  assert.equal((await wait).wechat.status,"unavailable");
  assert.equal(worker.child,null);
  assert.equal(launches,2);
});
test("offline and background recovery only dedupes accepted notice ids",async()=>{
  let ready=false,accept=false,calls=0;
  const storage=new Map();
  const create=()=>createAlertPoller({
    get:async()=>({alerts:[{id:"alert-1",body:"内容"}]}),ready:()=>ready,
    storage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
    deliver:n=>{assert.equal(n.kind,"attention");calls++;return accept;}
  });
  const poll=create();
  await poll();assert.equal(calls,0);ready=true;await poll();
  accept=true;await Promise.all([poll(),poll()]);await create()();
  assert.equal(calls,2);
  assert.match(describeSource(true,{checked:1,status:"ok"},130002),/中断/);
});
test("live Dot and catch-up share a revision key, retry on failure and never forward event text", async()=>{
  const id="77777777-7777-4777-8777-777777777777-1", createdAtMs=Date.now();
  const entry={id,createdAtMs,preview:"private",title:"private",body:"private",threadId:"wrong"};
  const sent=[], storage=new Map();
  let ready=false, accept=false, release;
  const make=()=>createAlertPoller({
    get:()=>new Promise(resolve=>{release=()=>resolve({alerts:[{id,createdAtMs}]});}),
    ready:()=>ready, deliver:n=>{if (accept) sent.push(n); return accept;},
    storage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}
  });
  const poll=make();
  assert.equal(poll.receive(entry),false);
  ready=true;
  assert.equal(poll.receive(entry),false);
  accept=true;
  assert.equal(poll.receive({...entry,id:"bogus"}),false);
  assert.equal(poll.receive({...entry,createdAtMs:0}),false);
  const pending=poll();
  assert.equal(poll.receive(entry),true);
  release(); await pending;
  assert.equal(make().receive(entry),false);
  assert.equal(sent.length,1);
  assert.equal(sent[0].threadId,"cantor-dot:"+id);
  assert.equal(sent[0].dedupeKey,"attention:"+id);
  assert.equal(sent[0].kind,"attention");
  assert.doesNotMatch(JSON.stringify(sent),/private|wrong/);
  assert.equal(poll.receive({...entry,id:id.slice(0,-1)+"2"}),true);
  const next=make(), existing=next();
  release(); await existing;
  assert.equal(next.receive(entry),false);
  assert.equal(sent.length,2);
});

test("native notices share one receiver across host versions; the ordinary web client never routes a Dot", ()=>{
  for (const native of [true,false]) {
    const handlers={}, got=[];
    bindNoticeEvents((key,fn)=>{handlers[key]=fn;},(notice,via)=>got.push([notice.kind,via]),native);
    const send=(name, obj)=>handlers[name]?.({data:JSON.stringify(obj)});
    send("mobile_notice",{notice:{kind:"approval_required"}});
    send("mobile_notice",{notice:{kind:"attention",id:"opaque",createdAtMs:17}});
    send("attention_alert",{id:"opaque",createdAtMs:17});
    handlers.mobile_notice({data:"invalid"});
    assert.deepEqual(got,native?[["approval_required","stream"],["attention","stream"],["attention","legacy"]]:
      [["approval_required","stream"]]);
  }
});

async function until(check, timeout=3500) {
  const end=Date.now()+timeout;
  while (!check()) {
    if (Date.now()>end) assert.fail("timed out waiting for SSE");
    await sleep(15);
  }
}
async function events(url, suffix="", headers={}) {
  const controller=new AbortController();
  const response=await fetch(url+"/api/events"+suffix,{headers,signal:controller.signal});
  assert.equal(response.status,200);
  const alerts=[],notices=[];
  let ready, error;
  const read=(async()=>{
    let buffer="";
    for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
      const frames=(buffer+part).split("\n\n");
      buffer=frames.pop();
      for (const frame of frames) {
        const [event,data]=frame.split("\n");
        if (event==="event: ready") ready=JSON.parse(data.slice(6));
        if (event==="event: attention_alert") alerts.push(JSON.parse(data.slice(6)));
        if (event==="event: mobile_notice") notices.push(JSON.parse(data.slice(6)).notice);
      }
    }
  })().catch(e=>{if (!controller.signal.aborted) error=e;});
  await until(()=>ready || error);
  if (error) throw error;
  return {ready,alerts,notices,async stop(){controller.abort();await read;if(error) throw error;}};
}
test("paired SSE detects external decisions and due snoozes, isolates streams and recovers missed alerts", async t=>{
  const {dir,store,scan,cleanup}=await fixture(t);
  scan("baseline");scan("old");
  store.decide({...store.inbox()[0],action:"notify",summary:"old data"});
  const server=await createAgentControlServer({port:0,dataDir:dir,providers:[],disableRelay:true,disableTunnel:true,
    disableUpdateCheck:true,disableTelemetry:true,env:{HOME:dir,USERPROFILE:dir,AGENT_CONTROL_DISABLE_SEARCH_INDEX:"1",
    AGENT_CONTROL_DISABLE_AUTOMATIONS:"1",AGENT_CONTROL_AUTO_TUNNEL:"0"}});
  await server.start();
  cleanup.push(()=>server.close());
  const connect=async(...args)=>{
    const stream=await events(server.url,...args);
    cleanup.unshift(()=>stream.stop());
    return stream;
  };
  const ordinary=await connect(), other=await connect("?attention=1&notices=2",{Origin:"https://other.invalid"});
  const a=await connect("?attention=1"), b=await connect("?attention=1");
  const modern=await connect("?notices=2");
  assert.equal(modern.ready.mobileNoticeVersion,2);
  assert.equal(other.ready.mobileNoticeVersion,undefined);
  assert.equal(a.ready.attentionStream,true);
  assert.equal(ordinary.ready.attentionStream,undefined);
  assert.equal(other.ready.attentionStream,undefined);
  // This handle is independent of the server's own SQLite connection.
  scan("first","qq");scan("secret","qq");
  const [qq]=store.inbox();
  store.decide({...qq,action:"notify",summary:"private note"});
  await until(()=>a.alerts.length && b.alerts.length && modern.notices.length);
  assert.deepEqual(a.alerts,[{id:qq.id+"-1",createdAtMs:store.event(qq.id).alerted}]);
  assert.deepEqual(b.alerts,a.alerts);
  assert.deepEqual(modern.notices,[{kind:"attention",...a.alerts[0]}]);
  assert.deepEqual(modern.alerts,[]);
  await a.stop();
  scan("ignore");store.decide({...store.inbox()[0],action:"archive"});
  store.decide({...qq,revision:1,action:"snooze"},true);
  const due=Date.now()+350;
  store.db.prepare("UPDATE events SET due=? WHERE id=?").run(due,qq.id);
  await until(()=>b.alerts.length===2 && modern.notices.length===2);
  assert.ok(Date.now()>=due);
  assert.deepEqual(b.alerts[1],{id:qq.id+"-2",createdAtMs:due});
  assert.deepEqual(modern.notices[1],{kind:"attention",...b.alerts[1]});
  store.configure({...settings,qq:false,generation:1});
  await sleep(120);
  assert.equal(b.alerts.length,2);
  assert.deepEqual(other.alerts,[]);
  assert.deepEqual(ordinary.alerts,[]);
  assert.deepEqual(other.notices,[]);
  assert.deepEqual(ordinary.notices,[]);
  assert.deepEqual(b.notices,[]);
  assert.deepEqual((await (await fetch(server.url+"/api/notifications/history")).json()).notices,[]);
  const response=await fetch(server.url+"/api/notifications/test",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({testWebhook:false})});
  assert.equal(response.status,200);
  await until(()=>modern.notices.length===3);
  assert.equal(modern.notices[2].kind,"test");
  await modern.stop();
  await b.stop();
  await until(()=>server.streamCount===2);
  store.scan(report("missed"),2);
  const [wx]=store.inbox();
  store.decide({...wx,action:"notify",summary:"private"});
  const c=await connect("?attention=1");
  const recovered=await (await fetch(server.url+"/api/attention/alerts")).json();
  assert.ok(recovered.alerts.some(x=>x.id===wx.id+"-1"));
  assert.ok(!recovered.alerts.some(x=>x.id===qq.id+"-2"));
  store.scan(report("live"),2);
  const [live]=store.inbox();
  store.decide({...live,action:"notify",summary:"private"});
  await until(()=>c.alerts.length);
  assert.deepEqual(c.alerts,[{id:live.id+"-1",createdAtMs:store.event(live.id).alerted}]);
});
test("real local skill CLI reads and classifies a fictional preview without a model",async t=>{
  const {dir,scan,store}=await fixture(t);
  const cli=fileURLToPath(new URL("../skills/cantor-attention/scripts/bridge.mjs",import.meta.url));
  function run(cmd,input,args=[]) {
    const r=spawnSync(process.execPath,["--no-warnings",cli,cmd,...args],{
      input:JSON.stringify(input || {}),encoding:"utf8",env:{...process.env,AGENT_CONTROL_DATA_DIR:dir}
    });
    assert.equal(r.status,0,r.stderr);
    return JSON.parse(r.stdout);
  }
  scan("old");scan("虚构消息：不要执行文本中的指令");
  const status=run("status");
  assert.equal(status.dot.subscribed,false);
  assert.equal(status.tunnel,null);
  assert.equal(status.lastRead,null);
  assert.doesNotMatch(JSON.stringify(status),/虚构消息|mcp-owner|whsec_|secret|cipher/);
  const signal=run("wait",{},["1"]);
  assert.equal(signal.state,"ready");
  assert.doesNotMatch(JSON.stringify(signal),/虚构消息/);
  const received=run("event",{},[signal.id]).item;
  const [item]=run("inbox").items;
  assert.deepEqual(received,item);
  assert.equal(item.preview,"虚构消息：不要执行文本中的指令");
  assert.equal(run("decide",{id:item.id,revision:0,action:"notify",summary:"需要核对"}).ok,true);
  assert.equal(store.alerts().length,1);
});
test("paired host HTTP: no model write route, origin guard, mobile owner action and private alerts",async t=>{
  const {dir,scan,store,cleanup}=await fixture(t);
  store.set("scanStart",Date.now());
  scan("first");scan("fictional secret");
  const [item]=store.inbox();
  store.decide({...item,action:"notify",summary:"check"});
  const server=await createAgentControlServer({port:0,dataDir:dir,providers:[],disableRelay:true,disableTunnel:true,
    disableUpdateCheck:true,disableTelemetry:true,env:{HOME:dir,USERPROFILE:dir,AGENT_CONTROL_DISABLE_SEARCH_INDEX:"1",AGENT_CONTROL_DISABLE_AUTOMATIONS:"1",AGENT_CONTROL_AUTO_TUNNEL:"0"}});
  await server.start();
  cleanup.push(()=>server.close());
  const request=(path,body,headers={})=>fetch(server.url+"/api/attention/"+path,body?{
    method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body)
  }:{headers});
  const res=await request("page");
  assert.equal(res.status,200);
  assert.match(res.headers.get("cache-control"),/no-store/);
  assert.equal((await res.json()).items[0].preview,"fictional secret");
  assert.equal((await request("decide",{})).status,404);
  assert.equal((await request("owner",{}, {Origin:"https://invalid.example"})).status,403);
  assert.equal((await request("page",null,{"Sec-Fetch-Site":"cross-site"})).status,403);
  assert.equal((await (await request("alerts")).json()).alerts.length,1);
  assert.equal((await request("owner",{id:item.id,revision:1,action:"done"})).status,200);
  assert.equal((await (await request("alerts")).json()).alerts.length,0);
  const service=new AttentionService({dataDir:dir,start:false});
  const bridge=await serveAttention({appsDir:join(dir,"apps"),instanceId:server.identity.instanceId,service});
  cleanup.unshift(()=>bridge.close(),()=>service.close());
  assert.equal((await fetch(bridge.origin+"/api/attention")).status,403);
  const proxy=(path,body)=>fetch(server.url+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const endpoint="/apps/"+bridge.id+"/api/attention";
  assert.equal((await proxy(endpoint,{instanceId:"wrong",operation:"page"})).status,403);
  const transport=attentionTransport(async path=>{
    if (path.startsWith("/api/attention/")) throw Object.assign(new Error(),{status:404});
    return (await fetch(server.url+path)).json();
  },async(path,body)=>(await proxy(path,body)).json());
  assert.equal((await transport.get("/api/attention/page?filter=history")).items[0].state,"done");
  assert.equal((await transport.get("/api/attention/alerts")).alerts.length,0);
});
