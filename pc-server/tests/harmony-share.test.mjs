import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";

const url = new URL("../../harmony-app/entry/src/main/ets/model/SharedFiles.ets", import.meta.url);
async function fixture() {
  const code = stripTypeScriptTypes((await readFile(url, "utf8"))
    .replace(/^import .+$/gm, "").replace(/^export /gm, ""));
  const closed = [], deleted = [];
  const fileIo = {
    OpenMode: { READ_ONLY: 1, WRITE_ONLY: 2, CREATE: 4, TRUNC: 8 },
    async open(path) { return { fd: path }; },
    async stat() { return { size: 8 }; },
    async close(file) { closed.push(file.fd); },
    async copyFile() {},
    async unlink(path) { deleted.push(path); },
  };
  const { copySharedFile, mergeShares } = vm.runInNewContext(code+";({copySharedFile,mergeShares})", {fileIo});
  return { fileIo, copySharedFile, mergeShares, deleted, closed };
}

test("Harmony shares never accept a short copy or leave a partial staging file", async () => {
  const { copySharedFile, fileIo, deleted, closed } = await fixture();
  assert.equal(await copySharedFile("uri", "ok", 12), 8);
  assert.equal(await copySharedFile("uri", "over", 7), 0);
  fileIo.stat = async fd => ({size: fd === "uri" ? 8 : 7});
  assert.equal(await copySharedFile("uri", "short", 8), 0);
  fileIo.copyFile = async () => { throw Error("no space"); };
  assert.equal(await copySharedFile("uri", "full", 8), 0);
  assert.deepEqual(deleted, ["short", "full"]);
  assert.equal(closed.length, 7);
});

test("back-to-back system shares keep both texts and ordered files up to the draft limit", async () => {
  const { mergeShares } = await fixture();
  const a = { title: "A", text: "甲", files: [{token:"1",size:40*1024*1024}], skipped: 0 };
  const b = { title: "B", text: "乙", files: [{token:"2",size:30*1024*1024}, {token:"3",size:20}], skipped: 1 };
  const merged = mergeShares(a,b);
  assert.match(merged.text,/A\n甲\n\nB\n乙/);
  assert.deepEqual(Array.from(merged.files,f=>f.token),["1","2","3"]);
  assert.equal(merged.skipped,1);
  assert.equal(a.files.length,1);
  assert.equal(b.files.length,2);
});

import { fitsShare, unpackShare } from "../public/mobile-share.js";

test("short Harmony reads resume at actual offset, failed chunks cannot become truncated attachments", async () => {
  const src = Buffer.from("一二三四五一二三");
  const calls = [], released = [];
  const bridge = {
    readSharedFileChunk(token, offset, len) {
      if (token === "short" && offset > 0) return "";
      calls.push([offset,len]);
      return src.subarray(offset, offset + Math.min(5, len)).toString("base64");
    },
    releaseSharedFiles(tokens) { released.push(...JSON.parse(tokens)); },
  };
  const item = token => ({ token, name: token + ".txt", size: src.length, mime: "text/plain" });
  const data = await unpackShare(bridge, {files: [item("ok"),item("short")],text:"文字",skipped:1}, [], async () => {});
  assert.equal(data.files.length, 1);
  assert.equal(data.skipped, 2);
  assert.equal(data.text, "文字");
  assert.equal(await data.files[0].text(), src.toString("utf8"));
  assert.deepEqual(calls.map(c=>c[0]),[0,5,10,15,20,0]);
  assert.deepEqual(released, ["ok","short"]);
});

test("share transfer checks the combined draft before acknowledging any message", () => {
  const mb = n => ({size: n*1024*1024});
  assert.ok(fitsShare([mb(39)], [mb(21)]));
  assert.ok(fitsShare([mb(39)], [mb(22)]));
  assert.ok(!fitsShare([mb(1)], Array(10).fill(mb(1))));
  assert.ok(fitsShare([], [mb(41)]));
  assert.ok(fitsShare([], [mb(4097)]));
  for (const size of [NaN, -1, .5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.ok(!fitsShare([], [{size}]));
  }
  assert.ok(!fitsShare([{size: Number.MAX_SAFE_INTEGER}], [{size: 1}]));
});
