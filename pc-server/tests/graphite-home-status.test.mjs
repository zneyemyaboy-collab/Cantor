import test from "node:test";
import assert from "node:assert/strict";
import { homeNote, homeSignal } from "../public/graphite-home.js";
import { icon, matchesThread } from "../public/mobile-dusk.js";

test("only explicit home note tags are compacted, with no persistent mutation", () => {
  for (const raw of ["待修复", "【待修复】", " [待修复] ", "待修复："]) {
    assert.deepEqual(homeNote(raw), { repair: true, text: "" });
  }
  const thread = Object.freeze({ followUpNote: "待修复：附件预览" });
  assert.deepEqual(homeNote(thread.followUpNote), { repair: true, text: "附件预览" });
  assert.deepEqual(homeNote("待跟进"), { repair: false, text: "" });
  assert.deepEqual(homeNote("待跟进 · 文件校对"), { repair: false, text: "文件校对" });
  for (const raw of ["待修复的附件", "标记为待跟进", "待跟进情况有变化", "等待确认", "【文件】附件"]) {
    assert.deepEqual(homeNote(raw), { repair: false, text: raw });
  }
  assert.ok(matchesThread(thread, "待修复 附件"));
  assert.equal(thread.followUpNote, "待修复：附件预览");
});

test("home indicators distinguish approvals, replies, failed and interrupted turns", () => {
  const signals = [
    homeSignal({}, "waiting", 1, "userInput"), homeSignal({}, "waiting", 1),
    homeSignal({}, "running"), homeSignal({ desktopLive: true }, "running"),
    homeSignal({}, "queued"), homeSignal({ lastTurnStatus: "interrupted" }, "paused"),
    homeSignal({ turns: [{ status: "failed" }] }, "paused"),
  ];
  assert.deepEqual(signals.map(s => s.label), ["等待回答", "待确认", "运行中", "桌面运行", "排队中", "已中断", "执行失败"]);
  const shapes = new Set(signals.map(s => icon(s.icon)));
  assert.equal(signals.length - 1, shapes.size);
  assert.equal(signals[2].icon, signals[3].icon);
  for (const shape of shapes) assert.match(shape, /<(?:path|circle) /);
  assert.equal(icon("running", 14), icon("executing", 14));
  assert.match(icon("executing"), /clip-path="url\(#cc-satin-window\)".*<g class="cc-spin"/);
  assert.doesNotMatch(icon("executing"), /cc-grain|cantor-orbit|\bid=|>\s+</);
  assert.equal(homeSignal({}, "waiting", 3).count, 3);
  assert.equal(homeSignal({ lastTurnStatus: "failed" }, "follow").icon, "repair");
  assert.equal(homeSignal({ lastTurnStatus: "failed" }, "running").icon, "executing");
  for (const key of ["done", "archive", "follow"]) assert.equal(homeSignal({}, key), null);
});
