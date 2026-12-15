import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { createReads, createRefreshTimer, retainQuota, quotaFor, canQueueAfterSteer, sameDraft } from "../public/mobile-sync.js";

const src = (await readFile(new URL("../public/mobile.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
function loadFunctions(names, context) {
  const parts = names.map(name => {
    const match = src.match(new RegExp("^(?:async )?function " + name + "\\([^\\n]*\\{\\n[^]*?^\\}", "m"));
    assert.ok(match, "missing function " + name);
    return match[0];
  });
  vm.runInNewContext(parts.join("\n"), context);
  return context;
}

test("mobile history retries only malformed-preview reads and keeps fallback scoped to a single thread", async () => {
  const calls = [];
  let now = 12;
  const context = loadFunctions(["readMobileHistory"], {
    legacyPreviewFailures: new Map(),
    Date: { now: () => now },
    apiGet: async path => {
      calls.push(path);
      const id = new URLSearchParams(path.split("?")[1]).get("id");
      if (path.endsWith("&detail=full")) return { thread: { id: id === "changed" ? "other" : id } };
      if (id === "normal") return { thread: { id } };
      throw Object.assign(new Error(id === "server" ? "internal" : "URI malformed"), {
        status: id === "denied" ? 403 : 500,
      });
    },
  });
  const get = id => context.readMobileHistory(id, "/api/thread?id=" + id + "&compact=1");
  assert.equal((await get("old")).thread.id, "old");
  await get("old");
  await get("normal");
  assert.deepEqual(calls, ["/api/thread?id=old&compact=1", "/api/thread?id=old&compact=1&detail=full",
    "/api/thread?id=old&compact=1&detail=full", "/api/thread?id=normal&compact=1"]);
  now += 120001;
  await get("old");
  assert.equal(calls.length, 6);
  await assert.rejects(get("denied"), /URI malformed/);
  await assert.rejects(get("server"), /internal/);
  assert.equal(calls.length, 8);
  await assert.rejects(get("changed"), /会话/);
  assert.equal(context.legacyPreviewFailures.has("changed"), false);
  assert.match(src, /readMobileHistory\(id, "\/api\/thread\?" \+ query\)/);
});

test("model and quota reads are coalesced, superseded responses cannot overwrite fresh data", async () => {
  for (let i = 0; i < 20; i++) {
    const reads = createReads();
    const gate = Promise.withResolvers();
    let data = "";
    const older = reads.run("models", false, async valid => {
      await gate.promise;
      if (valid()) data = "old";
    });
    assert.equal(reads.run("models", false, assert.fail), older);
    const newer = reads.run("models", true, async valid => {
      if (valid()) data = "new";
    });
    assert.equal(reads.run("models", false, assert.fail), newer);
    if (i % 2 === 0) gate.resolve();
    await newer;
    gate.resolve();
    await older;
    assert.equal(data, "new");
  }
});

test("refresh cannot be postponed forever by an event storm", () => {
  let time = 0, counter = 0, next;
  const timer = createRefreshTimer({ now: () => time, set: (run, delay) => (next = { run, at: time + delay }), clear: () => { next = null; } });
  for (time = 0; time < 5000; time += 50) {
    timer.schedule(350, () => counter++);
    if (next?.at <= time) { const task = next; next = null; task.run(); }
  }
  assert.equal(counter, 12);
  timer.cancel();
  assert.equal(next, null);
});

test("a quota cannot migrate across accounts or persist after a workspace becomes unknown", () => {
  const first = { provider: "codex", profileId: "a", workspaceId: "wa", primary: { remainingPercent: 5 } };
  const second = { provider: "codex", profileId: "b", workspaceId: "wb", primary: { remainingPercent: 98 } };
  const all = [first, second];
  assert.equal(quotaFor(all, "codex", "b"), second);
  assert.equal(quotaFor(all, "codex", ""), null);
  assert.equal(quotaFor(all, "codex", "other"), null);
  for (const item of [{ profileId: "a", workspaceId: "wb" }, { profileId: "a" }, { profileId: "missing" }]) {
    assert.equal(retainQuota(all, { provider: "codex", ...item }).primary, undefined);
  }
  assert.equal(retainQuota(all, { provider: "codex", profileId: "b", workspaceId: "wb" }).stale, true);
});

test("only explicit non-delivery can fall back to queue", () => {
  for (const e of [{ status: 409, code: "turn_changed" }, { status: 409, code: "delivery_id_conflict" },
    { status: 409, code: "thread_busy", uncertain: true }, { status: 500, message: "steer timed out" },
    { status: 400, message: "invalid input" }, { status: 502 }, { status: 530 }]) {
    assert.equal(canQueueAfterSteer(e), false);
  }
  assert.equal(canQueueAfterSteer({ status: 409, code: "thread_busy" }), true);
  assert.equal(canQueueAfterSteer({ status: 501, message: "steer not supported" }), true);
});

function messages() {
  return loadFunctions(["countMatchingUserMessages", "addPendingUserMessage", "removePendingUserMessage",
    "matchesPendingUserItem", "reconcilePendingUserMessages", "pendingTurnIndex"], {
    pendingMsgSeq: 0, state: { pendingUserMessages: new Map() }, isThreadRunning: () => false,
    normalizeMsgText: s => s.trim(), extractUserMessageParts: item => ({ text: item.text || "", media: [] }),
  });
}
const turn = (id, text = "") => ({ id, items: text ? [{ type: "userMessage", text }] : [] });

test("20 history races preserve repeated user intentions and consume each persisted item once", () => {
  for (let round = 0; round < 20; round++) {
    const m = messages();
    const id = "codex:a:" + round;
    const start = Array.from({length: 30}, (_, i) => turn(String(i), "继续"));
    const a = m.addPendingUserMessage(id, "继续", start);
    const b = m.addPendingUserMessage(id, "继续", start);
    assert.notEqual(a.id, b.id);
    assert.equal(m.reconcilePendingUserMessages(id, start).length, 2);
    const one = [...start.slice(1), turn("next")];
    assert.equal(m.pendingTurnIndex(a, one), 29);
    one[29] = turn("next", "继续");
    assert.equal(m.reconcilePendingUserMessages(id, one).length, 1);
    assert.equal(m.reconcilePendingUserMessages(id, one).length, 1);
    const both = [...one.slice(1), turn("next2", "继续")];
    assert.equal(m.reconcilePendingUserMessages(id, both).length, 0);
  }
});

test("a repeated steer in a single turn cannot match a previous user item", () => {
  const m = messages();
  const id = "codex:a:turn";
  const start = [turn("1", "first")];
  start[0].items.push({ type: "userMessage", text: "again" });
  m.addPendingUserMessage(id, "again", start, { isSteer: true });
  assert.equal(m.reconcilePendingUserMessages(id, start).length, 1);
  start[0].items.push({ type: "userMessage", text: "again" });
  assert.equal(m.reconcilePendingUserMessages(id, start).length, 0);
});

test("chat drafts and upload snapshots belong to their thread even after a failed POST", () => {
  const input = { value: "left" };
  const item = { id: "file" };
  const ctx = loadFunctions(["switchDraft", "showDraft", "currentDraft", "restoreUnsentDraft", "updateDraftRecovery"], {
    $: id => id === "promptInput" ? input : {}, chatDrafts: new Map(), heldDrafts: new Map(),
    state: { activeThreadId: "A", chatAttachments: [item] }, renderAttachStrip() {}, updateComposerButtons() {}, resizeTextarea() {},
  });
  const draft = ctx.currentDraft();
  ctx.switchDraft("B");
  ctx.state.activeThreadId = "B";
  assert.equal(input.value, "");
  assert.equal(ctx.state.chatAttachments.length, 0);
  input.value = "right";
  ctx.restoreUnsentDraft("A", { text: "failed", attachments: [] });
  assert.equal(input.value, "right");
  ctx.switchDraft("A");
  ctx.state.activeThreadId = "A";
  assert.equal(sameDraft(draft, input.value, ctx.state.chatAttachments), true);
  assert.equal(ctx.heldDrafts.get("A")[0].text, "failed");
});

import { createHistory } from "../public/mobile-sync.js";
test("older pages stay ordered across 20 rolling windows, repeated cursors, failed reads and double clicks", async () => {
  for (let i=0; i<20; i++) {
    const history = createHistory();
    const turns = (...ids) => ids.map(id => ({id: String(id), text: "same"}));
    history.sync(turns(4,5), "first");
    await assert.rejects(history.load(async () => { throw Error("offline"); }));
    assert.equal(history.cursor,"first");
    let resolve;
    const pending=history.load(()=>new Promise(r=>{resolve=r;}));
    assert.equal(await history.load(()=>assert.fail("concurrent read")),false);
    history.sync(turns(5,6),"changed");
    resolve({thread:{turns:turns(2,3,4)},nextCursor:"older"});
    assert.equal(await pending,true);
    assert.deepEqual(history.prefix.map(t=>t.id),["2","3","4"]);
    history.sync(turns(6,7),"new");
    await history.load(async cursor=>({thread:{turns:turns(1,2,3)},nextCursor:cursor}));
    assert.deepEqual(history.prefix.map(t=>t.id),["1","2","3","4","5"]);
    assert.equal(history.cursor,"");
    assert.equal(history.pending,false);
  }
});

test("profile pushes keep an explicit quota refresh, but invalidate older automatic reads", async () => {
  const requests = createReads();
  const gate = Promise.withResolvers();
  const read = async current => { await gate.promise; return current(); };
  const before = requests.run("quota", false, read);
  const models = requests.run("models", true, read);
  requests.clear({ keepForced: "quota" });
  const manual = requests.run("quota", true, read);
  requests.clear({ keepForced: "quota" });
  assert.equal(requests.run("quota", false, assert.fail), manual);
  gate.resolve();
  assert.deepEqual(await Promise.all([before, models, manual]), [false, false, true]);
});
