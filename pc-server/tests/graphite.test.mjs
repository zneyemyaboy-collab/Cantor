import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ACCENTS, accentFor, ratio, validHex } from "../public/cantor-colors.js";
import { createRotation, shapeIds } from "../public/cantor-activity.js";
import { todayDecor, winterEdge } from "../public/cantor-season.js";
import { makeTitle, nameCreatedThread } from "../public/opening-title.js";
import { currentWork } from "../public/graphite-desktop.js";

test("all graphite swatches have distinct ids, visible type and legible selected marks", () => {
  assert.equal(ACCENTS.length, 24);
  assert.equal(new Set(ACCENTS.map((x) => x.id)).size, 24);
  for (const legacy of ["terracotta", "teal", "cobalt", "rose", "violet", "mono"])
    assert.ok(ACCENTS.some((x) => x.id === legacy));
  for (const dark of [false, true]) {
    const bg = dark ? "#18191b" : "#f8f9fa",
      raised = dark ? "#282a2d" : "#ffffff";
    const colors = new Set();
    for (const { id } of ACCENTS) {
      const { fill, text, link } = accentFor({ accent: id }, dark, bg, raised);
      assert.ok(validHex(fill));
      colors.add(fill);
      assert.ok(ratio(fill, text) >= 4.5, id + " checkmark");
      assert.ok(ratio(link, bg) >= 4.5 && ratio(link, raised) >= 4.5, id + " label");
    }
    assert.equal(colors.size, 24);
    for (const hex of ["#000000", "#ffffff", "#123abc", "#8a6020", "#eacd94", "#ff0000", "#ffff00"]) {
      const { fill, text, link } = accentFor({ accent: "custom", customAccent: hex }, dark, bg, raised);
      assert.equal(fill, hex);
      assert.ok(ratio(fill, text) >= 4.5 && ratio(link, bg) >= 4.5 && ratio(link, raised) >= 4.5);
    }
  }
  assert.equal(accentFor({ accent: "custom", customAccent: "url(xx)" }, true, "#171816", "#222320").id, "apricot");
});

test("an active writer retains its own shape through turn-id reconciliation and preference changes", () => {
  const pool = createRotation([0, 1]);
  const x = pool.select("a", ""),
    y = pool.select("b", "1");
  assert.notEqual(x, y);
  assert.equal(pool.select("a", "known"), x);
  pool.set([4]);
  assert.equal(pool.select("a", "known"), x);
  assert.equal(pool.select("a", ""), x);
  assert.equal(pool.select("b", "1"), y);
  assert.equal(pool.select("a", "next"), 4);
  pool.finish("b");
  assert.equal(pool.select("b", ""), 4);
  assert.deepEqual(shapeIds([1, 1, -1, 2, 99, 2.5, "3"]), [1, 2]);
  assert.deepEqual(shapeIds([]), [0, 1, 2, 3, 4, 5]);
});
test("complete random cycles do not repeat across their boundary", () => {
  for (const indices of [
    [0, 1],
    [2, 4, 5],
    [0, 1, 2, 3, 4, 5],
  ]) {
    const bag = createRotation(indices);
    let last;
    for (let n = 0; n < 100; n++) {
      const block = indices.map(() => bag.next());
      assert.notEqual(block[0], last);
      last = block.at(-1);
      assert.deepEqual([...block].sort(), indices);
    }
  }
});
test("seasonal rim is optional and computed from the local calendar", () => {
  for (const [year, month, day, expected] of [
    [2026, 2, 17, 4],
    [2027, 2, 6, 4],
    [2027, 2, 7, 3],
    [2026, 9, 25, 5],
    [2027, 9, 15, 5],
    [2026, 12, 25, 6],
    [2026, 3, 1, 0],
    [2026, 7, 2, 1],
    [2026, 10, 23, 2],
    [2026, 12, 26, 3],
  ])
    assert.equal(todayDecor(new Date(year, month - 1, day)), expected);
  assert.equal(winterEdge(7, 0), "");
  for (let i = 0; i < 7; i++) assert.match(winterEdge(i, 0), /aria-hidden/);
});
test("the desktop inspector consumes only explicit steps and file changes from the given turn", () => {
  const turn = {
    items: [
      { type: "plan", plan: [{ step: "检查数据", status: "completed" }] },
      { type: "fileChange", changes: [{ path: "design.md" }, { path: "design.md" }] },
      { type: "agentMessage", text: "untrusted-path.md" },
    ],
  };
  assert.deepEqual(currentWork(turn), { steps: [{ text: "检查数据", state: "completed" }], paths: ["design.md"] });
  assert.deepEqual(currentWork(null), { steps: [], paths: [] });
});
test("legacy title handoff never resubmits a turn or replaces a chosen title", async () => {
  const created = { thread: { id: "codex:default:fixture", titleState: "none" } };
  const calls = [];
  const post = async (path, b) => calls.push([path, b]);
  const prompt = "请帮我检查一下登录后页面白屏的问题";
  await nameCreatedThread(post, created, prompt);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], [
    "api/thread/name",
    { name: "登录白屏排查", threadId: created.thread.id, source: "agent", action: "set" },
  ]);
  for (const patch of [
    { titleState: "user" },
    { openingTitleHandled: true },
    { titleLocked: true },
    { customName: "保留" },
    { internal: true },
    { id: "" },
    { title: "【项目｜模块｜测试】异常" },
  ])
    await nameCreatedThread(post, { thread: { ...created.thread, ...patch } }, prompt);
  await nameCreatedThread(post, created, "继续");
  assert.equal(calls.length, 1);
  assert.equal(makeTitle("请查看我上传的附件。\n[文件] samples.txt (1024) -> /tmp/example"), "附件查看");
});
test("mobile workbench has no new team entry or team client dependency", async () => {
  for (const file of ["mobile.html", "mobile.js", "mobile-focus.js", "mobile-focus-actions.js"]) {
    const src = await readFile(new URL("../public/" + file, import.meta.url), "utf8");
    assert.doesNotMatch(src, /tm-new|teamPortal|mobile-team\.js|交给 AI 团队/);
  }
});
