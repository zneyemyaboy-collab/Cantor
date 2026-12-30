import { isFollowing, saveFollow } from "../public/thread-follow.js";
import assert from "node:assert/strict";
import test from "node:test";
import { recoverExecInput, isHomeConversation, copyMobileText, createThreadTitles, groupConversations, readConversationIndex, isIdleConversation, idleArchiveMs, groupByWorkspace, workspaceKey, workspaceRows, validateTitle } from "../public/mobile-conversation.js";
import { evaluateTitleMutation } from "../src/thread-title-policy.mjs";

test("copy preserves Markdown, line breaks, punctuation and Unicode", async () => {
  const text = "示例 😀\n\n| A | B |\n|---|---|\n| < | & |\n\n```js\n  const n = 2;\n```";
  const writes = [];
  await copyMobileText(text, { clipboard: { writeText: async (value) => writes.push(value) } }, null);
  assert.deepEqual(writes, [text]);
  await assert.rejects(copyMobileText("", {}, null), /没有可复制/);
});

test("LAN and denied writes fall back to a single temporary selection, restore drafts and report refusal", async () => {
  const fields = new Set();
  const writes = [];
  let focusCount = 0;
  let selected;
  let allowCopy = true;
  const doc = {
    activeElement: {
      isConnected: true, selectionStart: 2, selectionEnd: 5, selectionDirection: "backward",
      focus: ({ preventScroll }) => { if (preventScroll) focusCount++; },
      setSelectionRange: (...selection) => { selected = selection; },
    },
    createElement: () => ({
      style: {}, focus() {}, select() {},
      setSelectionRange(start, end) { this.selected = this.value.slice(start, end); },
      remove() { fields.delete(this); },
    }),
    body: { appendChild: (field) => fields.add(field) },
    execCommand(action) {
      assert.equal(action, "copy");
      assert.equal(fields.size, 1);
      if (allowCopy) writes.push([...fields][0].selected);
      return allowCopy;
    },
  };
  await copyMobileText("第一条", {}, doc);
  await copyMobileText("第二条", { clipboard: { writeText: async () => { throw Error("denied"); } } }, doc);
  allowCopy = false;
  await assert.rejects(copyMobileText("失败", {}, doc), /剪贴板/);
  assert.equal(fields.size, 0);
  assert.equal(focusCount, 3);
  assert.deepEqual(selected, [2, 5, "backward"]);
  assert.deepEqual(writes, ["第一条", "第二条"]);
});

test("manual titles match server validation and are protected against automatic replacement", () => {
  for (const text of ["", "   ", "  中文\n标题 <&>  ", "字".repeat(200), "字".repeat(201), "🔥".repeat(101)]) {
    const { name, error } = validateTitle(text);
    const result = evaluateTitleMutation({}, { source: "user", name: text });
    assert.equal(!error, result.ok);
    if (!error) {
      assert.equal(name, result.nextCustomName);
      assert.equal(result.titleState, "user");
      const later = evaluateTitleMutation({ customName: name, titleMeta: result.nextTitleMeta },
        { source: "agent", name: "自动摘要" });
      assert.equal(later.skipped, true);
      assert.equal(later.reason, "locked_by_user");
    }
  }
});

test("late list/detail responses respect a newer rename for the exact profile and thread only", () => {
  const titles = createThreadTitles();
  const first = { id: "codex:a:demo", title: "旧标题" };
  const second = { id: "codex:b:demo", title: "其他账号" };
  const before = titles.version();
  assert.ok(!titles.record(first.id, "  "));
  titles.record(first.id, "新标题");
  const middle = titles.version();
  assert.equal(titles.changed(first.id, before), true);
  assert.ok(titles.apply(first, before));
  assert.equal(first.name, "新标题");
  assert.equal(first.title, "新标题");
  assert.ok(!titles.apply(second, before));
  assert.equal(second.title, "其他账号");
  titles.record(first.id, "电脑改名");
  assert.ok(titles.apply(first, middle));
  assert.equal(first.name, "电脑改名");
  const fresh = { id: first.id, name: "断开后再次编辑" };
  assert.ok(!titles.apply(fresh, titles.version()));
  assert.equal(fresh.name, "断开后再次编辑");
});

test("the mobile inbox excludes delegated work on all engines, without treating forks or user titles as child jobs", () => {
  for (const provider of ["codex", "antigravity", "deepseek"]) {
    const row = { provider, id: provider + ":demo:t" };
    for (const hint of [{ threadSource:"subagent" },{ source:{subAgent:{thread_spawn:{}}} },
      { isSubagent:true }, { origin:"subagent" }, { source:"subAgent" },
      {preview:"【Cantor 团队 · 执行者】按当前角色执行，只为本次任务工作。"}]) {
      assert.equal(isHomeConversation({ ...row, ...hint }), false, JSON.stringify(hint));
    }
    assert.equal(isHomeConversation({ ...row, parentThreadId:"fork", name:"subagent", preview:"Use image_generation tool" }), true);
  }
  assert.equal(isHomeConversation({ id:"a", provider:"antigravity", parentConversationId:"main" }),false);
  assert.equal(isHomeConversation({ id:"a", provider:"antigravity", parent_conversation_id:"  " }),true);
  const ds = { id:"d", provider:"deepseek", nativeSource:"dsh" };
  assert.equal(isHomeConversation({ ...ds, delegationDepth:2 }), false);
  assert.equal(isHomeConversation({ ...ds, preview:"你是只读研究子代理。检查结果" }),false);
  assert.equal(isHomeConversation({ ...ds, preview:"你是只读研究子代理。检查结果",threadSource:"user" }),true);
  const job = { id:"c", provider:"codex", source:"exec", threadSource:"user" };
  for (const preview of ["Use image_generation tool to generate a single image", "Use ONLY the built-in image_gen tool once",
    "Generate ONE wide horizontal landscape image", "Use the image generation tool to create a photo"]) {
    assert.equal(isHomeConversation({ ...job, preview }),false);
    assert.equal(isHomeConversation({ ...job, preview, source:"vscode" }),true);
    assert.equal(isHomeConversation({ ...job, preview, hasFollowUpTurns:true }),true);
    assert.equal(isHomeConversation({ ...job, preview, pinned:true }),true);
  }
  assert.equal(isHomeConversation({ ...job, preview:"Generate one report on costs" }),true);
  assert.equal(isHomeConversation({ ...job, name:"Use image_generation tool",preview:"Check a report" }),true);
});

test("requests win over execution and legacy pins merge into a single follow group", () => {
  const threads = [
    { id: "recent", updatedAt: 95 },
    { id: "waiting", pendingCount: 1, live: true },
    { id: "queued", queuedCount: 2 },
    { id: "follow", updatedAt: 81, followUp: true },
    { id: "running", updatedAt: 55, live: true, followUp: true },
    { id: "desk", updatedAt: 40, live: true, desktopLive: true, pinned: true },
    { id: "failed", lastTurnStatus: "failed" },
    { id: "cancelled", turns: [{ status: "interrupted" }] },
    { id: "older", updatedAt: 44, pinned: true },
    { id: "archive", updatedAt: 300, archived: true, pinned: true },
  ];
  const before = structuredClone(threads);
  const options = { pending: (row) => row.pendingCount, running: (row) => row.live };
  const groups = (archived = false) => groupConversations(threads, { ...options, archived })
    .map(({ label, items }) => [label, items.map((t) => t.id)]);
  assert.deepEqual(groups(), [
    ["待处理", ["waiting"]], ["运行中", ["running", "desk"]], ["排队中", ["queued"]],
    ["待跟进", ["follow", "older"]], ["未完成", ["failed", "cancelled"]], ["已完成", ["recent"]],
  ]);
  assert.deepEqual(groups(true), [["已归档", ["archive"]]]);
  assert.deepEqual(threads, before);
  Object.assign(threads[3], { pendingCount: 1, pinned: true });
  assert.deepEqual(groups()[0], ["待处理", ["follow", "waiting"]]);
  assert.deepEqual(groups().find(([label]) => label === "待跟进")[1], ["older"]);
  Object.assign(threads[3], { pendingCount: 0, queuedCount: 1 });
  assert.deepEqual(groups()[2], ["排队中", ["follow", "queued"]]);
  threads[3].queuedCount = 0;
  assert.deepEqual(groups()[3], ["待跟进", ["follow", "older"]]);
  Object.assign(threads[1], { pendingCount: 0, live: false, updatedAt: 99 });
  assert.deepEqual(groups().at(-1), ["已完成", ["waiting", "recent"]]);
});

test("workspace grouping merges equivalent Windows paths across providers and keeps distinct roots", () => {
  const input = [
    {id:"one",provider:"codex",cwd:"C:\\Study\\Folder\\",updatedAt:4},
    {id:"two",provider:"deepseek",cwd:"\\\\?\\C:\\study\\folder",updatedAt:2,live:true},
    {id:"three",provider:"antigravity",cwd:"C:/STUDY/folder",updatedAt:5,pendingCount:1},
    {id:"other",cwd:"D:/Work/Folder",updatedAt:12},
    {id:"empty",cwd:""},
    {id:"archived",archived:true,cwd:"C:/study/folder"},
    {id:"sub",isSubagent:true,cwd:"C:/study/folder"}
  ];
  const groups = groupByWorkspace(groupConversations(input.filter(isHomeConversation),
    { pending:t=>t.pendingCount, running:t=>t.live }));
  assert.equal(groups.length,3);
  assert.equal(groups[0].running,1);
  assert.equal(groups[0].waiting,1);
  assert.deepEqual(groups[0].rows.map(r=>r.thread.id),["three","two","one"]);
  assert.equal(groups[0].name.toLowerCase(),"study/folder");
  assert.equal(groups[1].name,"Work/Folder");
  assert.equal(groups[2].name,"未指定工作区");
  assert.equal(workspaceKey("\\\\?\\UNC\\Server\\Data\\"),workspaceKey("//server/data"));
  assert.notEqual(workspaceKey("/home/Project"),workspaceKey("/home/project"));
  assert.notEqual(workspaceKey("C:/root"),workspaceKey("C:/root/child"));
});

test("workspace aliases and compact rows preserve pinned and active work ahead of history", () => {
  const threads = Array.from({length:14},(_,i)=>({
    id:"row"+i, cwd:"C:/demo", updatedAt:i, live:i<4, pinned:i===5,queuedCount:i===6?1:0
  }));
  const [g] = groupByWorkspace(groupConversations(threads,{pending:()=>0,running:t=>t.live}),{"c:\\demo":{alias:"课程"}});
  assert.equal(g.name,"课程");
  assert.deepEqual(workspaceRows(g.rows).map(x=>x.thread.id),["row3","row2","row1","row0","row6","row5"]);
  assert.equal(workspaceRows(g.rows,true).length,14);
  assert.equal(workspaceRows(g.rows.slice(6)).length,5);
});

test("three-day inactivity is per conversation, not per folder, and protected rows never expire", () => {
  const now = Date.UTC(2026, 1, 7, 7, 16, 0);
  const idle = {id:"old",cwd:"C:/same",updatedAt: (now - 72 * 3600_000) / 1000};
  const newer = {...idle,id:"active",updatedAt:now - idleArchiveMs + 1};
  assert.equal(isIdleConversation(idle, now), true);
  assert.equal(isIdleConversation(newer, now), false);
  assert.equal(isIdleConversation({...idle, updatedAt:now}, now), false);
  assert.equal(isIdleConversation(idle, now, now-1000), false);
  assert.equal(isIdleConversation(idle, now + idleArchiveMs, now), true);
  for (const props of [{cwd:"/work/another"},{provider:"claude"},{cwd:""}]) {
    assert.equal(isIdleConversation({...idle,...props}, now), true);
  }
  for (const props of [{followUp:true},{pinned:true},{followUp:true,followUpUpdatedAt:now},{pendingCount:1}, {live:true}, {desktopLive:true},
    {blockingPendingCount:1}, {nativeQueuedCount:1}, {queuedCount:1}, {lastTurnStatus:"inProgress"},
    {goalState:{status:"active"}}, {updatedAt:null}, {updatedAt:now+5000}, {archived:true}]) {
    assert.equal(isIdleConversation({...idle,...props},now),false,JSON.stringify(props));
  }
});

test("all workspaces share the idle index even when the home feed is capped", async () => {
  const calls = [];
  const rows = Array.from({length: 1900}, (_, i) => ({id:String(i), archived:i%3===0, updatedAt:100}));
  const result = await readConversationIndex(async url => {
    const p = new URL(url, "http://localhost").searchParams;
    assert.equal(p.get("archived"), "all");
    calls.push(+p.get("limit"));
    return {threads:rows.slice(0, calls.at(-1))};
  });
  assert.deepEqual(calls, [768,1536,3072]);
  assert.equal(result.length, 1900);
  assert.ok(isIdleConversation(result.at(-2), Date.now()));
  assert.deepEqual(await readConversationIndex(async () => ({threads:rows}), () => true), []);
});

test("newest follow first even when an older follow has newer messages", async () => {
  const { buildProjectGroups } = await import("../public/project-board.js");
  const base = { cwd: "C:/demo", followUp: true };
  const threads = [
    { ...base, id: "first", updatedAt: 99, followUpUpdatedAt: 20.1 },
    { ...base, id: "second", updatedAt: 1, followUpUpdatedAt: 20.2 },
    { cwd: base.cwd, id: "legacy", updatedAt: 100, pinned: true },
  ];
  const expected = ["second", "first", "legacy"];
  const groups = groupConversations(threads, {pending:()=>0, running:()=>false});
  assert.deepEqual(groups[0].items.map(t => t.id), expected);
  assert.deepEqual(groupByWorkspace(groups)[0].rows.map(r => r.thread.id), expected);
  assert.deepEqual(buildProjectGroups(threads)[0].threads.map(t => t.id), expected);
});

test("one follow flag across workspace and status views, including old clients", async () => {
  const tagged={ id:"codex:a:id", updatedAt:1, followUp:true, pinned:true, cwd:"C:/demo" };
  const plain={ id:"codex:a:another", updatedAt:2, cwd:"C:/demo" };
  const [ws]=groupByWorkspace(groupConversations([plain,tagged], {pending:()=>0,running:()=>false}));
  assert.equal(ws.following,1);
  assert.equal(ws.rows[0].thread.id,tagged.id);
  assert.equal(ws.rows.filter(r=>isFollowing(r.thread)).length,1);
  assert.equal(isIdleConversation(tagged, Date.now()),false);
  const ops=[];
  const post=async (route,body)=>{ops.push([route,body]);return {ok:true,...body};};
  const result=await saveFollow(post,tagged.id,tagged,{followUp:false});
  assert.deepEqual(ops.map(o=>o[0]),["pin","followup"]);
  assert.equal(isFollowing(result),false);
  ops.length=0;
  assert.ok(isFollowing(await saveFollow(post,plain.id,plain,{followUp:true})));
  assert.deepEqual(ops.map(o=>o[0]),["followup"]);
  await assert.rejects(saveFollow(async()=>({ok:true,threadId:"other",pinned:false}),tagged.id,tagged,{followUp:false}));
});

test("Codex exec launched from an Antigravity scratch directory stays out of the inbox", () => {
  const helper = { id:"codex:test:one", provider:"codex", source:"exec", threadSource:"user",
    cwd:"C:\\work\\.gemini\\antigravity\\brain\\11111111-2222-3333-4444-555555555555\\scratch",
    preview:"检查附件" };
  assert.equal(isHomeConversation(helper),false);
  assert.equal(isHomeConversation({...helper,cwd:helper.cwd.replaceAll("\\","/")+"/"}),false);
  assert.equal(isHomeConversation({...helper,source:"vscode"}),true);
  assert.equal(isHomeConversation({...helper,provider:"deepseek"}),true);
  assert.equal(isHomeConversation({...helper,cwd:"C:/projects/scratch"}),true);
  assert.equal(isHomeConversation({...helper,cwd:helper.cwd+"/source"}),true);
  assert.equal(isHomeConversation({...helper,name:"我需要跟进的检查"}),true);
  assert.equal(isHomeConversation({...helper,hasFollowUpTurns:true}),true);
  assert.equal(isHomeConversation({...helper,pinned:true}),true);
});

test("verified exec display recovery is isolated to one matching prompt and never overwrites history", async () => {
  const cwd="D:/work/.gemini/antigravity/brain/11111111-2222-3333-4444-555555555555/scratch";
  const text="请核对所有的主题和版式。检查标题换行。\n- final example document 2025/04/21\n本项只验证中文传输是否完整。";
  const firstUserText=text.replace(/[^\x00-\x7f]/g,"?");
  const t=Object.freeze({id:"codex:test:two",provider:"codex",source:"exec",firstUserText,cwd,createdAt:200});
  const name="codex_v1_review_prompt.txt", size=Buffer.byteLength(text);
  const row={kind:"file",name,size};
  const file={threadId:t.id,name,size,content:text,mtimeMs:188000};
  const dir={threadId:t.id,isDirectory:true,entries:[row,{name:"other.txt",kind:"file",size}]};
  const lookup=(meta=file,listing=dir)=>async p=>{
    assert.ok(p===cwd || p===cwd+"/"+name);
    return p===cwd ? listing : meta;
  };
  assert.equal(await recoverExecInput(t,lookup()),text);
  assert.equal(t.firstUserText,firstUserText);
  for (const edit of [{source:"vscode"},{provider:"claude"},{cwd:"D:/demo"},{firstUserText:text},
    {firstUserText:"?".repeat(100)}]){
    assert.equal(await recoverExecInput({...t,...edit},()=>assert.fail("no lookup")), "");
  }
  for (const change of [{threadId:"other"},{name:"other"},{size:1},{truncated:true},
    {mtimeMs:205000},{content:text.replace("final","draft")}]) {
    assert.equal(await recoverExecInput(t,lookup({...file,...change})), "");
  }
  for (const invalid of [{threadId:"other"},{truncated:true},
    {entries:[{...row,name:"../codex_prompt.txt"}]},{entries:[{...row,size:1024*1024}]}]){
    assert.equal(await recoverExecInput(t,lookup(file,{...dir,...invalid})),"");
  }
  const secondName="codex_v1_repeat_prompt.txt";
  const ambiguous=p=>p===cwd ? {...dir,entries:[row,{...row,name:secondName}]} :
    p.endsWith(secondName) ? {...file,name:secondName,content:text.replace("主题","配色")} : file;
  assert.equal(await recoverExecInput(t,ambiguous), "");
});
