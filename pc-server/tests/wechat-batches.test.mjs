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
