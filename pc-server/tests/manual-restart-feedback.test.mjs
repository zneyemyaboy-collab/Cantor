import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
function section(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, start);
  return source.slice(from, to);
}

const restarting = { phase: "restarting", restartPending: true };
const accepted = { ok: true, bootId: "old", restarting: true, status: restarting };
const blocked = { phase: "error", phaseMessage: "服务仍在处理任务", restartPending: false };

function controller(post = async () => accepted) {
  const events = new Map();
  const messages = [];
  const storage = new Map();
  const state = { images: [] };
  const elements = { updateModal: { open: true }, restartServiceBtn: {}, updateActionStatus: {}, promptInput: {} };
  const sandbox = {
    state, $: id => elements[id],
    document: { querySelector: () => ({ getAttribute: () => "current-ui" }) },
    location: { reload: () => messages.push("reload") },
    sessionStorage: {
      getItem: key => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
    apiPost: post, formatActionError: err => err.message,
    showToastBanner: text => messages.push(text),
    clearSseReconnectTimer() {}, clearLanFallbackTimer() {}, syncConnectionDots() {},
    resyncStateAfterSseReconnect() {}, syncRemoteButtonIndicator() {},
    renderUpdateIndicators() {}, renderUpdateReleaseNotesBody() {},
    currentUiLocale: () => "zh-CN", resolveReleaseNotesBucket: () => null,
    updateSettingsTabBadge() {}, syncUpdateModalTabs() {}, updateStateLabel() {},
    es: { addEventListener: (key, fn) => events.set(key, fn) },
  };
  const restart = vm.runInNewContext([
    section("function bindEventSourceListeners(es)", 'es.addEventListener("automation_status"'), "}",
    section("const UPDATE_RESTART_FLAG_KEY", "function formatUpdateTimestamp"),
    section("function renderUpdateModal()", "async function refreshUpdateStatus()"),
    section("async function triggerRestartService()", "function setDesktopUpdateMenuOpen"),
    "bindEventSourceListeners(es); triggerRestartService",
  ].join("\n"), sandbox);
  const emit = (type, data) => events.get(type)({ data: JSON.stringify(data) });
  const ready = (bootId, update = {}, instanceId = "pc") => emit("ready", { bootId, update, instanceId });
  return { restart, ready, messages, storage, elements, update: snap => emit("update_status", snap) };
}

test("manual restart requires a changed boot on the same server, even if UI or SHA changes", async () => {
  const c = controller();
  c.ready("old", { localSha: "a" });
  await c.restart();
  c.ready("old", { localSha: "b", uiVersion: "new-ui" });
  assert.deepEqual(c.messages, ["正在重启后台服务"]);
  c.ready("new");
  c.ready("new");
  assert.deepEqual(c.messages, ["正在重启后台服务", "后台服务已重启完成"]);
  assert.equal(c.storage.size, 0);
});

test("late idle rejection clears the marker before reconnect and allows retry", async () => {
  const c = controller();
  c.ready("old");
  await c.restart();
  c.update(blocked);
  assert.equal(c.elements.updateActionStatus.textContent, blocked.phaseMessage);
  assert.equal(c.elements.restartServiceBtn.disabled, false);
  assert.equal(c.storage.size, 0);
  c.ready("unrelated");
  assert.ok(!c.messages.includes("后台服务已重启完成"));
  await c.restart();
  assert.equal(c.elements.restartServiceBtn.disabled, true);
});

test("an immediate 409 leaves the restart control usable", async () => {
  let calls = 0;
  const c = controller(async () => {
    if (++calls === 1) throw Object.assign(new Error("任务运行中"), { status: 409 });
    return accepted;
  });
  c.ready("old");
  await c.restart();
  assert.equal(c.elements.restartServiceBtn.disabled, false);
  assert.equal(c.storage.size, 0);
  await c.restart();
  assert.equal(calls, 2);
  c.ready("new");
  assert.equal(c.messages.at(-1), "后台服务已重启完成");
});

test("a late POST cannot resurrect a restart rejected by SSE or overwrite a retry", async () => {
  const replies = [];
  const c = controller(() => new Promise(resolve => replies.push(resolve)));
  c.ready("old");
  const pending = c.restart();
  const duplicate = c.restart();
  assert.equal(replies.length, 1);
  assert.equal(c.elements.restartServiceBtn.disabled, true);
  c.update(blocked);
  assert.equal(c.elements.restartServiceBtn.disabled, false);
  const retry = c.restart();
  replies[0](accepted);
  await Promise.all([pending, duplicate]);
  assert.ok(!c.messages.includes("正在重启后台服务"));
  replies[1](accepted);
  await retry;
  c.ready("new");
  assert.equal(c.messages.at(-1), "后台服务已重启完成");
});

test("the POST boot supersedes stale ready data, and switching servers is not a restart", async () => {
  const c = controller();
  c.ready("stale");
  await c.restart();
  c.ready("old");
  c.ready("different", {}, "other-pc");
  assert.deepEqual(c.messages, ["正在重启后台服务"]);
  assert.equal(c.storage.size, 0);
});

test("reconnect before HTTP acceptance cannot turn a stale-boot 409 into success", async () => {
  for (const reject of [true, false]) {
    let resolveReply, rejectReply, requestedBootId;
    const c = controller((_, body) => new Promise((resolve, reject) => {
      requestedBootId = body.bootId;
      resolveReply = resolve;
      rejectReply = reject;
    }));
    c.ready("old");
    const pending = c.restart();
    assert.equal(requestedBootId, "old");
    c.ready("new");
    assert.equal(c.messages.length, 0);
    if (reject) rejectReply(Object.assign(new Error("服务已变更"), { status: 409 }));
    else resolveReply(accepted);
    await pending;
    assert.deepEqual(c.messages, [reject ? "重启服务失败" : "后台服务已重启完成"]);
    assert.equal(c.elements.restartServiceBtn.disabled, false);
    assert.equal(c.storage.size, 0);
  }
});

test("manual markers left by older versions have no proof of a restart", () => {
  const c = controller();
  c.storage.set("agentControl.restartingForUpdate", JSON.stringify({ manualRestart: true, prevSha: "a" }));
  c.ready("new", { localSha: "b", uiVersion: "other-ui" });
  assert.deepEqual(c.messages, []);
  assert.equal(c.storage.size, 0);
});

test("normal updates still reload changed assets while preserving unsent drafts", () => {
  for (const draft of ["", "继续"]) {
    const c = controller();
    c.elements.promptInput.value = draft;
    c.storage.set("agentControl.restartingForUpdate", JSON.stringify({ prevSha: "a" }));
    c.ready("new", { localSha: "b", uiVersion: "new-ui" });
    assert.deepEqual(c.messages, [draft ? "RemoDeck 已更新完成" : "reload"]);
    assert.equal(c.storage.size, 0);
  }
});
