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
  const fileIo = {
    OpenMode: { READ_ONLY: 1, WRITE_ONLY: 2, TRUNC: 4 },
    async open(path) { return { fd: path }; },
    async close(file) { closed.push(file.fd); },
    async copyFile(src, dst) { copies.push([src, dst]); if (dst === "denied") throw Error("test failure"); },
    async unlink(path) { deleted.push(path); },
  };
  const model = vm.runInNewContext(js + "\n;new Downloads()", { fileIo });
  return { model, fileIo, deleted, closed, copies };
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
  assert.equal(closed.length, 2);
  const c = model.stage("c", "/cache", "C.txt", "gone");
  fileIo.open = async path => { if (path === "gone") throw Error("cancelled"); return {fd:path}; };
  assert.equal(await model.finish("c", true), false);
  assert.equal(closed.at(-1), c);
  assert.equal(deleted.at(-1), c);
});
