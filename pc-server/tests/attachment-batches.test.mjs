import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProviderHub } from "../src/provider-hub.mjs";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "uploads-batch-"));
  const hub = new ProviderHub({ providers: [], enableSearchIndex: false, enableQueueDrain: false,
    env: { HOME: root, USERPROFILE: root }, dataDir: root });
  await hub.init();
  t.after(async () => { await hub.close(); await rm(root, { recursive: true, force: true, maxRetries: 5 }); });
  const upload = body => hub.saveUploadedFiles({ threadId: "a", ...body });
  return { root, upload, hub };
}

test("upload rejects malformed base64 without publishing partial content, keeps empty files and Chinese names", async t => {
  const { root, upload } = await fixture(t);
  await assert.rejects(upload({ files: [{ name: "正常", dataBase64: "YQ==" }, { name: "异常", dataBase64: "?~" }] }), { status: 400 });
  assert.equal((await readdir(join(root, "uploads")).catch(() => [])).length, 0);
  const { files } = await upload({ files: [{ name: "空白.txt", dataBase64: "" }, { name: "空白.txt", dataBase64: "" }] });
  assert.deepEqual(files.map(f => f.name), ["空白.txt", "空白-1.txt"]);
  assert.equal((await readFile(files[0].path)).length, 0);
});

test("single-shot upload with keepRefs returns reusable image uploadRef without double transmission", async t => {
  const { upload, hub } = await fixture(t);
  const pngBytes = Buffer.from("fake-png-bytes-for-ref-test");
  const res = await upload({
    keepRefs: true,
    files: [{ name: "shot.png", type: "image/png", dataBase64: pngBytes.toString("base64") }],
  });
  assert.equal(res.files.length, 1);
  assert.ok(res.files[0].uploadRef, "keepRefs=true should retain uploadRef on single-shot image upload");
  const [resolved] = await hub.resolveUploadedImages("a", [{ name: "shot.png", uploadRef: res.files[0].uploadRef }]);
  assert.equal(resolved.dataUrl, "data:image/png;base64," + pngBytes.toString("base64"));
});

test("out of order chunks are byte-exact and retries cannot change a received part or publish twice", async t => {
  const { root, upload, hub } = await fixture(t);
  const first = Buffer.alloc(2 * 1024 * 1024, 0xab);
  const last = Buffer.from("结束");
  const size = first.length + last.length;
  const { uploadId, chunkSize } = await upload({ operation: "begin", files: [
    { name: "图.png", type: "image/png", size }, { name: "空.txt", size: 0 },
  ]});
  assert.equal(chunkSize, first.length);
  const tail = { operation: "part", uploadId, index: 0, offset: chunkSize, dataBase64: last.toString("base64") };
  const finish = { operation: "commit", uploadId };
  await upload(tail);
  await assert.rejects(upload({ ...tail, threadId: "b" }), { status: 409 });
  await assert.rejects(upload(finish), { status: 409 });
  await assert.rejects(upload({ ...tail, dataBase64: Buffer.alloc(last.length).toString("base64") }), { status: 409 });
  assert.equal((await readdir(join(root, "uploads")).catch(() => [])).length, 0);
  await Promise.all([upload(tail), upload({ ...tail, offset: 0, dataBase64: first.toString("base64") })]);
  const [saved, repeated] = await Promise.all([upload(finish), upload(finish)]);
  assert.deepEqual(saved, repeated);
  const ref = { uploadRef: saved.files[0].uploadRef };
  assert.equal((await readdir(join(root, "uploads"))).length, 1);
  assert.equal((await readFile(saved.files[1].path)).length, 0);
  const bytes = Buffer.concat([first, last]);
  assert.deepEqual(await readFile(saved.files[0].path), bytes);
  assert.ok(ref.uploadRef);
  const [img] = await hub.resolveUploadedImages("a", [ref]);
  assert.equal(img.dataUrl, "data:image/png;base64," + bytes.toString("base64"));
  await assert.rejects(hub.resolveUploadedImages("b", [ref]), { status: 409 });
  await writeFile(saved.files[0].path, Buffer.alloc(size));
  await assert.rejects(hub.resolveUploadedImages("a", [ref]), { status: 409 });
});

test("incomplete and cancelled batches never create visible files and all limits apply before writes", async t => {
  const { root, upload } = await fixture(t);
  const MiB = 1024 * 1024;
  for (const sizes of [[40*MiB+1], [40*MiB,20*MiB+1]]) {
    await assert.rejects(upload({ operation: "begin", files: sizes.map(size => ({ name: "x", size })) }), { status: 413 });
  }
  const { uploadId } = await upload({ operation: "begin", files: [{ name: "文档", size: 10 }] });
  await assert.rejects(upload({ operation: "part", uploadId, index: 0, offset: 0, dataBase64: "YQ==" }), { status: 400 });
  await upload({ operation: "cancel", uploadId });
  await assert.rejects(upload({ operation: "commit", uploadId }), { status: 404 });
  assert.equal((await readdir(join(root, "uploads")).catch(() => [])).length, 0);
  assert.equal((await readdir(join(root, ".upload-staging"))).length, 0);
});

test("bare filename lookup refuses ambiguous matches, generic previews and incomplete searches", async t => {
  const { findWorkspaceFileByBasename: find } = await import("../src/file-preview.mjs");
  const { mkdir } = await import("node:fs/promises");
  const { root } = await fixture(t);
  const name = "示例项目交付计划_v2.pdf";
  for (const sub of ["A", "B"]) await mkdir(join(root, sub));
  await writeFile(join(root, "A", name), "a");
  assert.equal(await find(root, name), join(root, "A", name));
  await writeFile(join(root, "B", name), "b");
  assert.equal(await find(root, name), "");
  await writeFile(join(root, "A", "preview.png"), "x");
  assert.equal(await find(root, "preview.png"), "");
  assert.equal(await find(root, name, { maxEntries: 1 }), "");
});
