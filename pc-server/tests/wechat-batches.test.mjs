import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { WeChatImportService } from "../src/wechat-import-service.mjs";

const id = "a".repeat(32);
const other = "b".repeat(32);
async function fixture(t, captureRunner) {
  const dataDir = await mkdtemp(join(tmpdir(), "test-import-"));
  const progress = [];
  const service = new WeChatImportService({ dataDir, scriptPath: join(dataDir, "nonexistent"),
    platform: "win32", captureRunner, onProgress: p => progress.push(p) });
  await service.load();
  t.after(async () => {
    service.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5 });
  });
  return { dataDir, service, progress };
}

test("large nested forwards preserve all original paths, order, preview bytes and replay identity", async t => {
  let jobs = 0;
  const { service } = await fixture(t, async ({inboxDir}) => {
    jobs++;
    const files = [];
    for (let i=0; i<22; i++) {
      const name = "示例素材 " + i + ".jpg";
      const path = join(inboxDir,name);
      await writeFile(path, Buffer.from([i, i+1]));
      files.push({ name, path, kind:"file" });
    }
    return { ok:true, selection:"latest", isMergedRecord:true, text:"示例聊天记录", files };
  });
  const request = { selection:"latest", captureRequestId:id };
  const batch = await service.captureFromDesktop(request);
  assert.equal(batch.ok,true);
  assert.equal(batch.files.length,22);
  assert.equal(batch.warning,"");
  for (const [i,entry] of batch.files.entries()) {
    assert.equal(entry.name,"示例素材 " + i + ".jpg");
    const file = await service.resolveInboxFile(entry.batchId,entry.name);
    assert.deepEqual(await readFile(file.path),Buffer.from([i,i+1]));
  }
  await service.load();
  assert.equal((await service.captureFromDesktop(request)).files.length,22);
  assert.equal(jobs,1);
});

test("mobile expands legacy ZIP sidecars only from a complete, safe receipt in the same batch", async () => {
  const { runInNewContext } = await import("node:vm");
  const src = await readFile(new URL("../public/mobile.js",import.meta.url),"utf8");
  const block=src.slice(src.indexOf("function wxArchiveCount("),src.indexOf("let wxHistoryLoad"));
  const batch="sample-batch-01", dir="C:\\sample\\"+batch+"\\";
  const files=Array.from({length:9},(_,i)=>({name:i+".jpg",path:dir+i+".jpg",kind:"file",batchId:batch}));
  const name="微信原件_10-12_1234567890abcdef.zip";
  files.push({name,path:dir+name,batchId:batch});
  const receipt={files,warning:"已收齐 12 个原件，第 10 个起另有 ZIP 备份。"};
  const valid=[{name:"图 10.jpg",size:42},{name:"11.docx",size:31},{name:"12.png",size:20}];
  let payload={version:1,batch,files:valid},reads=0;
  const instance={formatAttachBytes:String,apiGet:async path=>{
    reads++;
    assert.equal(path,"/api/wechat/file?batch="+batch+"&name="+encodeURIComponent(name+".json"));
    if(payload===null)throw new Error("offline");
    return payload;
  }};
  runInNewContext(block,instance);
  const plain={...receipt,warning:""};
  assert.equal(await instance.expandWxArchive(plain),plain);
  assert.equal(reads,0);
  const expanded=await instance.expandWxArchive(receipt);
  assert.equal(expanded.files.length,12);
  assert.equal(expanded.files[9].path,dir+"图 10.jpg");
  assert.equal(expanded.files[9].isImage,true);
  assert.equal(expanded.files[10].isImage,false);
  assert.equal(expanded.warning,"");
  for(const bad of [null,{version:1,batch:"other",files:valid},{version:1,batch,files:valid.slice(1)},
    ...["../trick","..\\trick","x\r\nz","C:etc","0.JPG","12.png"].map(leaf=>({
      version:1,batch,files:[{name:leaf,size:42},...valid.slice(1)]
    }))]){
    payload=bad;
    assert.equal(await instance.expandWxArchive(receipt),receipt);
  }
  assert.equal(receipt.files.length,10);
});

test("a running ten-slot host can deliver every original without an archive and never apply a partial batch", async () => {
  const { runInNewContext } = await import("node:vm");
  const { isWeChatCaptureNetworkError } = await import("../public/mobile-realtime.js");
  const src = await readFile(new URL("../public/mobile.js",import.meta.url),"utf8");
  const block = src.slice(src.indexOf("function wxArchiveCount("),src.indexOf("let wxHistoryLoad"));
  const batch="example-batch-12", root="C:\\example\\" + batch + "\\";
  const all=Array.from({length:21},(_,i)=>({name:"示例 "+(i+1)+".png",size:1234+i}));
  const files=all.slice(0,10).map(f=>({...f,kind:"file",path:root+f.name,batchId:batch}));
  const receipt={ok:true,files,warning:"已收齐 21 个原件，若只看到前 10 个，请刷新手机页面并重新载入这条记录。"};
  let payload={version:2,batch,files:all};
  const requests=[];
  let drop=false;
  const context={formatAttachBytes:String,isWeChatCaptureNetworkError,setTimeout:fn=>fn(),apiGet:async path=>{
    requests.push(path);
    if (drop) { drop=false; throw new TypeError("Failed to fetch"); }
    if (!payload) throw new Error("offline");
    return payload;
  }};
  runInNewContext(block,context);
  assert.equal(context.wxArchiveCount(receipt),21);
  const expanded=await context.expandWxArchive(receipt);
  assert.equal(expanded.ok,true);
  assert.equal(expanded.warning,"");
  assert.equal(expanded.files.length,21);
  assert.deepEqual(requests,["/api/wechat/file?batch="+batch+"&name=wechat-originals-"+batch+".json"]);
  drop=true;
  assert.equal((await context.expandWxArchive(receipt)).files.length,21);
  assert.equal(requests.length,3);
  assert.equal(new Set(requests).size,1);
  for (const [i,f] of expanded.files.entries()) {
    assert.equal(f.path,root+all[i].name);
    assert.equal(f.size,all[i].size);
    assert.equal(f.previewUrl,"/api/wechat/file?batch="+batch+"&name="+encodeURIComponent(all[i].name));
  }
  const original=payload;
  for(const bad of [null,{...original,version:1},{...original,batch:"wrong"},{...original,files:all.slice(1)},
    {...original,files:all.toReversed()}, {...original,files:all.with(0,{...all[0],size:77})},
    ...["../wrong","..\\wrong","a\rb","C:wrong","示例 1.PNG","./x","bad."].map(name=>({
      ...original,files:all.with(-1,{name,size:1})
    }))]){
    payload=bad;
    const result=await context.expandWxArchive(receipt);
    assert.equal(result.ok,false);
    assert.equal(result.incomplete,true);
    assert.equal(result.files.length,0);
  }
  assert.equal(receipt.files.length,10);
});

test("capture correlates retries and cannot return a different phone's in-flight or completed batch", async t => {
  let calls = 0;
  const { promise, resolve } = Promise.withResolvers();
  const { service, progress } = await fixture(t, () => { calls++; return promise; });
  const first = service.captureFromDesktop({ captureRequestId: id });
  const duplicate = service.captureFromDesktop({ captureRequestId: id });
  const unrelated = service.captureFromDesktop({ captureRequestId: other }).catch(e => e);
  resolve({ ok: true, text: "合成样本" });
  const result = await first;
  assert.equal((await duplicate).id, result.id);
  assert.equal((await unrelated).status, 409);
  assert.equal(result.captureRequestId, id);
  assert.ok(progress.length && progress.every(p => p.captureRequestId === id));
  await service.load();
  assert.equal((await service.captureFromDesktop({ captureRequestId: id })).id, result.id);
  assert.equal(calls, 1);
  assert.equal(service.listItems()[0].captureRequestId, id);
});

test("staging duplicate Chinese file names never overwrites a previous capture and all previews open", async t => {
  const { service, dataDir } = await fixture(t, async ({ inboxDir }) => {
    const files = [];
    for (const [i, name] of ["截图.png","截图_3.png","截图.png","文档.txt"].entries()) {
      const path = join(i === 3 ? inboxDir : dataDir, "raw" + i);
      await writeFile(path, "content-" + i);
      files.push({ path, name });
    }
    const empty = join(dataDir, "empty");
    await writeFile(empty, "");
    files.push({ path: empty });
    return { ok: true, files };
  });
  const result = await service.captureFromDesktop({ captureRequestId: id });
  assert.equal(result.files.length, 4);
  assert.equal(new Set(result.files.map(f => f.name)).size, 4);
  for (const [i, f] of result.files.entries()) {
    const info = await service.resolveInboxFile(f.batchId, f.name);
    assert.equal(await readFile(info.path, "utf8"), "content-" + i);
  }
});

test("failed and empty capture runs clean up empty staging folders", async t => {
  let count = 0;
  const { service } = await fixture(t, async () => {
    if (!count++) throw new Error("synthetic timeout");
    return { ok: true, text: "text only" };
  });
  await assert.rejects(service.captureFromDesktop(), /synthetic timeout/);
  await service.captureFromDesktop();
  const entries = await readdir(service.getInboxRoot(), { withFileTypes: true });
  assert.deepEqual(entries.filter(entry => entry.isDirectory()), []);
});

test("concurrent import preferences persist the latest acknowledged value", async t => {
  const { service } = await fixture(t, async () => ({}));
  await Promise.all(Array.from({ length: 12 }, (_, i) => service.updateConfig({ recentCount: i + 1 })));
  const config = service.getPublicConfig();
  await service.load();
  assert.equal(service.getPublicConfig().recentCount, config.recentCount);
});

test("targeted record capture validates the selector, relays a literal keyword and fences request reuse", async t => {
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  let calls = 0;
  const targetKeyword = "-示例\" (A) [1] 🖼";
  const { service, dataDir } = await fixture(t, async opts => {
    calls++;
    started.resolve(opts);
    await gate.promise;
    return { ok: true, selection: "record", isMergedRecord: true, targetMatched: true, text: "完整记录" };
  });
  const req = { captureRequestId: id, selection: "record", targetKeyword, recentCount: 1 };
  const first = service.captureFromDesktop(req);
  const opts = await started.promise;
  assert.equal(opts.selection, "record");
  assert.equal(opts.targetKeyword, targetKeyword);
  assert.equal(opts.recentCount, 1);
  assert.deepEqual(service.getCaptureResult(id), { captureRequestId: id, pending: true });
  assert.equal(service.getCaptureResult(other), null);
  await assert.rejects(service.captureFromDesktop({ ...req, selection: "latest" }), { status: 409 });
  await assert.rejects(service.captureFromDesktop({ ...req, targetKeyword: "其他" }), { status: 409 });
  gate.resolve();
  const result = await first;
  assert.equal(result.text, "完整记录");
  assert.equal(result.selection, "record");
  assert.equal(service.getCaptureResult(id).id, result.id);
  await service.load();
  assert.equal((await service.captureFromDesktop(req)).id, result.id);
  await assert.rejects(service.captureFromDesktop({ ...req, targetKeyword: "其他" }), { status: 409 });
  for (const invalid of [{ selection: "newest" }, { targetKeyword: "\n坏值" }, { targetKeyword: ["abc"] }, { targetKeyword: "x".repeat(101) }]) {
    await assert.rejects(service.captureFromDesktop(invalid), { status: 400 });
  }
  assert.equal(calls, 1);
  assert.ok(!(await readFile(join(dataDir, "wechat-inbox", "state.json"), "utf8")).includes("示例"));
});

test("partial, stale or mismatched responses cannot replace a previous draft or register a new inbox item", async t => {
  let response;
  const { service, progress } = await fixture(t, async ({ inboxDir }) => {
    const path = join(inboxDir, "screen.png");
    await writeFile(path, "screenshot");
    return { ok: true, selection: "record", isMergedRecord: true, targetMatched: true,
      text: "错误的内容", files: [{ path, kind: "screenshot" }], ...response };
  });
  const variants = [
    { ok: false, warning: "无法确认" },
    { incomplete: true, warning: "仅摘要" },
    { isMergedRecord: false },
    { selection: "auto" },
    { targetMatched: false },
    { text: "" },
  ];
  for (const [i, variant] of variants.entries()) {
    response = variant;
    const captureRequestId = String(i).repeat(32);
    const result = await service.captureFromDesktop({ captureRequestId, selection: "record", targetKeyword: "合并" });
    assert.equal(result.ok, false);
    assert.equal(result.text, "");
    assert.deepEqual(result.files, []);
    assert.ok(result.warning);
    assert.equal(service.getCaptureResult(captureRequestId).warning, result.warning);
    assert.equal(progress.at(-1).active, false);
    assert.equal(progress.at(-1).error, true);
    assert.equal(progress.some(p => p.pct === 96 || p.pct === 100), false);
  }
  assert.deepEqual(service.listItems(), []);
  assert.deepEqual(await readdir(service.getInboxRoot()), ["state.json"]);
  await service.load();
  const failed = service.getCaptureResult("1".repeat(32));
  assert.equal(failed.incomplete, true);
  assert.ok(!JSON.stringify(failed).includes("错误的内容"));
});

test("matching signatures do not evict receipts from two independent phones, including after reload", async t => {
  let calls = 0;
  const { service } = await fixture(t, async ({ inboxDir }) => {
    const path = join(inboxDir, "附件.txt");
    await writeFile(path, "sample" + (++calls));
    return { ok: true, text: "内容相同", files: [{ path }] };
  });
  const a = await service.captureFromDesktop({ captureRequestId: id });
  const b = await service.captureFromDesktop({ captureRequestId: other });
  assert.notEqual(a.id, b.id);
  await service.load();
  assert.equal((await service.captureFromDesktop({ captureRequestId: id })).id, a.id);
  assert.equal(await readFile(service.getCaptureResult(id).files[0].path, "utf8"), "sample1");
  assert.equal(await readFile(service.getCaptureResult(other).files[0].path, "utf8"), "sample2");
  assert.equal(calls, 2);
  await service.ackInbox({ action: "imported", id: a.id });
  assert.equal(await readFile(service.getCaptureResult(id).files[0].path, "utf8"), "sample1");
  await service.ackInbox({ action: "delete", id: a.id });
  assert.equal(service.getCaptureResult(id), null);
  assert.equal(service.getCaptureResult(other).id, b.id);
  await service.ackInbox({ action: "clear" });
  await service.load();
  assert.equal(service.getCaptureResult(other), null);
  assert.equal(await readFile(a.files[0].path, "utf8"), "sample1");
});

test("timeout and empty capture receipts survive reload without relaunching the desktop", async t => {
  let calls = 0;
  const { service, progress } = await fixture(t, async ({ inboxDir }) => {
    await writeFile(join(inboxDir, "partial"), "discard");
    if (++calls === 1) throw Object.assign(new Error("sensitive script detail"), { status: 504 });
    return { ok: true, files: [] };
  });
  await assert.rejects(service.captureFromDesktop({ captureRequestId: id }), { status: 504 });
  assert.equal(progress.at(-1).active, false);
  assert.equal(service.getCaptureResult(id).ok, false);
  assert.match(service.getCaptureResult(id).warning, /超时/);
  assert.equal(service.getCaptureResult(other), null);
  const empty = await service.captureFromDesktop({ captureRequestId: other });
  assert.equal(empty.ok, false);
  await service.load();
  assert.match((await service.captureFromDesktop({ captureRequestId: id })).warning, /超时/);
  assert.equal((await service.captureFromDesktop({ captureRequestId: other })).warning, empty.warning);
  assert.deepEqual(await readdir(service.getInboxRoot()), ["state.json"]);
  assert.ok(!(await readFile(join(service.getInboxRoot(), "state.json"), "utf8")).includes("sensitive"));
  assert.equal(calls, 2);
});

test("watcher never accumulates baseline or duplicate batches, but accepts same-sized revised files", async t => {
  let bytes = "alpha";
  const { service } = await fixture(t, async ({ inboxDir, selection }) => {
    const path = join(inboxDir, "文档.txt");
    await writeFile(path, bytes);
    return { ok: true, selection, isMergedRecord: selection === "record", text: selection + " 同名附件", files: [{ path }] };
  });
  const capture = () => service.captureFromDesktop({ fromWatcher: true });
  assert.ok((await capture()).seeded);
  assert.ok((await capture()).unchanged);
  assert.deepEqual(await readdir(service.getInboxRoot()), ["state.json"]);
  const manual = await service.captureFromDesktop({ captureRequestId: id, selection: "record" });
  assert.ok((await capture()).unchanged);
  bytes = "bravo";
  const revised = await capture();
  assert.equal(revised.isNew, true);
  assert.equal(await readFile(revised.files[0].path, "utf8"), bytes);
  assert.equal(await readFile(manual.files[0].path, "utf8"), "alpha");
  assert.equal((await readdir(service.getInboxRoot(), { withFileTypes: true })).filter(it => it.isDirectory()).length, 2);
});

test("a merged record with an inaccessible or changed original is never acknowledged as complete", async t => {
  for (const missing of [true, false]) {
    const { service } = await fixture(t, async ({ inboxDir }) => {
      const path = join(inboxDir, "example.txt");
      if (!missing) await writeFile(path, "new");
      return { ok:true, isMergedRecord:true, text:"示例正文", selection:"latest",
        files:[{path,name:"example.txt",kind:"file",size:15}] };
    });
    const entry = await service.captureFromDesktop({captureRequestId:id,selection:"latest"});
    assert.equal(entry.ok,false);
    assert.equal(entry.incomplete,true);
    assert.equal(entry.files.length,0);
    assert.equal(service.listItems().length,0);
    assert.equal(service.getCaptureResult(id).ok,false);
  }
});

test("missing attachments are reported, Unicode long names still have safe usable previews", async t => {
  const { service } = await fixture(t, async ({ inboxDir }) => {
    const path = join(inboxDir, "sample.png");
    await writeFile(path, "image bytes");
    return { ok: true, files: [{ path: join(inboxDir, "missing.png") },
      { path, name: "a".repeat(135) + "💡".repeat(4) + ".png" }] };
  });
  const result = await service.captureFromDesktop({ captureRequestId: id });
  assert.match(result.warning, /1 个附件/);
  assert.equal(result.files.length, 1);
  assert.ok(result.files[0].isImage);
  assert.ok(result.files[0].name.endsWith(".png"));
  const { batchId, name } = result.files[0];
  assert.equal(await readFile((await service.resolveInboxFile(batchId, name)).path, "utf8"), "image bytes");
});

test("Windows capture bridge uses the script selection and keeps Unicode keywords out of argv", {
  skip: process.platform !== "win32",
}, async t => {
  const dataDir = await mkdtemp(join(tmpdir(), "test-capture-bridge-"));
  const scriptPath = join(dataDir, "mock-script.ps1");
  const progress = [];
  const service = new WeChatImportService({ dataDir, scriptPath, onProgress: p => progress.push(p) });
  t.after(async () => {
    service.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5 });
  });
  // A synthetic CLI fixture only. No application windows or desktop APIs.
  await writeFile(scriptPath, `\uFEFFparam(
    [string]$Mode, [string]$Selection,
    [string]$TargetKeyword = $env:CANTOR_WECHAT_TARGET_KEYWORD,
    [string]$InboxDir, [int]$RecentCount, [switch]$CaptureScreenshots
  )
  $ErrorActionPreference = 'Stop'
  [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
  if ($TargetKeyword.Trim() -and [Environment]::CommandLine.Contains('示例')) { throw 'keyword leaked' }
  if ($Selection -eq 'record' -and $TargetKeyword -ne '-示例[A] "天气" 🖼') { throw 'wrong keyword' }
  if ($Selection -eq 'latest' -and $TargetKeyword.Trim()) { throw 'stale keyword' }
  Write-Output '@@PROGRESS@@ {"pct":42,"label":"合成进度"}'
  @{
    ok = $true; selection = $Selection; targetMatched = [bool]$TargetKeyword;
    isMergedRecord = ($Selection -eq 'record'); text = "合成文本 $Selection $RecentCount"
  } | ConvertTo-Json -Compress
  `, "utf8");
  await service.load();
  const result = await service.captureFromDesktop({
    captureRequestId: id, selection: "record", targetKeyword: '-示例[A] "天气" 🖼', recentCount: 4,
  });
  assert.equal(result.ok, true);
  assert.equal(result.text, "合成文本 record 4");
  assert.ok(progress.some(p => p.label === "合成进度" && p.captureRequestId === id));
  const latest = await service.captureFromDesktop({ captureRequestId: other, selection: "latest" });
  assert.equal(latest.text, "合成文本 latest 6");
});

test("WeChat capture relays structured download progress via getActiveProgress and accepts files larger than 45 MB", async t => {
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  const { service, dataDir, progress } = await fixture(t, async ({ onProgress }) => {
    onProgress({
      active: true,
      pct: 71,
      label: "下载(0/2) 素材.pptx · 118.4 MB/222.0 MB · 18.5MB/s",
      stage: "downloading",
      fileName: "素材.pptx",
      downloadedBytes: 124_151_398,
      totalBytes: 232_783_872,
      filePct: 53,
      speedBps: 19_398_656,
      fileIndex: 1,
      fileTotal: 2,
    });
    started.resolve();
    await gate.promise;
    const bigPath = join(dataDir, "答辩ppt.pptx");
    // Create a 60 MB sparse/zero-filled file in milliseconds to verify no 45 MB limit exists
    const { open } = await import("node:fs/promises");
    const fh = await open(bigPath, "w");
    try {
      await fh.truncate(60 * 1024 * 1024);
    } finally {
      await fh.close();
    }
    return {
      ok: true,
      selection: "latest",
      isMergedRecord: true,
      text: "大文件测试",
      files: [{ path: bigPath, name: "答辩ppt.pptx", kind: "file" }],
    };
  });
  const pending = service.captureFromDesktop({ captureRequestId: id, selection: "latest" });
  await started.promise;
  const active = service.getActiveProgress();
  assert.equal(active.active, true);
  assert.equal(active.captureRequestId, id);
  assert.equal(active.stage, "downloading");
  assert.equal(active.fileName, "素材.pptx");
  assert.equal(active.filePct, 53);
  assert.equal(active.downloadedBytes, 124_151_398);
  assert.equal(active.totalBytes, 232_783_872);
  gate.resolve();
  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(result.files.length, 1);
  assert.equal(result.files[0].name, "答辩ppt.pptx");
  assert.equal(result.files[0].size, 60 * 1024 * 1024);
  assert.equal(result.files[0].sizeLabel, "60.0 MB");
  assert.equal(service.getActiveProgress(), null);
  assert.ok(progress.some(p => p.stage === "downloading" && p.filePct === 53));
});

test("a silent Windows worker times out during startup without a ten minute lock",{
  skip:process.platform!=="win32", timeout:35000,
},async t=>{
  const dir=await mkdtemp(join(tmpdir(),"wx-silent-"));
  const scriptPath=join(dir,"silent.ps1");
  const service=new WeChatImportService({dataDir:dir,scriptPath});
  t.after(async()=>{service.close();await rm(dir,{recursive:true,force:true,maxRetries:3});});
  await writeFile(scriptPath,'param([string]$Mode,[string]$Selection,[string]$InboxDir,[int]$RecentCount,[switch]$CaptureScreenshots)\r\nStart-Sleep -Seconds 90\r\n');
  await service.load();
  const result=await service.captureFromDesktop({captureRequestId:id, selection:"latest"});
  assert.equal(result.ok,false);
  assert.match(result.warning,/初始化/);
  assert.equal(service.getActiveProgress(),null);
  assert.equal(service.getCaptureResult(id).pending,undefined);
  await writeFile(scriptPath,'param([string]$Mode,[string]$Selection,[string]$InboxDir,[int]$RecentCount,[switch]$CaptureScreenshots)\r\nWrite-Output \'{"ok":true,"selection":"latest","text":"test"}\'\r\n');
  assert.equal((await service.captureFromDesktop({captureRequestId:other,selection:"latest"})).ok,true);
});

test("a Windows worker stuck after 26% releases its receipt and accepts the next request", {
  skip: process.platform !== "win32", timeout: 37000,
}, async t => {
  const dataDir = await mkdtemp(join(tmpdir(), "wx-navigation-"));
  const scriptPath = join(dataDir, "locating.ps1");
  const progress = [];
  const service = new WeChatImportService({ dataDir, scriptPath, onProgress: p => progress.push(p) });
  t.after(async () => {
    await service.close();
    await rm(dataDir, {recursive:true,force:true,maxRetries:3});
  });
  const params = "param([string]$Mode,[string]$Selection,[string]$InboxDir,[int]$RecentCount,[switch]$CaptureScreenshots)\r\n";
  await writeFile(scriptPath, params + [
    "Write-Output '@@PROGRESS@@ {\"pct\":25,\"label\":\"finding\"}'",
    "1..12 | ForEach-Object { Write-Output '@@PROGRESS@@ {\"pct\":26,\"label\":\"finding\"}'; Start-Sleep -Seconds 3 }",
  ].join("\r\n"));
  await service.load();
  const result = await service.captureFromDesktop({captureRequestId:id, selection:"latest"});
  assert.ok(progress.filter(p => p.pct === 26).length >= 2);
  assert.equal(result.ok, false);
  assert.match(result.warning, /未响应/);
  assert.equal(service.getCaptureResult(id).pending, undefined);
  assert.equal(service.getActiveProgress(), null);
  await writeFile(scriptPath, params + "Write-Output '{\"ok\":true,\"selection\":\"latest\",\"text\":\"ok\"}'\r\n");
  assert.equal((await service.captureFromDesktop({captureRequestId:other, selection:"latest"})).ok,true);
});

test("an inherited output pipe cannot hold a finished capture open", {
  skip: process.platform !== "win32", timeout: 20000,
}, async t => {
  const dataDir = await mkdtemp(join(tmpdir(),"wx-pipe-"));
  const scriptPath = join(dataDir,"pipe.ps1");
  let readyAt;
  const service = new WeChatImportService({dataDir,scriptPath,onProgress:p=>{
    if (p.stage === "ready") readyAt = performance.now();
  }});
  t.after(async () => {
    await service.close();
    await rm(dataDir,{recursive:true,force:true,maxRetries:3});
  });
  // This short-lived fixture has no desktop access. A child of the host
  // may retain an inherited copy of its parent's stdout/stderr handles.
  await writeFile(scriptPath, String.raw`param([string]$Mode,[string]$Selection,[string]$InboxDir,[int]$RecentCount,[switch]$CaptureScreenshots)
$psi = New-Object Diagnostics.ProcessStartInfo
$psi.FileName = 'powershell.exe'
$psi.Arguments = '-NoProfile -NonInteractive -Command "Start-Sleep -Seconds 6"'
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.RedirectStandardInput = $true
$fixture = [Diagnostics.Process]::Start($psi)
$fixture.StandardInput.Close()
$fixture.Dispose()
[Console]::WriteLine('@@PROGRESS@@ {"pct":34,"stage":"ready"}')
[Console]::WriteLine('{"ok":true,"selection":"latest","text":"delivered"}')`);
  await service.load();
  const result = await service.captureFromDesktop({captureRequestId:id,selection:"latest"});
  assert.equal(result.text,"delivered");
  assert.ok(performance.now() - readyAt < 4500);
  assert.equal(service.getActiveProgress(),null);
});

test("a blocked volume during staging never launches the desktop and cannot hold the next request", {timeout:20000}, async t => {
  const { default:fs } = await import("node:fs/promises");
  const { syncBuiltinESMExports } = await import("node:module");
  let calls=0;
  const { service } = await fixture(t, async () => { calls++; return {ok:true,text:"第二批"}; });
  const mkdir=fs.mkdir;
  const blocked=Promise.withResolvers();
  let gate=true;
  const handle=t.mock.method(fs,"mkdir",function(path,...rest){
    if(gate && path===service.getInboxRoot()) {
      gate=false;
      return blocked.promise;
    }
    return mkdir(path,...rest);
  });
  syncBuiltinESMExports();
  try {
    const job=service.captureFromDesktop({captureRequestId:id});
    await assert.rejects(job,{code:"wechat_storage_timeout"});
    assert.equal(calls,0);
    assert.equal(service.getActiveProgress(),null);
    assert.equal(service.getCaptureResult(id).ok,false);
    assert.match(service.getCaptureResult(id).warning,/文件读写超时/);
    assert.equal((await service.captureFromDesktop({captureRequestId:other})).ok,true);
    assert.equal(calls,1);
  } finally {
    handle.mock.restore();
    syncBuiltinESMExports();
    blocked.reject(new Error("synthetic device offline"));
    await new Promise(r=>setImmediate(r));
  }
  assert.equal(calls,1);
});

test("an error receipt is terminal even while its state write is stalled", {timeout:10000},async t=>{
  const {default:fs}=await import("node:fs/promises");
  const {syncBuiltinESMExports}=await import("node:module");
  const {service}=await fixture(t,async()=>{throw new Error("synthetic");});
  const blocked=Promise.withResolvers();
  const saving=Promise.withResolvers();
  const handle=t.mock.method(fs,"writeFile",()=>{saving.resolve();return blocked.promise;});
  syncBuiltinESMExports();
  try {
    const job=service.captureFromDesktop({captureRequestId:id});
    const failed=assert.rejects(job,/synthetic/);
    await saving.promise;
    assert.equal(service.getCaptureResult(id).ok,false);
    assert.equal(service.getActiveProgress(),null);
    await failed;
    assert.equal((await service.captureFromDesktop({captureRequestId:id})).ok,false);
  } finally {
    handle.mock.restore();
    syncBuiltinESMExports();
    blocked.reject(new Error("synthetic stalled write"));
    await new Promise(r=>setImmediate(r));
  }
});
