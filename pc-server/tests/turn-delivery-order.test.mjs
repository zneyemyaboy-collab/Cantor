import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProviderHub } from "../src/provider-hub.mjs";
import { createInflightTurnStore } from "../src/inflight-turns.mjs";
import { CodexThreadWriterRegistry } from "../src/providers/codex-thread-writer.mjs";

const tid = "codex:default:fixture";
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "turn-order-"));
  const store = createInflightTurnStore();
  const events = [];
  let emit, ask;
  const provider = {
    id: "codex",
    setCallbacks(callbacks) { emit = callbacks.onEvent; ask = callbacks.onServerRequest; },
    async listProfiles() { return []; },
    async close() {},
    async sendTurn() { return { turn: { id: "one" } }; },
    async getActivity() { return { live: false }; },
  };
  const hub = new ProviderHub({
    providers: [provider], dataDir: root, enableSearchIndex: false, enableQueueDrain: false,
    inflightStore: store, env: { HOME: root, USERPROFILE: root, AGENT_CONTROL_DISABLE_SEARCH_INDEX: "1" },
  });
  t.after(async () => {
    await hub.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  });
  await hub.init();
  hub.subscribe((name, data) => { if (name === "provider_event") events.push(data); });
  function notify(id, kind, threadId = tid) {
    emit({ type: "codex_notification", method: "turn/" + kind, provider: "codex", profileId: "default",
      threadId, params: { turn: { id, status: kind === "started" ? "inProgress" : "completed" } } });
  }
  return { hub, store, events, notify, provider, emit, ask };
}

test("a fast terminal event before an RPC reply never re-arms startup recovery", async (t) => {
  const { hub, store, provider, notify } = await fixture(t);
  provider.sendTurn = async () => {
    notify("one", "started");
    notify("one", "completed");
    return { turn: { id: "one", status: "inProgress" } };
  };
  await hub.sendTurn({ threadId: tid, text: "fast" });
  assert.equal(store.get(tid), null);
});

test("an old completion and duplicate start cannot clear or revive a newer turn", async (t) => {
  const { hub, store, provider, notify, events } = await fixture(t);
  notify("one", "started");
  notify("one", "completed");
  notify("two", "started");
  provider.sendTurn = async () => ({ turn: { id: "two" } });
  await hub.sendTurn({ threadId: tid, text: "next" });
  const count = events.length;
  notify("one", "started");
  notify("one", "completed");
  notify("stale", "completed");
  assert.ok(store.get(tid));
  assert.equal(events.length, count);
  notify("two", "completed");
  assert.equal(store.get(tid), null);
});

test("late ACP completion and a slow interrupt response leave the next operation alone", async (t) => {
  const { hub, store, provider, emit } = await fixture(t);
  const event = (type, turnId) => emit({ type, turnId, threadId: tid, turn: { id: turnId } });
  event("turn_started", "one");
  provider.interrupt = async () => {
    event("turn_completed", "one");
    event("turn_started", "two");
    provider.sendTurn = async () => ({ turn: { id: "two" } });
    await hub.sendTurn({ threadId: tid, text: "new" });
    return { ok: true, turnId: "one" };
  };
  await hub.interrupt({ threadId: tid, turnId: "one" });
  assert.ok(store.get(tid));
  event("turn_completed", "one");
  assert.ok(store.get(tid));
  event("turn_completed", "two");
  assert.equal(store.get(tid), null);
});

test("turn IDs belong to their thread, even when different engines reuse the same ID", async (t) => {
  const { store, hub, notify } = await fixture(t);
  notify("one", "completed", "codex:other:fixture");
  notify("one", "started");
  await hub.sendTurn({ threadId: tid, text: "another profile" });
  assert.ok(store.get(tid));
  notify("one", "completed");
  assert.equal(store.get(tid), null);
  const registry = new CodexThreadWriterRegistry();
  registry.clearActive("a", "123");
  registry.markActive("b", { turnId: "123" });
  assert.equal(registry.getActive("b")?.turnId, "123");
});

test("a delayed activity read cannot hide a newer live turn or revive a completed one", async (t) => {
  const { hub, provider, notify } = await fixture(t);
  provider.getActivity = async () => {
    notify("active", "started");
    return { live: false, cursor: "before" };
  };
  const started = await hub.getActivity(tid);
  assert.equal(started.live, true);
  assert.equal(started.changed, true);
  provider.getActivity = async () => {
    notify("active", "completed");
    return { live: true, cursor: "during" };
  };
  assert.equal((await hub.getActivity(tid)).live, false);
});

test("an ambiguous native queue failure never falls back to a second execution", async (t) => {
  const { hub, provider } = await fixture(t);
  provider.queueNative = async () => { throw new Error("native timed out"); };
  await assert.rejects(hub.queueTurn({ threadId: tid, text: "demo", preferNative: true }), /timed out/);
  assert.equal(hub.allQueuedTurns().length, 0);
  provider.queueNative = async () => ({ supported: false });
  assert.ok((await hub.queueTurn({ threadId: tid, text: "demo", preferNative: true })).entry.id);
});

test("exec writer state and interrupt are isolated even with identical upstream thread IDs", async () => {
  const { EventEmitter } = await import("node:events");
  const { CodexExecRunner } = await import("../src/providers/codex-exec-runner.mjs");
  const children = [];
  const runner = new CodexExecRunner({
    env: { CODEX_BIN: process.execPath },
    spawnImpl() {
      const child = new EventEmitter();
      children.push(child);
      return child;
    },
  });
  try {
    const a = await runner.runTurn({ profileId: "a", rawId: "same", text: "first" });
    const b = await runner.runTurn({ profileId: "b", rawId: "same", text: "second" });
    assert.equal(runner.getActiveTurnId("same", "a"), a.turn.id);
    assert.equal(runner.getActiveTurnId("same", "b"), b.turn.id);
    assert.equal(await runner.interrupt("same", "c"), null);
    assert.equal((await runner.interrupt("same", "a")).turnId, a.turn.id);
    children[0].emit("close", 0);
    assert.equal(runner.isActive("same", "a"), false);
    assert.equal(runner.isActive("same", "b"), true);
  } finally {
    for (const child of children) child.emit("close", 0);
    await runner.close();
  }
});

test("concurrent cold starts share a single Codex child per profile", async (t) => {
  const { CodexProvider } = await import("../src/providers/codex-provider.mjs");
  const { readFile, writeFile, mkdir } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  const root = await mkdtemp(join(tmpdir(), "single-codex-"));
  const home = join(root, ".codex");
  await mkdir(home);
  const trace = join(home, ".mock-start-trace");
  await writeFile(trace, "");
  const env = {
    HOME: root, USERPROFILE: root, PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
    CODEX_BIN: fileURLToPath(new URL("./helpers/mock-codex-cli.mjs", import.meta.url)),
    AGENT_CONTROL_CODEX_HOMES: JSON.stringify([{ id: "default", home }]),
  };
  const provider = new CodexProvider({ env, dataDir: root });
  t.after(async () => {
    await provider.close();
    await rm(root, { force: true, recursive: true, maxRetries: 10 });
  });
  await provider.listProfiles();
  await Promise.all(Array.from({ length: 6 }, () => provider.startThread({ cwd: root })));
  assert.equal((await readFile(trace, "utf8")).trim().split(/\s+/).filter(Boolean).length, 1);
});

test("ambiguous legacy approval keys must not choose an arbitrary profile", async (t) => {
  const { hub, provider, ask } = await fixture(t);
  let decisions = 0;
  provider.respondServerRequest = async () => { decisions++; return { ok: true }; };
  for (const id of ["default", "second"]) {
    ask({ provider: "codex", profileId: id, rawThreadId: "fixture", id: "17", kind: "command" });
  }
  await assert.rejects(hub.respondToRequest("17", { decision: "accept" }), { status: 409 });
  await assert.rejects(hub.respondToRequest("codex:second:17", { threadId: tid, decision: "accept" }), { status: 409 });
  assert.equal(decisions, 0);
  assert.equal(hub.allPendingRequests().length, 2);
});

test("stopping a pending command declines only this thread and resolves its original request version", async (t) => {
  const { hub, provider, ask, notify } = await fixture(t);
  const resolved = [];
  const decisions = [];
  hub.subscribe((name, event) => { if (name === "server_request_resolved") resolved.push(event); });
  provider.respondServerRequest = async (_profile, _req, input) => { decisions.push(input); };
  provider.interrupt = async () => ({ ok: true, turnId: "one" });
  notify("one", "started");
  const req = { provider: "codex", profileId: "default", threadId: tid, id: "17", kind: "command" };
  ask(req);
  ask({ ...req, threadId: "codex:default:other", id: "18" });
  const first = hub.pendingRequestsForThread(tid)[0];
  await hub.interrupt({ threadId: tid, turnId: "one" });
  assert.deepEqual(decisions, [{ decision: "decline" }]);
  assert.deepEqual(resolved, [{ threadId: tid, requestId: first.id, requestVersion: first.requestVersion }]);
  assert.equal(hub.pendingRequestsForThread(tid).length, 0);
  assert.equal(hub.pendingRequestsForThread("codex:default:other").length, 1);
});

test("two taps accept only once and a late reply cannot resolve a reused approval ID", async (t) => {
  const { hub, provider, ask } = await fixture(t);
  const work = Promise.withResolvers();
  let calls = 0;
  provider.respondServerRequest = async () => { calls++; return calls === 1 ? work.promise : { ok: true }; };
  const req = { provider: "codex", profileId: "default", threadId: tid, id: "42", kind: "command" };
  ask(req);
  const first = hub.allPendingRequests()[0];
  const input = { requestVersion: first.requestVersion, threadId: tid, decision: "accept" };
  const result = hub.respondToRequest(first.id, input);
  try {
    await assert.rejects(hub.respondToRequest(first.id, input), { status: 409 });
    ask({ ...req, command: "second" });
  } finally { work.resolve({ ok: true }); }
  await result;
  const next = hub.allPendingRequests()[0];
  assert.ok(next?.requestVersion && next.requestVersion !== first.requestVersion);
  await assert.rejects(hub.respondToRequest(next.id, input), { status: 409 });
  assert.equal(calls, 1);
  await hub.respondToRequest(next.id, { ...input, requestVersion: next.requestVersion });
  assert.equal(calls, 2);
  assert.equal(hub.allPendingRequests().length, 0);
});

test("two simultaneous admissions cannot enter the same provider before the first RPC resolves", async t => {
  const { hub, provider } = await fixture(t);
  const hold = Promise.withResolvers();
  const entered = Promise.withResolvers();
  let calls = 0;
  provider.sendTurn = async () => {
    if (++calls === 1) { entered.resolve(); await hold.promise; }
    return { turn: { id: "one" } };
  };
  const one = hub.sendTurn({ threadId: tid, text: "one" });
  await entered.promise;
  try {
    await assert.rejects(hub.sendTurn({ threadId: tid, text: "two" }), { code: "thread_busy", status: 409 });
    assert.equal(calls, 1);
  } finally { hold.resolve(); await one; }
});

test("a mobile steer checks the current turn both before and after asynchronous preparation", async t => {
  const { hub, provider, notify } = await fixture(t);
  let calls = 0;
  provider.sendTurn = async options => {
    calls++;
    assert.equal(options.allowInterruptOnSteerFallback, false);
    return { steered: true, turn: { id: options.expectedTurnId } };
  };
  notify("one", "started");
  const input = { threadId: tid, steer: true, allowInterruptOnSteerFallback: false, text: "append" };
  await assert.rejects(hub.sendTurn({ ...input, expectedTurnId: "wrong" }), { code: "turn_changed" });
  const late = hub.sendTurn({ ...input, expectedTurnId: "one" });
  notify("one", "completed");
  notify("two", "started");
  await assert.rejects(late, { code: "turn_changed" });
  assert.equal(calls, 0);
  await hub.sendTurn({ ...input, expectedTurnId: "two" });
  assert.equal(calls, 1);
});

test("an unconfirmed queued steer is visible and cannot replay on a timer", async t => {
  const { hub, provider, notify } = await fixture(t);
  notify("one", "started");
  const q = await hub.queueTurn({ threadId: tid, text: "append" });
  provider.sendTurn = async options => {
    assert.equal(options.allowInterruptOnSteerFallback, false);
    throw Object.assign(new Error("ack lost"), {code: "ETIMEDOUT"});
  };
  await assert.rejects(hub.steerQueuedTurn(tid, q.entry.id), {code: "ETIMEDOUT"});
  assert.equal(hub.allQueuedTurns()[0].needsReview, true);
  assert.equal(hub.allQueuedTurns()[0].canCancel, true);
});

test("fast goal completion before thread creation returns is consumed once and never restarts a finished goal", async t => {
  const { hub, provider, emit } = await fixture(t);
  const states = [];
  const deliveries = [];
  hub.subscribe((type, data) => { if (type === "goal_state") states.push(data.goalState); });
  function complete(id, message) {
    const event = { type: "turn_completed", provider: "codex", profileId: "default", threadId: tid,
      turnId: id, status: "completed", lastAgentMessage: message };
    emit(event);
    emit(event);
  }
  provider.startThread = async () => {
    complete("first", "more work");
    await new Promise(done => setImmediate(done));
    return { thread: { id: tid, rawId: "fixture", provider: "codex", profileId: "default" }, turn: { id: "first" } };
  };
  provider.sendTurn = async req => {
    deliveries.push(req);
    complete("second", "done <!-- GOAL_COMPLETE -->");
    return { turn: { id: "second" } };
  };
  const start = await hub.startThread({ provider: "codex", text: "/goal test", memoryBrief: false });
  assert.equal(start.goalState.status, "continuing");
  for (let i = 0; i < 100 && !states.some(g => g.status === "completed"); ++i) await new Promise(done => setTimeout(done, 20));
  assert.equal(states.filter(g => g.status === "continuing").length, 1);
  assert.equal(states.filter(g => g.status === "completed").length, 1);
  assert.equal(states.at(-1).turnCount, 2);
  assert.equal(deliveries.length, 1);
});

test("an early completion marker never schedules another goal turn", async t => {
  const { hub, provider, emit } = await fixture(t);
  provider.startThread = async () => {
    emit({ type: "turn_completed", provider: "codex", profileId: "default", threadId: tid, turnId: "first",
      status: "completed", lastAgentMessage: "done <!-- GOAL_COMPLETE -->" });
    await new Promise(done => setImmediate(done));
    return { thread: { id: tid, rawId: "fixture", provider: "codex", profileId: "default" }, turn: { id: "first" } };
  };
  const result = await hub.startThread({ provider: "codex", text: "test", goalMode: true, memoryBrief: false });
  assert.equal(result.goalState.status, "completed");
  assert.equal(result.goalState.turnCount, 1);
  assert.equal(result.goalState.active, false);
});

test("native steer capability is provider-specific and old callers bind to the current turn", async t => {
  const { hub, provider, notify } = await fixture(t);
  let writes = 0;
  provider.sendTurn = async options => {
    writes++;
    assert.equal(options.expectedTurnId, "one");
    assert.equal(options.allowInterruptOnSteerFallback, false);
    return { turn: { id: options.expectedTurnId }, steered: true };
  };
  notify("one", "started");
  const input = { threadId: tid, steer: true, text: "append" };
  provider.supportsNativeSteer = false;
  await assert.rejects(hub.sendTurn(input), { code: "thread_busy" });
  const queued = await hub.queueTurn({ threadId: tid, text: "wait" });
  await assert.rejects(hub.steerQueuedTurn(tid, queued.entry.id), { code: "thread_busy" });
  assert.equal(hub.allQueuedTurns().length, 1);
  assert.equal(writes, 0);
  provider.supportsNativeSteer = true;
  assert.equal((await hub.sendTurn(input)).steered, true);
  assert.equal(writes, 1);
  const racing = hub.sendTurn(input);
  notify("one", "completed");
  notify("two", "started");
  await assert.rejects(racing, { code: "turn_changed" });
  assert.equal(writes, 1);
});
