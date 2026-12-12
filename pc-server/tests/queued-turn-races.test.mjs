import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createQueuedTurnQueue } from "../src/queued-turns.mjs";

for (const action of ["cancel", "edit", "steer", "priority", "close"]) {
  test("queued delivery rechecks the head after async eligibility: " + action, async () => {
    const gate = Promise.withResolvers();
    const entered = Promise.withResolvers();
    const sent = [];
    const q = createQueuedTurnQueue({ autoStart: false, canDeliver: () => {
      entered.resolve();
      return gate.promise;
    }, deliver: async (e) => sent.push(e.text) });
    const { id } = q.enqueue("a", { text: "old" });
    const drained = q.drainOnce();
    await entered.promise;
    if (action === "cancel") assert.equal(q.cancel("a", id), true);
    if (action === "edit") assert.equal(q.update("a", id, { text: "new" }).text, "new");
    if (action === "steer") assert.ok(q.beginSteer("a", id));
    if (action === "priority") q.enqueuePriority("a", { text: "first" });
    if (action === "close") q.close();
    gate.resolve(true);
    await drained;
    assert.deepEqual(sent, []);
    if (action === "edit" || action === "priority") {
      await q.drainOnce();
      assert.deepEqual(sent, [action === "edit" ? "new" : "first"]);
    }
    q.close();
  });
}

test("a claimed entry cannot be edited, cancelled, or sent a second time", async () => {
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  const q = createQueuedTurnQueue({ autoStart: false, deliver: () => {
    started.resolve();
    return gate.promise;
  } });
  const { id } = q.enqueue("a", { text: "only" });
  const drained = q.drainOnce();
  await started.promise;
  assert.equal(q.cancel("a", id), false);
  assert.equal(q.update("a", id, { text: "late" }), null);
  assert.equal(q.beginSteer("a", id), null);
  gate.resolve();
  await drained;
  assert.equal(q.has("a"), false);
  q.close();
});

test("a failed eligibility check does not strand other threads or dispatch blindly", async () => {
  const sent = [];
  const q = createQueuedTurnQueue({ autoStart: false,
    canDeliver(e) { if (e.threadId === "a") throw new Error("temporary"); return true; },
    deliver: async (e) => sent.push(e.text) });
  q.enqueue("a", { text: "hold" });
  q.enqueue("b", { text: "next" });
  await q.drainOnce();
  assert.deepEqual(sent, ["next"]);
  assert.equal(q.has("a"), true);
  q.close();
});

test("interrupted handoff persists before dispatch and never replays silently on restart", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "queue-handoff-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const filePath = join(root, "queue.json");
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  const q = createQueuedTurnQueue({ filePath, autoStart: false, deliver: () => {
    started.resolve();
    return gate.promise;
  } });
  const { id } = q.enqueue("a", { text: "uncertain" });
  await q.flush();
  const drained = q.drainOnce();
  await started.promise;
  let sends = 0;
  const after = createQueuedTurnQueue({ filePath, autoStart: false, deliver: () => sends++ });
  await after.load();
  await after.drainOnce();
  gate.resolve();
  await drained;
  await q.flush();
  assert.equal(sends, 0);
  assert.match(after.get("a", id).lastRetryError, /核对/);
  assert.equal(after.cancel("a", id), true);
  await after.flush();
  q.close();
  after.close();
});

test("queue storage failure surfaces before dispatch", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "queue-io-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "not-a-dir");
  await writeFile(file, "fixture");
  let sends = 0;
  const q = createQueuedTurnQueue({ filePath: join(file, "queue.json"), autoStart: false, deliver: () => sends++ });
  q.enqueue("a", { text: "unsaved" });
  await assert.rejects(q.flush(), { code: "queue_persist_failed" });
  await q.drainOnce();
  assert.equal(sends, 0);
  q.close();
});

test("an ambiguous queue timeout pauses the entry and blocks silent replay until an explicit edit", async () => {
  let count = 0;
  const q = createQueuedTurnQueue({ autoStart: false, deliver: () => {
    if (++count === 1) throw Object.assign(new Error("RPC timeout"), { code: "ETIMEDOUT" });
  }});
  const { id } = q.enqueue("a", { text: "hold" });
  q.enqueue("a", { text: "after" });
  await q.drainOnce();
  await q.drainOnce();
  assert.equal(count, 1);
  assert.equal(q.get("a", id)?.needsReview, true);
  assert.equal(q.beginSteer("a", id), null);
  assert.ok(q.update("a", id, { text: "verified" }));
  await q.drainOnce();
  assert.equal(count, 2);
  assert.equal(q.list("a")[0].text, "after");
  q.close();
});

test("a lost queued steer reply cannot silently trigger a second send", async () => {
  const validation = new Error("timeout after submission");
  let count = 0;
  const q = createQueuedTurnQueue({ autoStart: false, deliver: () => count++ });
  const { id } = q.enqueue("a", { text: "hold" });
  q.beginSteer("a", id);
  q.abortSteer(id, validation);
  await q.drainOnce();
  assert.equal(count, 0);
  assert.equal(q.get("a", id).needsReview, true);
  assert.equal(q.cancel("a", id), true);
  q.close();
});

test("explicit busy rejects a queued steer without losing normal queue eligibility", async () => {
  let count = 0;
  const q = createQueuedTurnQueue({ autoStart: false, deliver: () => count++ });
  const { id } = q.enqueue("a", { text: "when idle" });
  q.beginSteer("a", id);
  q.abortSteer(id, { status: 409, code: "thread_busy" });
  await q.drainOnce();
  assert.equal(count, 1);
  q.close();
});
