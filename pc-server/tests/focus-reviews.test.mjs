import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { FocusReviews, focusEvidence } from "../src/focus-reviews.mjs";
import { createAgentControlServer } from "../src/server.mjs";
import { CodexProvider } from "../src/providers/codex-provider.mjs";

const tid = "codex:default:focus-test";

test("a new question emitted before a turn acknowledgment survives, while an old question still resolves",async t=>{
  const { ProviderHub } = await import("../src/provider-hub.mjs");
  const root=await mkdtemp(resolve(tmpdir(),"cantor-new-question-"));
  let callbacks;
  const marked=[];
  const ask=id=>callbacks.onServerRequest({ provider:"codex", profileId:"default", id, threadId:tid,
    isPromptFollowUp:true, isBlocking:false, askSignature:id, kind:"userInput", questions:[{question:id}] });
  const provider={
    id:"codex", setCallbacks(c){callbacks=c;}, listProfiles(){return [];}, async close(){},
    markFollowUpRequestResolved(_,req){marked.push(req.id);},
    async sendTurn({text}) {
      if(text==="first") ask("new");
      return {turn:{id:text,status:"completed"}};
    },
  };
  const hub=new ProviderHub({dataDir:root,providers:[provider],enableQueueDrain:false,enableSearchIndex:false});
  t.after(async()=>{await hub.close();await rm(root,{recursive:true,force:true});});
  await hub.init();
  ask("old");
  await hub.sendTurn({threadId:tid,text:"first"});
  assert.deepEqual(hub.pendingRequestsForThread(tid).map(r=>r.rawRequestId),["new"]);
  assert.deepEqual(marked,[]);
  await hub.sendTurn({threadId:tid,text:"second"});
  assert.equal(hub.pendingRequestsForThread(tid).length,0);
  assert.deepEqual(marked,["new"]);
});

const start = { threadId: tid, mode:"repair", criteria:["保留原图","导出清单"], minutes:10,
  maxRounds:1, expectedTurnId:"v1" };
const gap = { delivered:true, verified:false, evidence:"", missing:"缺导出清单" };
const verified = { delivered:true, verified:true, evidence:"测试 12 项通过", missing:"" };
async function until(fn, timeout = 3000) {
  const end = Date.now() + timeout;
  do {
    if (await fn()) return;
    await sleep(12);
  } while (Date.now() < end);
  throw new Error("timed out waiting for focus state");
}

function setup(t, judge, send) {
  const calls = [], dispatches = [], notices = [];
  const thread = { id:tid, provider:"codex", permissionMode:"workspace", name:"汇总报告", turns:[
    { id:"v1", status:"completed", items:[
      {type:"userMessage",content:[{type:"text",text:"生成报告"}, {type:"image",data:"PRIVATE_ATTACHMENT"}]},
      {type:"commandExecution",aggregatedOutput:"PRIVATE_LOG"}, {type:"reasoning",text:"PRIVATE_THOUGHT"},
      {type:"agentMessage",text:"已导出原图，测试 12 项通过。"},
    ]},
  ]};
  const hub = {
    async readThread(id, opts) {
      assert.equal(id,tid);
      assert.equal(opts.passive,true);
      return {thread:structuredClone(thread)};
    },
    async sendTurn(payload) {
      assert.equal(payload.focusGuard(),true);
      dispatches.push(payload);
      if (send) return send(payload);
      const id="v"+(dispatches.length+1);
      thread.turns.push({id,status:"completed",items:[
        {type:"userMessage", content:[{type:"text", text:payload.text}]},
        {type:"agentMessage", text:"更新清单 "+id+"，测试 12 项通过。"},
      ]});
      return {turn:{id}};
    },
  };
  const service = new FocusReviews({hub,llm:{available:async()=>true, judgeHarvest: async opts=>{
    calls.push(opts);
    return judge ? judge(opts, calls.length) : verified;
  }},notify:j=>notices.push(j),pollMs:3000,settleMs:1});
  t.after(()=>service.close());
  return {service,thread,calls,dispatches,notices,job:()=>service.list()[0]};
}

test("only a deliberate handoff reviews the selected task, and evidence is a quote, not acceptance",async t=>{
  const {service,thread,job,calls,dispatches}=setup(t);
  assert.deepEqual(service.list(),[]);
  assert.ok(!JSON.stringify(focusEvidence(thread)).includes("PRIVATE"));
  await service.start({...start,mode:"inspect",maxRounds:0});
  await until(()=>!service.busy);
  assert.equal(job().status,"evidence");
  assert.equal(job().evidence,verified.evidence);
  assert.equal(calls.length,1);
  assert.equal(dispatches.length,0);
  assert.ok(!JSON.stringify(calls).includes("PRIVATE"));
  assert.ok(!JSON.stringify(job()).includes("生成报告"));
});

test("a repair is limited to the original project, with no free-form judge instruction or secrets in the feedback",async t=>{
  const {service,job,calls,dispatches}=setup(t,(_,n)=>n===1?{...gap,missing:"UNTRUSTED_MESSAGE"}:verified);
  await service.start(start);
  await until(()=>!service.busy);
  assert.equal(job().rounds,1);
  assert.equal(job().status,"evidence");
  assert.equal(dispatches.length,1);
  assert.equal(dispatches[0].threadId,tid);
  assert.equal(dispatches[0].permissionMode,"workspace");
  assert.equal(dispatches[0].focusGuard(),false);
  assert.match(dispatches[0].text,/导出清单/);
  assert.doesNotMatch(dispatches[0].text,/UNTRUSTED_MESSAGE/);
  assert.equal(calls.length,2);
  assert.equal(calls[1].ask,calls[0].ask);
});

test("no power expansion, unbounded cycles, user input, interrupted tasks, conflicting goals or desktop writers",async t=>{
  const {service,thread,calls,dispatches}=setup(t);
  for (const fields of [{mode:"__proto__"},{minutes:0},{maxRounds:2},{criteria:[]},{criteria:[""]},
    {mode:"inspect",maxRounds:1},{expectedTurnId:"old"}]) await assert.rejects(service.start({...start,...fields}));
  for (const fields of [{permissionMode:"safe"},{permissionMode:"turbo"},{permissionMode:"full"},
    {threadSource:"subagent"},{archived:true},{desktopLive:true},{queuedCount:1},{pendingCount:1},
    {goalState:{active:true}},{lastTurnStatus:"failed"}]) {
    const saved = {...thread};
    Object.assign(thread,fields);
    await assert.rejects(service.start(start));
    for (const key of Object.keys(fields)) delete thread[key];
    Object.assign(thread,saved);
  }
  assert.equal(calls.length+dispatches.length,0);
});

test("cancel, owner changes, new requests and context changes win over a delayed verdict",async t=>{
  for (const action of ["stop","turn","request","context","close"]) {
    let finish;
    const {service,thread,job,calls,dispatches}=setup(t,()=>new Promise(done=>{finish=done;}));
    await service.start(start);
    await until(()=>finish);
    if(action==="stop") {
      assert.throws(()=>service.stop({id:"wrong",threadId:tid}));
      service.stop(job());
    }
    if(action==="turn") service.event("provider_event",{threadId:tid,type:"turn_started",turnId:"v2"});
    if(action==="request") service.event("server_request",{request:{threadId:tid}});
    if(action==="context") thread.turns[0].items.at(-1).text="new reply";
    if(action==="close") service.close();
    finish(gap);
    await sleep(12);
    assert.equal(service.busy,false,action);
    assert.equal(calls[0].signal.aborted,true,action);
    assert.equal(dispatches.length,0,action);
  }
});

test("an active task waits for matching completion, coalesces duplicate events and stops after its budget",async t=>{
  const {service,thread,job,calls,dispatches}=setup(t,()=>gap);
  thread.live=true;
  const job1=await service.start({...start,mode:"delegate",maxRounds:2});
  await assert.rejects(service.start(start));
  assert.equal(job1.review.active,true);
  assert.equal(calls.length,0);
  thread.live=false;
  for(let i=0;i<3;i++) service.event("provider_event",{method:"turn/completed",threadId:tid,params:{turn:{id:"v1",status:"completed"}}});
  await until(()=>!service.busy);
  assert.equal(job().status,"needs_owner");
  assert.equal(job().rounds,2);
  assert.equal(calls.length,3);
  assert.equal(dispatches.length,2);
});

test("scope and evidence ambiguity cannot start an unattended dispatch",async t=>{
  for (const v of [null,{...verified,evidence:"made-up"},{...gap,delivered:false}]) {
    const {service,job,dispatches}=setup(t,()=>v);
    await service.start(start);
    await until(()=>!service.busy);
    assert.equal(job().status,"needs_owner");
    assert.equal(dispatches.length,0);
  }
});

test("mock Codex HTTP review survives a phone leaving, deduplicates the handoff and records only one repair",async t=>{
  const root=await mkdtemp(resolve(tmpdir(),"cantor-focus-"));
  const dataDir=resolve(root,"data"), home=resolve(root,"codex");
  await mkdir(home,{recursive:true});
  const env={...process.env, HOME:root, USERPROFILE:root, AGENT_CONTROL_DISABLE_AUTOMATIONS:"1",
    CODEX_BIN:fileURLToPath(new URL("./helpers/mock-codex-cli.mjs", import.meta.url)),
    AGENT_CONTROL_CODEX_HOMES:JSON.stringify([{id:"default",home}])};
  const server=await createAgentControlServer({host:"127.0.0.1",port:0,env,dataDir,
    providers:[new CodexProvider({env,dataDir})], disableRelay:true,disableTunnel:true,disableUpdateCheck:true});
  t.after(async()=>{await server.close();await rm(root,{recursive:true,force:true});});
  let checks=0;
  server.overviewService.assistant.llm.completeImpl=async ()=>JSON.stringify(++checks===1?gap:{...verified,evidence:"Codex 已处理"});
  await server.start();
  const started=await server.hub.startThread({provider:"codex",profileId:"default",cwd:root,
    model:"gpt-6.1-sol",text:"生成示例报告 [COMPLETE_NOW]",permissionMode:"workspace"});
  const id=started.thread.id;
  const read=async()=> (await server.hub.readThread(id,{limit:3,detail:"auto"})).thread;
  await until(async()=>{const t=await read();return !t.live&&t.turns.at(-1)?.status==="completed";});
  const v1=await read();
  const url=server.url+"/api/focus/reviews";
  const submit=async body=>fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const input={action:"start",...start,threadId:id,expectedTurnId:v1.turns.at(-1).id,clientRequestId:"focus-replay-1"};
  const post=await submit(input);
  const receipt=await post.json();
  assert.equal(post.status,200,JSON.stringify(receipt));
  assert.equal(receipt.review.active,true);
  assert.equal((await (await submit(input)).json()).replayed,true);
  await until(()=>checks===2,8000);
  const report=await (await fetch(url)).json();
  assert.equal(report.reviews[0].status,"evidence",JSON.stringify(report));
  const v2=await read();
  assert.equal(v2.turns.length,v1.turns.length+1);
  assert.equal(v2.permissionMode,v1.permissionMode);
  assert.equal(v2.model,v1.model);
  assert.equal((await submit({...input,clientRequestId:"focus-replay-2"})).status,409);
});

test("independent checks carry the initial goal across later messages and never edit on a vague verdict",async t=>{
  const {service,thread,calls,dispatches,job}=setup(t,()=>({delivered:true,verified:false,evidence:"",missing:""}));
  const ask="首轮目标必须保留";
  thread.turns.unshift({id:"root",items:[{type:"userMessage",text:ask}]},...Array.from({length:7},(_,i)=>({items:[{type:"userMessage",text:"补充信息 "+i}]})));
  await service.start(start);
  await until(()=>!service.busy);
  assert.equal(job().status,"needs_owner");
  assert.ok(calls[0].ask.includes(ask));
  assert.ok(calls[0].ask.includes("补充信息 6"));
  assert.equal(dispatches.length,0);
});
test("a paged task loads the original goal once and preserves it through verification",async t=>{
  const {service,calls}=setup(t);
  const original=service.hub.readThread.bind(service.hub);
  let prior=0;
  service.hub.readThread=async(id,opts)=>{
    if(opts.cursor) {
      prior++;
      return {thread:{id,turns:[{items:[{type:"userMessage",text:"首轮要求"}]}]}};
    }
    return {...await original(id,opts),nextCursor:"prior"};
  };
  await service.start(start);await until(()=>!service.busy);
  assert.match(calls[0].ask,/首轮要求/);
  assert.equal(prior,1);
});
