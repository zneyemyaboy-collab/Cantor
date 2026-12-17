import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { summarizeTunnelMetrics,readTunnelHealth,readTunnelProgress } from "../src/attention-tunnel-status.mjs";
import { describeTunnel,describeRequests,connectionHelp } from "../public/mobile-attention.js";
import { recoveryPlan } from "../src/attention-uptime.mjs";

test("recovery only covers enabled, known components of this host and starts MCP before the tunnel",()=>{
  const base={enabled:true,matched:true,integrated:false,adapter:false,mcp:false,tunnel:false,launcher:true};
  const check=patch=>recoveryPlan({...base,...patch});
  assert.deepEqual(check({}),["adapter","mcp"]);
  assert.deepEqual(check({enabled:false}),[]);
  assert.deepEqual(check({matched:false}),[]);
  assert.deepEqual(check({integrated:true,mcp:true}),["tunnel"]);
  assert.deepEqual(check({adapter:true,mcp:true,tunnel:true}),[]);
  assert.deepEqual(check({adapter:null,mcp:null}),[]);
  assert.deepEqual(check({adapter:true,mcp:true,launcher:false}),[]);
  assert.deepEqual(check({adapter:true,mcp:true,tunnel:null}),[]);
});

const stats=(last,live=1,ready=1)=>[
  "# a sample ignored by the parser", 'extra{private="opaque"} 1',
  "commands_poll_last_successful_timestamp_seconds "+last,
  "liveness "+live,"readiness "+ready
].join("\n");

test("health requires a recent successful poll, never just a running process",()=>{
  const now=1800000000000;
  const check=(...args)=>summarizeTunnelMetrics(stats(...args),now);
  assert.deepEqual(check(0),{state:"waiting"});
  assert.deepEqual(check(0,1,0),{state:"starting"});
  assert.deepEqual(check(0,0,0),{state:"unknown"});
  assert.deepEqual(check(1799999879),{state:"stale",last:1799999879000});
  assert.deepEqual(check("1.799999990e9"),{state:"responding",last:1799999990000});
  const labeled=stats("1.799999990e+09").replace(/^(liveness|readiness|commands_poll_last_successful_timestamp_seconds) /gm,
    '$1{instance="private",channel="main"} ');
  assert.deepEqual(summarizeTunnelMetrics(labeled,now),{state:"responding",last:1799999990000});
  assert.deepEqual(check(1800000031),{state:"unknown"});
  assert.deepEqual(summarizeTunnelMetrics("readiness 1\nliveness 1"),{state:"unknown"});
  assert.equal(describeTunnel(null),"");
  assert.match(describeTunnel(check(0)),/等待首次响应/);
  assert.match(describeTunnel(check(1799999879)),/中断/);
  assert.doesNotMatch(describeTunnel(check(1799999990)),/已订阅|已判断|已送达/);
});

test("a health probe stays on loopback, rejects redirects and large or unrelated responses",async t=>{
  let requests=0;
  const server=createServer((req,res)=>{
    requests++;
    assert.equal(req.url,"/metrics");
    assert.equal(req.headers.authorization,undefined);
    assert.equal(req.headers.cookie,undefined);
    if (requests===1) {res.writeHead(302,{location:"/private"});res.end();return;}
    if (requests===2) {res.end("x".repeat(540000));return;}
    if (requests===3) {res.end("live");return;}
    res.end(stats(Math.floor(Date.now()/1000)));
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>server.close());
  const port=server.address().port;
  for (let i=0;i<3;i++) assert.deepEqual(await readTunnelHealth(port),{state:"unknown"});
  const health=await readTunnelHealth(port);
  assert.equal(requests,4);
  assert.equal(health.state,"responding");
  assert.deepEqual(Object.keys(health),["state","last"]);
  assert.deepEqual(await readTunnelHealth(0),{state:"unknown"});
});

test("a successful empty poll, an incoming command and a Dot subscription are distinct",async t=>{
  let count=0, mode="normal", last=Math.floor(Date.now()/1000);
  const server=createServer((req,res)=>{
    assert.equal(req.headers.authorization,undefined);
    assert.equal(req.headers.cookie,undefined);
    if (req.url==="/metrics") return res.end(stats(last));
    assert.equal(req.url,"/health/queue");
    if (mode==="redirect") {res.writeHead(302,{location:"/private"});res.end();return;}
    if (mode==="old") {res.writeHead(404);res.end();return;}
    if (mode==="invalid") return res.end("not JSON");
    const item={schema_version:mode==="future"?2:1,component:mode==="other"?"dispatcher":"queue",
      status:mode==="unknown"?"unknown":"ok",details:{enqueued:count,private:"must remain local"}};
    res.end(JSON.stringify(item)+(mode==="large"?" ".repeat(16400):""));
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>server.close());
  const check=()=>readTunnelProgress(server.address().port);
  const healthy={state:"responding",last:last*1000};
  const empty=await check();
  assert.deepEqual(empty,{...healthy,receivedCommand:false});
  assert.match(describeRequests(empty),/尚未收到请求/);
  assert.match(connectionHelp(empty,{}),/添加自定义 MCP/);
  count=3;
  const used=await check();
  assert.deepEqual(used,{...healthy,receivedCommand:true});
  assert.match(describeRequests(used),/已收到请求/);
  assert.doesNotMatch(describeRequests(used),/已订阅|已送达|已判断/);
  assert.match(connectionHelp(used,{subscribed:false}),/订阅指令/);
  assert.match(connectionHelp(empty,{subscribed:true}),/无需重复/);
  assert.match(connectionHelp(used,{subscribed:true,pendingAfterDelivery:2}),/2 条事件投递后仍待判断/);
  for (const value of ["3",-1,1.2,null,Number.MAX_SAFE_INTEGER+1]) {
    count=value;
    assert.deepEqual(await check(),healthy);
  }
  count=3;
  for (const variant of ["redirect","old","invalid","future","large","other","unknown"]) {
    mode=variant;
    assert.deepEqual(await check(),healthy);
  }
  mode="normal";
  last=0;
  assert.deepEqual(await check(),{state:"waiting"});
  assert.equal(describeRequests({state:"waiting",receivedCommand:true}),"");
  assert.equal(describeRequests(healthy),"");
  assert.equal(describeRequests(null),"");
});
