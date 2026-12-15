import assert from "node:assert/strict";
import test from "node:test";
import { copyMobileText, createThreadTitles, groupConversations, validateTitle } from "../public/mobile-conversation.js";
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

test("reply requests win over execution, pins stay in their group and unfinished turns are distinct", () => {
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
    ["待回复", ["waiting", "follow"]], ["运行中", ["desk", "running"]], ["排队中", ["queued"]],
    ["未完成", ["failed", "cancelled"]], ["已完成", ["older", "recent"]],
  ]);
  assert.deepEqual(groups(true), [["已归档", ["archive"]]]);
  assert.deepEqual(threads, before);
  Object.assign(threads[1], { pendingCount: 0, live: false, updatedAt: 99 });
  assert.deepEqual(groups().at(-1), ["已完成", ["older", "waiting", "recent"]]);
});
