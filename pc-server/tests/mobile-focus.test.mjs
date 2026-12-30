import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { classify, fingerprint, focusRows, stableRows, digestDiff, digestSnapshot, turnSummary,
  withCriteria, suggestedCriteria, parseDispatch, shouldQuiet } from "../public/mobile-focus-model.js";

const thread = { id:"codex:p1:abc", name:"报告", updatedAt: Math.floor(Date.now()/1000), provider:"codex" };
const optional = {threadId:thread.id,id:"abc",isBlocking:false,kind:"userInput",requestVersion:1};

test("blocking requests come first including outside the thread window; an optional prompt need not preempt a running task",()=>{
  const all=focusRows({ threads:[{...thread,live:true,pendingCount:1,blockingPendingCount:0}],
    requests:[optional,{id:"emergency",threadId:"codex:p2:b"}] });
  assert.equal(all[0].group,"action");
  assert.equal(all[0].t.partial,true);
  assert.equal(all[1].group,"live");
  assert.equal(all[1].optional,true);
  assert.equal(classify({...thread,pendingCount:1}).blocked,true);
  assert.equal(classify({...thread,pendingCount:1,blockingPendingCount:0}).group,"later");
  assert.equal(classify({...thread,lastTurnStatus:"interrupted",updatedAt:1}).group,"later");
  assert.equal(classify({...thread,lastTurnStatus:"failed"}).group,"action");
});

test("stale, elapsed and unverified work cannot imply acceptance; only the exact owner-marked result is hidden",()=>{
  const row=classify(thread);
  assert.equal(row.status,"待查看");
  assert.equal(classify(thread,{accepted:row.version}).collected,true);
  assert.equal(classify({...thread,updatedAt:thread.updatedAt+1},{accepted:row.version}).collected,false);
  assert.equal(classify(thread,{accepted:row.version,running:true}).group,"live");
  assert.equal(classify(thread,{review:{status:"evidence",updatedAt:Date.now()}}).collected,false);
  assert.equal(classify(thread,{review:{status:"needs_owner",updatedAt:Date.now()}}).group,"action");
  assert.equal(classify(thread,{review:{status:"needs_owner",updatedAt:1}}).group,"result");
  assert.equal(fingerprint({...thread,updatedAt:thread.updatedAt*1000}),row.version);
});

test("quiet only known ordinary completions and matched nonblocking prompts on this client",()=>{
  const completion={kind:"task_completed",threadId:thread.id};
  const approval={...completion,kind:"approval_required",requestId:optional.id,severity:"urgent"};
  assert.equal(shouldQuiet(completion,"focus",[]),true);
  assert.equal(shouldQuiet(completion,"all",[]),false);
  assert.equal(shouldQuiet(approval,"focus",[optional]),true);
  assert.equal(shouldQuiet(approval,"batch",[optional]),false);
  for(const evt of [{...approval,requestId:"old"},{...approval,threadId:"other"},{...completion,severity:"urgent"},
    {kind:"task_completed"},{kind:"model_issue"},{kind:"attention"},{kind:"local_alert"}]) {
    assert.equal(shouldQuiet(evt,"focus",[optional]),false);
  }
  assert.equal(shouldQuiet(approval,"focus",[{...optional,isBlocking:true}]),false);
});

test("reading order survives background updates; the digest counts a changed task only once",()=>{
  const a=classify(thread),b=classify({...thread,id:"b"}),c=classify({...thread,id:"c"});
  const previous=digestSnapshot([a,b]);
  assert.deepEqual(stableRows([b,c,a],[a.id,b.id]),[a,b,c]);
  assert.deepEqual(digestDiff([a,b],null),[]);
  assert.deepEqual(digestDiff([b,a],previous),[]);
  assert.deepEqual(digestDiff([a,{...b,group:"action",pending:2},c],previous).map(r=>r.id),["b","c"]);
});

test("only current public text provides previews and possible requirements",()=>{
  const data={thread:{turns:[{id:"old",items:[{type:"agentMessage",text:"old.png"}]},
    {id:"new",items:[{type:"userMessage",content:[{type:"text",text:"保留原件。请检查结果。"}]},
      {type:"reasoning",text:"hidden"},{type:"commandExecution",aggregatedOutput:"hidden"},
      {type:"agentMessage",text:"final"}]}]}};
  assert.equal(turnSummary(data).outputs,"final");
  const list=suggestedCriteria(turnSummary(data).ask,[{text:"保留原件"}]);
  assert.deepEqual(list,["请检查结果"]);
  assert.match(withCriteria("导出",list),/请检查结果/);
  assert.equal(withCriteria(" 导出 ",[]),"导出");
});

test("dispatch can use explicit lines or spoken names and keeps ambiguous accounts unselected",()=>{
  const other={...thread,id:"codex:p2:abc",name:"报告摘要"};
  const chart={...thread,id:"deepseek:p3:xyz",name:"曲线绘制",provider:"deepseek"};
  assert.deepEqual(parseDispatch("报告：先出一页\n曲线：再试一组",[thread,chart]).map(x=>x.id),[thread.id,chart.id]);
  assert.deepEqual(parseDispatch("让报告先出一页，然后让 DeepSeek 再试一组",[thread,chart]).map(x=>x.text),["先出一页","再试一组"]);
  assert.equal(parseDispatch("请 Codex 校对",[thread,other])[0].id,"");
  assert.equal(parseDispatch("报告：出图",[thread,{...other,name:"报告"}])[0].id,"");
  assert.equal(parseDispatch("导出附件",[thread,chart])[0].id,"");
});

test("the optional focus bundle is lazy, relative, and each immutable asset has its own content hash",async()=>{
  const root=new URL("../public/",import.meta.url);
  const get=async name=>(await readFile(new URL(name,root),"utf8")).replaceAll("\r\n","\n");
  const js=await get("mobile.js");
  assert.match(js,/import\("\.\/mobile-focus\.js\?v=/);
  assert.doesNotMatch(await get("mobile.html"),/modulepreload".*mobile-focus/);
  const checked=new Set();
  for (const file of ["mobile.js","mobile-focus.js","mobile-focus-actions.js","mobile-team.js","mobile-team-link.js","mobile-team-run.js"]) {
    for (const [,name,v] of (await get(file)).matchAll(/"\.\/(mobile-(?:focus|team)[\w.-]+)\?v=(\w+)"/g)) {
      assert.equal(v,createHash("sha256").update(await get(name)).digest("hex").slice(0,12),name);
      checked.add(name);
    }
  }
  assert.doesNotMatch(await get("mobile-focus.js"),/import\s+.*mobile-team/);
  assert.deepEqual([...checked].sort(),[
    "mobile-focus-actions.js","mobile-focus-model.js","mobile-focus.css","mobile-focus.js",
    "mobile-team-link.js","mobile-team-policy.js","mobile-team-run.js"
  ]);
});

test("both legacy pins and follow marks land in the same follow list", () => {
  for (const flag of [{followUp:true}, {pinned:true}, {followUp:true, pinned:true}]) {
    const item=classify({id:"test", updatedAt:1, ...flag});
    assert.equal(item.following,true);
    assert.equal(item.group,"later");
    assert.equal(item.status,"待跟进");
  }
});
