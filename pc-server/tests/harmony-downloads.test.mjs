import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";

const modelUrl = new URL("../../harmony-app/entry/src/main/ets/model/Downloads.ets", import.meta.url);

async function fixture() {
  const src = await readFile(modelUrl, "utf8");
  const js = stripTypeScriptTypes(src.replace(/^import .+$/gm, "").replace(/^export /gm, ""));
  const deleted = [], closed = [], copies = [];
  const files = new Map(), positions = new Map(), opened = [];
  const fileIo = {
    OpenMode: { READ_ONLY: 1, WRITE_ONLY: 2, TRUNC: 4, APPEND: 8, CREATE: 16 },
    async open(path, flags) {
      opened.push(path);
      if (flags & 4) files.set(path, Buffer.alloc(0));
      positions.set(path, 0);
      return { fd: path };
    },
    async stat(path) { return { size: files.get(path)?.length ?? 3 }; },
    async read(path, buf, { length }) {
      const pos = positions.get(path);
      const bytes = (files.get(path) ?? Buffer.from("abc")).subarray(pos, pos + Math.min(3, length));
      new Uint8Array(buf).set(bytes);
      positions.set(path, pos + bytes.length);
      return bytes.length;
    },
    async write(path, buf) {
      if (path === "denied") throw Error("read only");
      const bytes = Buffer.from(buf).subarray(0, 2);
      files.set(path, Buffer.concat([files.get(path), bytes]));
      return bytes.length;
    },
    async close(file) { closed.push(file.fd); },
    async copyFile(src, dst) {
      copies.push([src, dst]);
      if (dst === "denied" || dst === "fallback") throw Error("test failure");
      if (dst !== "silent") files.set(dst, files.get(src) ?? Buffer.from("abc"));
    },
    async unlink(path) { deleted.push(path); files.delete(path); },
  };
  const model = vm.runInNewContext(js + "\n;new Downloads()", { fileIo });
  return { model, fileIo, deleted, closed, copies, files, opened };
}

test("Harmony associates interleaved download callbacks with their own file names and destinations", async () => {
  const { model, deleted, copies, closed } = await fixture();
  assert.ok(model.reserve("url1", "甲.pdf"));
  assert.ok(model.reserve("url2", "乙.pdf"));
  assert.equal(model.reserve("url1", "丙.pdf"), false);
  assert.equal(model.takeName("url2"), "乙.pdf");
  assert.equal(model.takeName("url1"), "甲.pdf");
  assert.equal(model.takeName("url1"), "");
  const a = model.stage("id-a", "/cache", "甲.pdf", "target1");
  const b = model.stage("id-b", "/cache", "乙.pdf", "target2");
  assert.notEqual(a, b);
  assert.equal(await model.finish("id-b", true), true);
  assert.equal(await model.finish("id-a", true), true);
  assert.deepEqual(copies, [[b, "target2"], [a, "target1"]]);
  assert.deepEqual(deleted, [b, a]);
  assert.equal(closed.length, 4);
  assert.equal(await model.finish("id-a", true), false);
  assert.equal(copies.length, 2);
});

test("failed or cancelled Harmony exports clean only their own staging files and never report success", async () => {
  const { model, copies, deleted, closed, fileIo } = await fixture();
  const a = model.stage("a", "/cache", "A.mp4", "denied");
  const b = model.stage("b", "/cache", "B.txt", "target");
  assert.equal(await model.finish("a", true), false);
  assert.equal(await model.finish("b", false), false);
  assert.equal(await model.finish("/not/staged", true), false);
  assert.deepEqual(deleted, [a, b]);
  assert.equal(copies.length, 1);
  assert.deepEqual(closed, ["denied", a, "denied", a]);
  const c = model.stage("c", "/cache", "C.txt", "gone");
  fileIo.open = async path => { if (path === "gone") throw Error("cancelled"); return {fd:path}; };
  assert.equal(await model.finish("c", true), false);
  assert.equal(closed.at(-1), c);
  assert.equal(deleted.at(-1), c);
});

test("incomplete or cancelled transfers never open a destination or leak their staging path", async () => {
  const { model, files, opened, deleted } = await fixture();
  const path = model.stage("a", "/cache", "课件.pptx", "", 6);
  assert.equal(await model.ready("a", 6), false);
  assert.equal(await model.append("a", 0, Buffer.from("abc")), true);
  assert.equal(await model.ready("a", 6), false);
  assert.equal(await model.append("a", 0, Buffer.from("abc")), false);
  assert.equal(await model.append("a", 4, Buffer.from("bc")), false);
  assert.equal(await model.append("a", 3, Buffer.from("defg")), false);
  assert.equal(await model.append("a", 3, Buffer.from("def")), true);
  assert.equal(files.get(path).toString(), "abcdef");
  assert.equal(await model.ready("a", 6), true);
  assert.equal(await model.ready("a", 5), false);
  assert.equal(await model.finish("a", false), false);
  assert.ok(opened.every(p => p === path));
  assert.deepEqual(deleted, [path]);
  assert.equal(files.has(path), false);
  assert.equal(model.setDestination("a", "user-file"), false);
});

test("save picker only opens for a ready file and retries short writes even for a zero-byte copy", async () => {
  for (const uri of ["normal", "silent", "fallback"]) {
    const { model, files, deleted } = await fixture();
    const bytes = Buffer.from("验证中文和二进制文件内容\u0000");
    const path = model.stage("doc", "/cache", "教案.docx", "", bytes.length);
    assert.equal(await model.append("doc", 0, bytes), true);
    assert.equal(await model.ready("doc", bytes.length), true);
    assert.equal(model.setDestination("doc", uri), true);
    assert.equal(model.setDestination("doc", "bad-uri"), false);
    assert.equal(await model.finish("doc", true), true);
    assert.deepEqual(files.get(uri), bytes);
    assert.deepEqual(deleted, [path]);
  }
});

test("legacy transfers check cache size both before the picker and after returning from it", async () => {
  const { model, opened, files } = await fixture();
  const p = model.stage("pdf", "/cache", "教案.pdf", "");
  files.set(p, Buffer.alloc(0));
  assert.equal(await model.ready("pdf", 0), false);
  files.set(p, Buffer.from("1234"));
  assert.equal(await model.ready("pdf", 5), false);
  assert.equal(await model.ready("pdf", 4), true);
  files.set(p, Buffer.from("12"));
  assert.ok(model.setDestination("pdf", "file"));
  assert.equal(await model.finish("pdf", true), false);
  assert.deepEqual(opened, [p]);
});

test("overlapping writes and late receipts cannot revive cancelled exports", async () => {
  const { model, fileIo, files } = await fixture();
  const p = model.stage("up", "/cache", "书.pdf", "", 262145);
  assert.equal(await model.append("up", 0, Buffer.alloc(262145)), false);
  const first = model.append("up", 0, Buffer.from("ab"));
  assert.equal(await model.append("up", 0, Buffer.from("ab")), false);
  assert.ok(await first);
  fileIo.write = async () => 0;
  assert.equal(await model.append("up", 2, Buffer.from("cd")), false);
  assert.equal(await model.finish("up", false), false);
  assert.equal(files.has(p), false);
  assert.equal(await model.append("up", 2, Buffer.from("c")), false);
});

test("a picker with no TRUNC support accepts a new empty file but never appends to an existing one", async () => {
  const { model, files, fileIo } = await fixture();
  const open = fileIo.open;
  fileIo.open = async (path, flags) => {
    if (path === "document" && (flags & fileIo.OpenMode.TRUNC)) throw Error("unsupported flags");
    return open(path, flags);
  };
  for (const previous of ["", "existing"]) {
    const id = "save-" + previous.length;
    const path = model.stage(id, "/cache", "lesson.pdf", "document");
    files.set(path, Buffer.from("PDF"));
    files.set("document", Buffer.from(previous));
    assert.equal(await model.finish(id, true), !previous);
    assert.equal(files.get("document").toString(), previous || "PDF");
  }
});
