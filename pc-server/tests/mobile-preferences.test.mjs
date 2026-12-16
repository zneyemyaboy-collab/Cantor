import test from "node:test";
import assert from "node:assert/strict";
import { createModelSync, retainModelCatalogs } from "../public/mobile-preferences.js";

const tick = () => new Promise(resolve => setImmediate(resolve));
const clientId = "0".repeat(32);
const thread = { id: "a", model: "m", serviceTier: "priority", reasoningEffort: "medium" };
function fixture(options) {
  const sent = [], updates = [], saved = [], failures = [];
  const sync = createModelSync({
    clientId, wait: async () => {},
    write: (threadId, patch, stamp) => new Promise((resolve, reject) => {
      sent.push({ threadId, patch, stamp, reject, finish: prefs => resolve({
        ok: true, threadId, prefs: prefs || { model: patch.model || thread.model, reasoningEffort: patch.effort },
      }) });
    }),
    changed: id => updates.push(id), confirmed: (...args) => saved.push(args), failed: (...args) => failures.push(args),
    ...options,
  });
  return { sync, sent, updates, saved, failures };
}

test("slider immediately projects latest effort; one in flight plus only the last choice survives", async () => {
  const { sync, sent, saved } = fixture();
  const first = sync.select("a", { effort: "low" });
  assert.equal(sync.project(thread).reasoningEffort, "low");
  await tick();
  const middle = sync.select("a", { effort: "medium" });
  const final = sync.select("a", { effort: "persistent" });
  assert.equal(first, middle);
  assert.equal(first, final);
  assert.equal(sync.settled("a"), final);
  assert.equal(sync.project(thread).reasoningEffort, "persistent");
  assert.equal(sync.project(thread).serviceTier, "priority");
  assert.equal(thread.reasoningEffort, "medium");
  assert.equal(sent.length, 1);
  sent[0].finish();
  await tick();
  assert.ok(sync.pending("a"));
  assert.equal(sync.project(thread).reasoningEffort, "persistent");
  assert.equal(sent.length, 2);
  assert.equal(sent[1].patch.effort, "persistent");
  sent[1].finish();
  assert.equal(await final, true);
  assert.equal(saved.at(-1)[1].reasoningEffort, "persistent");
  assert.equal(sync.pending("a"), false);
  assert.equal(await sync.settled("a"), true);
});

test("a model plus a new compatible effort arrive together even when the old response is lost", async () => {
  const { sync, sent } = fixture();
  const result = sync.select("a", { model: "other", effort: "high" });
  await tick();
  sync.select("a", { effort: "low" });
  assert.equal(sync.project(thread).serviceTier, "");
  assert.equal(sync.project(thread).model, "other");
  sent[0].reject(new TypeError("offline"));
  await tick();
  assert.deepEqual(sent[1].patch, { model: "other", effort: "low" });
  assert.ok(sent[1].stamp.sequence > sent[0].stamp.sequence);
  sent[1].finish();
  assert.equal(await result, true);
});

test("matching SSE unblocks sends before the delayed HTTP response, a duplicate cannot roll back the last selection", async () => {
  const { sync, sent, saved } = fixture();
  const result = sync.select("a", { effort: "low" });
  await tick();
  const one = { reasoningEffort: "low", updatedAt: 1 };
  assert.equal(sync.observe("b", one, sent[0].stamp), false);
  assert.equal(sync.observe("a", one, { ...sent[0].stamp, client: "x" }), false);
  assert.equal(sync.observe("a", one, sent[0].stamp), true);
  assert.ok(await result);
  const second = sync.select("a", { effort: "max" });
  await tick();
  sent[1].finish({ reasoningEffort: "max", updatedAt: 2 });
  assert.ok(await second);
  sent[0].finish();
  await tick();
  assert.equal(sync.observe("a", one, sent[0].stamp), true);
  assert.equal(sync.observe("a", one), true);
  assert.equal(sync.observe("a", { ...one, updatedAt: 3 }), false);
  assert.deepEqual(saved.map(x => x[1].reasoningEffort), ["low", "max"]);
});

test("legacy hosts can confirm by exact model and effort; unrelated threads do not wait", async () => {
  const { sync, sent, saved } = fixture();
  const a = sync.select("a", { model: "lite", effort: "low" });
  const b = sync.select("b", { effort: "high" });
  await tick();
  assert.equal(sent.length, 2);
  assert.equal(sync.observe("a", { model: "m", reasoningEffort: "low" }), false);
  assert.equal(sync.observe("a", { model: "lite", reasoningEffort: "medium" }), false);
  assert.equal(sync.observe("b", { reasoningEffort: "high" }), true);
  assert.ok(await b);
  assert.equal(saved[0][0], "b");
  assert.equal(sync.pending("a"), true);
  assert.equal(sync.observe("a", { model: "lite", reasoningEffort: "low" }), true);
  assert.ok(await a);
});

test("only a transient error retries, once with the original stamp and never with a permission or paid mode", async () => {
  const { sync, sent, failures } = fixture();
  assert.throws(() => sync.select("a", { effort: "high", permissionMode: "turbo" }), TypeError);
  assert.throws(() => sync.select("a", { effort: "high", serviceTier: "priority" }), TypeError);
  const a = sync.select("a", { effort: "xhigh" });
  await tick();
  sent[0].reject(Object.assign(new Error("gateway"), { status: 502 }));
  await tick();
  assert.deepEqual(sent[0].stamp, sent[1].stamp);
  sent[1].reject(new TypeError("offline"));
  assert.equal(await a, false);
  assert.equal(failures.length, 1);
  assert.equal(failures[0][2], true);
  assert.equal(sync.project(thread), thread);
  const b = sync.select("a", { effort: "xhigh" });
  await tick();
  sent[2].reject(Object.assign(new Error("denied"), { status: 403 }));
  assert.equal(await b, false);
  assert.equal(sent.length, 3);
  assert.equal(failures.at(-1)[2], false);
});

test("unconfirmed writes never allow a pending draft to send on another model or thread", async () => {
  for (const reply of [
    { ok: true, threadId: "b", prefs: { reasoningEffort: "high" } },
    { ok: true, prefs: { reasoningEffort: "low" } },
    { ok: true, prefs: null },
  ]) {
    const { sync, failures } = fixture({ write: async () => reply });
    sync.select("a", { effort: "high" });
    assert.equal(await sync.settled("a"), false);
    assert.equal(failures[0][1].code, "unconfirmed");
    assert.equal(sync.pending("a"), false);
  }
});

test("balance refresh keeps same-account effort levels without borrowing another workspace or paid catalog", () => {
  const p = { id: "same", provider: "codex", account: "alice", quota: { workspaceId: "alpha", planLabel: "team" } };
  for (const next of [
    [{ ...p, quota: { ...p.quota, updatedAt: 2, remainingPercent: 80 } }],
    [{ ...p, account: "bob" }], [{ ...p, quota: { ...p.quota, workspaceId: "beta" } }],
    [{ ...p, quota: { ...p.quota, planLabel: "other" } }], [{ ...p, needsLogin: true }],
    [{ ...p, health: { disabled: true } }], [{ ...p, endpointHost: "example.test" }], [], null,
  ]) {
    const cache = new Map([["codex:same", ["effort"]], ["deepseek:same", ["other"]]]);
    const times = new Map([["codex:same", 12], ["deepseek:same", 34]]);
    retainModelCatalogs(cache, times, [p], next);
    const count = next?.[0]?.quota?.updatedAt ? 1 : 0;
    assert.equal(cache.size, count);
    assert.equal(times.size, count);
    assert.equal(cache.has("deepseek:same"), false);
    if (count) assert.equal(times.get("codex:same"), 12);
  }
});
