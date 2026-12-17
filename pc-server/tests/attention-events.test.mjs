import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {randomBytes,createHmac} from "node:crypto";
import {AttentionStore} from "../src/attention-store.mjs";
import {AttentionEvents} from "../src/attention-events.mjs";
import {serveAttentionMcp} from "../src/attention-mcp.mjs";
import {waitForAttention} from "../src/attention-wait.mjs";
import {callbackUrl,publicAddress,signingKey,resolveCallback} from "../src/attention-webhook.mjs";
import {describeSubscription} from "../public/mobile-attention.js";

async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),"cantor-event-test-"));
  let now=Date.now();
  const store=new AttentionStore(dir,()=>now);
  const producer=new AttentionStore(dir,()=>now);
  const setupConfig={generation:0,wechat:true,qq:true,tray:false};
  store.configure(setupConfig);
  const key=randomBytes(32);
  const params={name:"cantor.preview.changed",arguments:{},delivery:{mode:"webhook",
    url:"https://test.openai.com/mock",secret:"whsec_"+randomBytes(32).toString("base64")}};
  const logs=[],codes=[];
  const send=async(url,packet)=>{
    const payload=JSON.parse(packet.body);
    const headers=packet.headers;
    const expected=createHmac("sha256",signingKey(params.delivery.secret))
      .update([headers["webhook-id"],headers["webhook-timestamp"],packet.body].join(".")).digest("base64");
    assert.ok(headers["webhook-signature"].split(" ").includes("v1,"+expected));
    if (payload.type==="verification") return {status:200,challenge:payload.challenge};
    logs.push(packet);
    return {status:codes.shift() ?? 200};
  };
  const opts={store,key,send};
  const scan=(preview,source="wechat")=>producer.scan({[source]:{status:"ok",count:1,recognized:1,readable:1,
    rows:[{name:"虚构的私密群聊",preview}]}},producer.config().generation);
  const events=new AttentionEvents(opts);
  const cleanup=[];
  t.after(async()=>{
    for (const f of cleanup) await f();
    store.close();producer.close();
    await rm(dir,{force:true,recursive:true});
  });
  return {store,params,opts,events,scan,cleanup,codes,logs,advance:n=>now+=n};
}

test("real HTTP: discover, challenge, two separate incoming changes, private webhook, Dot read, local alert, unsubscribe",async t=>{
  const {store,params,opts,scan,cleanup,logs}=await setup(t);
  const listener=await serveAttentionMcp({...opts,autoFlush:false});
  cleanup.push(()=>listener.close());
  const url=listener.origin+listener.endpoint;
  assert.equal((await fetch(listener.origin+"/mcp")).status,404);
  assert.equal((await fetch(url,{headers:{origin:"https://other.invalid"}})).status,404);
  const rpc=async(method,params={})=>{
    const result=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
    return (await result.json()).result;
  };
  assert.ok((await rpc("initialize")).capabilities.events);
  assert.ok((await rpc("server/discover")).capabilities.events);
  assert.equal((await rpc("events/list")).events[0].name,params.name);
  scan("历史");scan("较早的变化");
  const sub=await rpc("events/subscribe",params);
  assert.ok(sub.id);
  const visible=store.status().dot;
  assert.equal(visible.subscribed,true);
  assert.equal(visible.accepted,0);
  assert.equal(visible.pendingAfterDelivery,0);
  assert.doesNotMatch(JSON.stringify(visible),/secret|cipher|whsec_|openai|sub_/);
  assert.match(describeSubscription(visible),/已订阅/);
  assert.equal((await rpc("events/subscribe",params)).id,sub.id);
  scan("新的消息");scan("新的消息");scan("第二次变化");
  await listener.events.flush();
  assert.equal(logs.length,2);
  assert.doesNotMatch(JSON.stringify(logs),/群聊|消息|变化|whsec_|wechat/);
  assert.equal(store.status().dot.delivery.result,"accepted");
  assert.equal(store.status().dot.accepted,2);
  assert.equal(store.status().dot.pendingAfterDelivery,2);
  assert.deepEqual(store.status().dot.acceptedBySource,{wechat:2,qq:0});
  assert.deepEqual(store.status().dot.statesAfterDelivery,{pending:2});
  assert.equal(store.status().lastDecision,null);
  const payload=JSON.parse(logs[0].body);
  assert.deepEqual(Object.keys(payload.data),["id"]);
  assert.equal(logs[0].headers["webhook-id"],payload.eventId);
  assert.equal(store.alerts().length,0);
  const item=store.readSignal(payload.data.id);
  assert.equal(item.preview,"新的消息");
  assert.equal(store.status().dot.pendingAfterDelivery,2);
  store.decide({...item,action:"notify",summary:"有事需核对"});
  assert.equal(store.alerts().length,1);
  assert.equal(store.status().dot.pendingAfterDelivery,1);
  assert.deepEqual(store.status().dot.statesAfterDelivery,{pending:1,notify:1});
  assert.equal(store.status().dot.accepted,2);
  assert.throws(()=>store.readSignal(item.id));
  const stop={...params,delivery:{mode:"webhook",url:params.delivery.url}};
  await rpc("events/unsubscribe",stop);
  assert.equal(store.status().dot.accepted,0);
  await rpc("events/unsubscribe",stop);
  scan("取消后");await listener.events.flush();
  assert.equal(logs.length,2);
});
test("the active server notices a separate producer, emits no baseline, and never replays an accepted event",async t=>{
  const {opts,scan,params,cleanup,logs,store}=await setup(t);
  const listener=await serveAttentionMcp(opts);
  cleanup.push(()=>listener.close());
  const response=await fetch(listener.origin+listener.endpoint,{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({jsonrpc:"2.0",id:"sub",method:"events/subscribe",params})
  });
  assert.ok((await response.json()).result.id);
  scan("基线","qq");
  scan("变化1","qq");
  scan("变化2","qq");
  const limit=Date.now()+6000;
  while(logs.length<2 && Date.now()<limit) await new Promise(resolve=>setTimeout(resolve,40));
  assert.equal(logs.length,2);
  const ids=logs.map(m=>JSON.parse(m.body).data.id);
  assert.notEqual(ids[0],ids[1]);
  assert.deepEqual(ids.map(i=>store.readSignal(i).preview),["变化1","变化2"]);
  await listener.close();
  await new AttentionEvents(opts).flush();
  assert.equal(logs.length,2);
  assert.equal(store.alerts().length,0);
});
test("verification cache is per active secret and short-lived, unsubscribe invalidates it",async t=>{
  const {opts,advance,params}=await setup(t);
  let verified=0;
  const events=new AttentionEvents({...opts,send:async(...args)=>{verified++;return opts.send(...args);}});
  await events.rpc("events/subscribe",params);
  await events.rpc("events/subscribe",params);
  assert.equal(verified,1);
  advance(300001);
  await events.rpc("events/subscribe",params);
  assert.equal(verified,2);
  params.delivery.secret="whsec_"+randomBytes(32).toString("base64");
  await events.rpc("events/subscribe",params);
  assert.equal(verified,3);
  await events.rpc("events/unsubscribe",params);
  await events.rpc("events/subscribe",params);
  assert.equal(verified,4);
});
test("only opted-in synthetic DNS gets a hostname-only public lookup, never callback details",async()=>{
  const url=callbackUrl("https://test.chatgpt.com/callback/private-code?q=opaque");
  const signal=AbortSignal.timeout(5000);
  const resolve=async()=>[{address:"198.18.23.5",family:4}];
  const query=async(endpoint,options)=>{
    assert.equal(endpoint.hostname,"cloudflare-dns.com");
    assert.equal(endpoint.searchParams.get("name"),url.hostname);
    assert.doesNotMatch(endpoint.href,/callback|private-code|opaque/);
    assert.equal(options.redirect,"error");
    return Response.json({Status:0,Answer:[{type:1,data:"1.1.1.1"}]});
  };
  await assert.rejects(resolveCallback(url,signal,{resolve,query,dns:"system"}));
  assert.equal((await resolveCallback(url,signal,{resolve,query,dns:"cloudflare"})).address,"1.1.1.1");
  await assert.rejects(resolveCallback(url,signal,{resolve,query:async()=>Response.json({
    Status:0,Answer:[{type:1,data:"127.0.0.1"}]}),dns:"cloudflare"}));
  await assert.rejects(resolveCallback(url,signal,{resolve:async()=>[{address:"127.0.0.1",family:4}],query,dns:"cloudflare"}));
});
test("retry after restart uses original id, rotates signatures and respects 410/413",async t=>{
  const {opts,events,params,scan,logs,codes,advance,store}=await setup(t);
  await events.rpc("events/subscribe",params);
  scan("A");scan("B");codes.push(503,200,413,410);
  await events.flush();
  assert.equal(events.status().queued,1);
  advance(3000);
  const again=new AttentionEvents(opts);
  params.delivery.secret="whsec_"+randomBytes(32).toString("base64");
  await again.rpc("events/subscribe",params);
  assert.ok(!JSON.stringify(store.get("dotSub")).includes(params.delivery.secret));
  await again.flush();
  assert.equal(logs[0].body,logs[1].body);
  assert.notEqual(logs[0].headers["webhook-timestamp"],logs[1].headers["webhook-timestamp"]);
  assert.equal(logs[1].headers["webhook-signature"].split(" ").length,2);
  scan("C");await again.flush();assert.equal(again.status().queued,0);
  scan("D");await again.flush();assert.equal(again.status().subscribed,false);
  assert.equal(logs.length,4);
});
test("a pause, purge, invalid challenge, invalid filter or expiry never dispatches",async t=>{
  const {store,events,params,scan,logs,advance,opts}=await setup(t);
  const invalid=new AttentionEvents({...opts,send:async()=>({status:200,challenge:"wrong"})});
  await assert.rejects(invalid.rpc("events/subscribe",params),{code:-32015});
  await assert.rejects(events.rpc("events/subscribe",{...params,arguments:{all:true}}),{code:-32602});
  await events.rpc("events/subscribe",{...params,ttlMs:1000});
  scan("A");scan("B");
  store.configure({...store.config(),wechat:false});
  await events.flush();
  assert.equal(events.status().queued,0);
  advance(1001);scan("A","qq");scan("B","qq");
  await events.flush();
  assert.equal(events.status().subscribed,false);
  await events.rpc("events/subscribe",params);
  scan("C","qq");store.purge(store.config().generation);
  await events.flush();assert.equal(logs.length,0);
});
test("SSRF guard rejects unsafe hosts, nonpublic IPs and malformed keys",()=>{
  for (const value of ["127.0.0.1","10.1.2.3","192.168.0.9","::ffff:10.0.0.1","::1","198.18.1.1","fd00::1","2001:db8::1"])
    assert.equal(publicAddress(value),false);
  for (const url of ["http://chatgpt.com/x","https://openai.com.evil.test","https://evilopenai.com","https://openai.com:9000","https://a@openai.com"])
    assert.throws(()=>callbackUrl(url));
  assert.equal(publicAddress("1.1.1.1"),true);
  assert.throws(()=>signingKey("whsec_aaaa"));
});
test("file signal works across connections, respects closed items and returns no private text",async t=>{
  const {store,scan}=await setup(t);
  scan("基线");
  assert.equal((await waitForAttention(store,70)).state,"timeout");
  const waiting=waitForAttention(store,2000);
  scan("消息正文");
  const signal=await waiting;
  assert.deepEqual(Object.keys(signal),["state","id","revision"]);
  const row=store.readSignal(signal.id);
  assert.equal(row.preview,"消息正文");
  store.decide({...row,action:"archive"});
  assert.throws(()=>store.readSignal(signal.id));
  const stop=new AbortController();
  const stopped=waitForAttention(store,1000,stop.signal);
  stop.abort();
  assert.equal((await stopped).state,"cancelled");
});
