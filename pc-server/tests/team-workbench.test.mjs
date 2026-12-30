import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp,writeFile,readFile,rm,mkdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {TeamService} from "../src/team-service.mjs";
import {modelRows,validOptions,assign,matchEffort,decide,decodePlan,remaining,requiredCalls} from "../public/mobile-team-policy.js";
import {newTeam,controlTeam,tickTeam,viewJob} from "../public/mobile-team-run.js";

const source={id:"codex:a:original",name:"示例项目",cwd:"project"};
const profiles=[{provider:"codex",id:"a"},{provider:"antigravity",id:"b"},{provider:"deepseek",id:"c"}];
const goods=[
  [{model:"model-pro",supportedReasoningEfforts:["low","medium","high","xhigh"]}],
  [{id:"model-thinker",supportedReasoningEfforts:[{reasoningEffort:"medium"}]}],
  [{id:"model-flash",supportedReasoningEfforts:["low","medium"]}],
];
const catalog=profiles.flatMap((p,i)=>modelRows(p,goods[i],{remainingPercent:85}));
function form(fields={}) {
  return {id:"test_12345678901",action:"start",goal:"创建示例报告",criteria:["包括汇总数据"],sourceThreadId:source.id,
    expectedCwd:source.cwd,accounts:catalog.map(x=>x.account),mode:"swarm",strategy:"quality",size:2,parallel:2,
    reserve:15,repairs:1,minutes:30,budget:12,unattended:true,files:false,...fields};
}
const step=(n,after=[])=>({title:"步骤"+n,task:"核对明细 "+n,level:n===1?"critical":"light",check:"核对汇总",after});
function plan(mode="swarm",deps=false){
  return {mode,summary:"汇总各项测试结果",steps:mode==="single"?[step(1)]:[step(1),step(2,deps?[1]:[])]};
}
const asText=JSON.stringify;
const victory={decision:"pass",winner:1,summary:"选用第一版",evidence:[{from:1,quote:"候选方案 1"},{from:2,quote:"候选方案 2"}]};
const verdict={decision:"pass",summary:"已核对报告",evidence:[{from:1,criterion:1,quote:"已汇总数据"}]};
function ports(options={}) {
  const submissions=[],refs=new Map();
  let reserved=0;
  const port={
    allowed:()=>true,
    catalog:async()=>catalog,
    reserve:async j=>{reserved=j.calls;},
    async start(j,m,text){
      assert.ok(reserved>=submissions.length+1);
      assert.equal(m.state,"starting");
      submissions.push({phase:m.phase,pick:m.pick,text,index:m.index});
      const id=m.pick.account+":"+m.key;
      const answer=options.answer?.(j,m) ?? ({plan:asText(plan(j.cfg.mode==="auto"?"swarm":j.cfg.mode,options.deps)),judge:asText(victory),
          arena:"候选方案 "+m.index,verify:asText(verdict)})[m.phase] ?? "已汇总数据 "+m.index;
      refs.set(id,answer);
      return {thread:{id},turn:{id:"turn"+m.key}};
    },
    async read(j,m){
      return {thread:{id:m.threadId,provider:m.pick.provider,live:false,turns:[{id:m.turnId,status:"completed",
        items:[{type:"agentMessage",text:refs.get(m.threadId)}]}]}};
    },
  };
  return {port,submissions,refs};
}
async function run(j,port,n=70){
  for(let step=0;step<n && j.state==="running";step++)await tickTeam(j,port);
}
function command(j,action,more={}){controlTeam(j,{id:j.id,revision:j.revision,action,...more});}

test("team capacity rules use advertised levels, lock overrides, a quota floor and separate review",()=>{
  const cfg=validOptions(form(),catalog);
  assert.equal(assign(catalog,cfg,"lead").effort,"xhigh");
  assert.equal(assign(catalog,cfg,"worker",{level:"light"}).model,"model-flash");
  assert.equal(matchEffort(catalog[1],"high"),"medium");
  assert.throws(()=>matchEffort(catalog[1],"xhigh",true));
  assert.equal(remaining({buckets:[{remainingPercent:20},{remainingPercent:5}]}),5);
  assert.equal(remaining({stale:true,remainingPercent:70}),null);
  assert.equal(assign(catalog,cfg,"verify",{previous:[catalog[0]]}).provider,"antigravity");
  assert.equal(assign([{...catalog[0],remaining:2},...catalog.slice(1)],cfg,"lead").provider,"antigravity");
  assert.throws(()=>assign([{...catalog[0],remaining:0}],cfg,"lead"));
  const manual=validOptions(form({locks:{lead:{id:catalog[1].id,effort:"medium"}}}),catalog);
  assert.equal(assign(catalog,manual,"lead").effort,"medium");
  assert.throws(()=>assign(catalog.slice(2),manual,"lead"));
  assert.throws(()=>validOptions(form({locks:{worker:{id:catalog[1].id,effort:"high"}}}),catalog));
  assert.throws(()=>validOptions(form({budget:3,mode:"hybrid"}),catalog));
  assert.throws(()=>validOptions(form({parallel:10}),catalog));
  assert.equal(modelRows({provider:"codex",health:{disabled:true}},goods[0]).length,0);
});

for(const [mode,phases] of Object.entries({
  auto:"plan work work merge verify",single:"plan work verify",arena:"plan arena arena judge merge verify",
  swarm:"plan work work merge verify",hybrid:"plan arena arena judge work work merge verify",
}))test("team "+mode+" executes an actual sequence with isolated member IDs and an owner gate",async()=>{
  const j=newTeam(form({mode}),catalog,source),{port,submissions}=ports();
  await run(j,port);
  assert.equal(j.state,"review",j.statusText);
  assert.equal(submissions.map(x=>x.phase).join(" "),phases);
  assert.equal(j.calls,requiredCalls(j.plan.mode,2));
  assert.equal(new Set(j.members.map(m=>m.threadId)).size,j.calls);
  assert.ok(submissions.every(s=>s.text.includes(j.brief.goal)&&s.text.includes(j.brief.criteria[0])));
  if(mode==="arena"||mode==="hybrid")assert.equal(j.judgment.winner,1);
  command(j,"accept"); assert.equal(j.state,"done");
  assert.throws(()=>command(j,"revise",{text:"额外要求"}));
});
test("dependency order, explicit approval, owner revision during execution, pause and stop",async()=>{
  const {port,submissions}=ports({deps:true});
  const j=newTeam(form({unattended:false}),catalog,source);
  await run(j,port);assert.equal(j.state,"confirm");assert.equal(j.calls,1);
  command(j,"approve");await tickTeam(j,port);assert.equal(j.calls,2);
  command(j,"pause");await tickTeam(j,port);assert.equal(j.calls,2);
  command(j,"resume");await tickTeam(j,port);assert.equal(j.calls,3);
  assert.ok(submissions[2].text.includes("已汇总数据 1"));
  command(j,"revise",{text:"保留版本记录"});await run(j,port);
  assert.equal(j.state,"confirm");assert.ok(submissions.at(-1).text.includes("保留版本记录"));
  assert.ok(!submissions.some(x=>x.phase==="merge"));
  command(j,"stop");await run(j,port);assert.equal(j.state,"stopped");
});
test("no automatic replay after ambiguous starts, approval and lease changes",async()=>{
  const {port}=ports();const j=newTeam(form(),catalog,source);
  port.start=async()=>{throw new Error("cannot verify");};
  await run(j,port); assert.equal(j.calls,1);assert.equal(j.state,"blocked");
  const second=newTeam(form(),catalog,source),dispatch=ports();
  await tickTeam(second,dispatch.port);
  dispatch.port.read=async (job,m)=>({thread:{id:m.threadId},pendingRequests:[{}]});
  await tickTeam(second,dispatch.port);assert.equal(second.members[0].state,"waiting");
  second.deadline=Date.now()-1;await tickTeam(second,dispatch.port);
  assert.equal(second.state,"blocked");assert.equal(second.calls,1);
  const third=newTeam(form(),catalog,source),delayed=ports();
  delayed.port.prepare=async()=>command(third,"stop");
  await tickTeam(third,delayed.port);assert.equal(delayed.submissions.length,0);
});
test("missing, fabricated or incomplete evidence cannot be accepted or trigger blind rewrites",async()=>{
  const reports=["已汇总数据"];
  for(const v of [{...verdict,evidence:[]},{...verdict,evidence:[{from:1,quote:"虚构的检查",criterion:1}]},
    {...verdict,decision:"repair",criterion:1,gap:"缺少证据"}]){
    assert.equal(decide(asText(v),reports,{count:1}).decision,"hold");
  }
  assert.equal(decide(asText(verdict),reports,{count:2}).decision,"hold");
  assert.throws(()=>decodePlan(asText({...plan(),steps:[step(1,[1]),step(2)]}),form(),catalog));
  const j=newTeam(form(),catalog,source);
  const {port}=ports({answer:(job,m)=>m.phase==="verify"?asText({...verdict,decision:"repair",criterion:1,gap:"汇总漏了三条"}):undefined});
  await run(j,port);assert.equal(j.round,1);assert.equal(j.state,"blocked");
  assert.equal(j.members.filter(m=>m.phase==="repair").length,1);
  assert.equal(viewJob(j).cwd,undefined);
});

async function fileKit(t,collision=false) {
  const base=await mkdtemp(join(tmpdir(),"cantor-team-fixture-"));
  const root=join(base,"store"),work=join(base,"original");
  await mkdir(root);await mkdir(work);
  await writeFile(join(work,"readme.txt"),"original");
  await writeFile(join(work,".env"),"excluded");
  await writeFile(join(work,"auth.json"),"excluded");
  const fake=new Map(),writes=[];
  const hub={
    async listProvidersAndProfiles(){return {profiles};},
    async listModels({provider}){return {data:goods[profiles.findIndex(p=>p.provider===provider)]};},
    async readThread(id){
      if(id===source.id)return {thread:{...source,cwd:work}};
      return {thread:fake.get(id)};
    },
    async startThread(opts){
      const {provider,profileId,cwd,permissionMode,model,effort,text}=opts;
      assert.equal(opts.teamMode,true);
      assert.ok(goods[profiles.findIndex(p=>p.provider===provider)].some(x=>(x.id||x.model)===model));
      assert.ok(!["turbo","full"].includes(permissionMode));
      assert.notEqual(cwd,work);
      await assert.rejects(readFile(join(cwd,".env")));
      await assert.rejects(readFile(join(cwd,"auth.json")));
      const id=provider+":"+profileId+":team"+fake.size;
      let answer="已汇总数据";
      if(text.startsWith("【Cantor 团队 · 负责人"))answer=asText(plan());
      if(text.startsWith("【Cantor 团队 · 执行")){
        const i=text.includes("职责 步骤1")?1:2;
        const file=collision||i===1?"first.json":"second.json";
        await writeFile(join(cwd,file),JSON.stringify({i}));
        writes.push({file,cwd,model,effort});
      }
      if(text.startsWith("【Cantor 团队 · 整合")){
        assert.ok((await readFile(join(cwd,"first.json"),"utf8")).includes("1"));
        assert.ok((await readFile(join(cwd,"second.json"),"utf8")).includes("2"));
        await writeFile(join(cwd,"result.mjs"),"export const total=3;");
      }
      if(text.startsWith("【Cantor 团队 · 验收")){
        assert.ok(text.includes("JS 语法通过"));
        answer=asText({...verdict,evidence:[{from:2,criterion:1,quote:"result.mjs"}]});
      }
      fake.set(id,{id,provider,cwd,model,turns:[{id:"t",status:"completed",items:[{type:"agentMessage",text:answer}]}]});
      return {thread:{id},turn:{id:"t"}};
    }
  };
  const svc=new TeamService({dataDir:root,hub,interval:20});
  t.after(async()=>{svc.close();await rm(base,{recursive:true,force:true});});
  const input=form({expectedCwd:work,files:true});
  await svc.command(input);
  await assert.rejects(svc.command(input));
  const until=Date.now()+10000;
  while (svc.busy && Date.now()<until)await new Promise(r=>setTimeout(r,15));
  assert.equal(await readFile(join(work,"readme.txt"),"utf8"),"original");
  await assert.rejects(readFile(join(work,"first.json")));
  return {j:svc.list()[0],writes,svc,hub,root};
}
test("isolated file delivery assembles distinct changes, checks output on disk and keeps accepted history",async t=>{
  const {j,writes,svc,hub,root}=await fileKit(t);
  assert.equal(j.state,"review",j.statusText);
  assert.equal(writes.length,2);
  assert.notEqual(writes[0].cwd,writes[1].cwd);
  const final=j.members.find(m=>m.key===j.finalKey);
  assert.equal(final.proof.count,3);
  assert.ok(final.proof.description.includes("JSON 解析通过"));
  assert.ok(final.proof.description.includes("JS 语法通过"));
  await svc.command({action:"accept",id:j.id,revision:j.revision});
  svc.close();
  const next=new TeamService({dataDir:root,hub});
  try {assert.equal(next.list()[0].state,"done");assert.equal(next.busy,false);}finally{next.close();}
});
test("parallel writes to the same path cannot silently replace each other",async t=>{
  const {j}=await fileKit(t,true);
  assert.equal(j.state,"blocked");assert.match(j.statusText,/修改冲突/);
  assert.equal(j.members.at(-1).threadId,undefined);
});

test("real HTTP / mock Codex team runs without the phone; replayed requests do not duplicate members", async t=>{
  const {fileURLToPath}=await import("node:url");
  const {createAgentControlServer}=await import("../src/server.mjs");
  const {CodexProvider}=await import("../src/providers/codex-provider.mjs");
  const root=await mkdtemp(join(tmpdir(),"cantor-http-team-"));
  const dataDir=join(root,"data"), home=join(root,"codex"),cwd=join(root,"workspace");
  await mkdir(home);await mkdir(cwd);
  const env={...process.env,HOME:root,USERPROFILE:root,AGENT_CONTROL_DISABLE_AUTOMATIONS:"1",
    CODEX_BIN:fileURLToPath(new URL("./helpers/mock-codex-cli.mjs",import.meta.url)),
    AGENT_CONTROL_CODEX_HOMES:JSON.stringify([{id:"default",home}])};
  await writeFile(join(home,".mock-team-replies"),JSON.stringify({"负责人":asText(plan("single")),"执行":"已汇总数据","验收":asText(verdict)}));
  const server=await createAgentControlServer({host:"127.0.0.1",port:0,env,dataDir,providers:[new CodexProvider({env,dataDir})],
    disableRelay:true,disableTunnel:true,disableUpdateCheck:true});
  t.after(async()=>{await server.close();await rm(root,{recursive:true,force:true});});
  await server.start();
  const started=await server.hub.startThread({provider:"codex",profileId:"default",cwd,text:"示例项目 [COMPLETE_NOW]",permissionMode:"workspace"});
  const url=server.url+"/api/focus/teams";
  const post=async body=>fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const list=async()=>await (await fetch(url)).json();
  assert.equal((await list()).jobs.length,0);
  const input=form({mode:"single",sourceThreadId:started.thread.id,accounts:["codex:default"],expectedCwd:cwd,clientRequestId:"mock-run-001"});
  const first=await post(input),receipt=await first.json();
  assert.equal(first.status,200,JSON.stringify(receipt));
  assert.equal((await (await post(input)).json()).replayed,true);
  const end=Date.now()+22000;let job;
  do{
    await new Promise(resolve=>setTimeout(resolve,250));
    job=(await list()).jobs[0];
  }while(job.state==="running"&&Date.now()<end);
  assert.equal(job.state,"review",JSON.stringify(job));
  assert.equal(job.members.length,3);
  assert.equal(new Set(job.members.map(x=>x.threadId)).size,3);
  assert.ok(job.members.every(m=>m.pick.effort==="high" && m.confirmed));
  assert.equal((await post({action:"accept",id:job.id,revision:1,clientRequestId:"mock-run-002"})).status,200);
  assert.equal((await list()).jobs[0].state,"done");
});

test("a user update between reservation and start invalidates the old assignment without spending a call",async()=>{
  const j=newTeam(form(),catalog,source),{port,submissions}=ports();
  const normal=port.prepare;
  port.prepare=async()=>command(j,"revise",{text:"导出时保留初始要求"});
  await tickTeam(j,port);
  assert.equal(j.members[0].state,"withdrawn");
  assert.equal(j.calls,0);assert.equal(submissions.length,0);
  port.prepare=normal;
  await run(j,port);
  assert.equal(j.state,"confirm");assert.equal(j.revision,2);
  assert.ok(submissions[0].text.includes(j.brief.goal)&&submissions[0].text.includes("保留初始要求"));
});
test("low quota and unsupported effort do not cause an unapproved fallback to arbitrary accounts",()=>{
  const only=validOptions(form({accounts:[catalog[1].account],reserve:25}),catalog);
  assert.throws(()=>assign([catalog[0],{...catalog[1],remaining:5}],only,"lead"));
  assert.equal(assign(catalog,only,"lead").effort,"medium");
  assert.equal(matchEffort({...catalog[0],levels:[],preferred:""},"xhigh"),"");
  assert.throws(()=>validOptions(form({accounts:["codex:unknown"]}),catalog));
});
test("changed deliverable requires new evidence before human acceptance",async t=>{
  const {j,svc}=await fileKit(t);
  const final=j.members.find(m=>m.key===j.finalKey);
  await writeFile(join(final.proof.folder,"result.mjs"),"export const total=4;");
  await assert.rejects(svc.command({action:"accept",id:j.id,revision:j.revision}),/变化/);
  assert.equal(svc.list()[0].state,"review");
});
test("an interrupted journal entry is visible after restart and never auto-dispatched",async t=>{
  const root=await mkdtemp(join(tmpdir(),"cantor-recovery-"));
  const hub={readThread:async()=>({thread:source}),listProvidersAndProfiles:async()=>({profiles}),
    listModels:async()=>({data:[{id:"mock",supportedReasoningEfforts:["medium"]}]})};
  const old=new TeamService({dataDir:root,hub});
  const next=new TeamService({dataDir:root,hub});
  t.after(async()=>{old.close();next.close();await rm(root,{recursive:true,force:true});});
  await old.command(form());
  old.close();
  const [job]=next.list();
  assert.equal(job.state,"interrupted");
  await next.pulse();
  assert.equal(next.busy,false);
  assert.equal(next.list()[0].calls,0);
  await assert.rejects(next.command(form()));
});
