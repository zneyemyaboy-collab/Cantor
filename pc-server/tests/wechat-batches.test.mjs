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
