import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ProviderHub } from "../src/provider-hub.mjs";
import { GenericAcpProvider } from "../src/providers/generic-acp-provider.mjs";

const mock = fileURLToPath(new URL("./helpers/mock-acp-cli.mjs", import.meta.url));

async function fixture(t, { bridge = true, explicit = false, custom = false, id = "deepseek" } = {}) {
  const root = await mkdtemp(resolve(tmpdir(), "ac-steer-"));
  const dataDir = resolve(root, "isolated data");
  const log = resolve(root, "events.jsonl");
  await mkdir(dataDir);
  if (bridge) {
    const folder = resolve(dataDir, "deepseek-steer");
    await mkdir(folder);
    const script = 'process.env.MOCK_ACP_STEER="1"; await import(' +
      JSON.stringify(new URL("./helpers/mock-acp-cli.mjs", import.meta.url).href) + ');';
    await writeFile(resolve(folder, "bridge.mjs"), script);
  }
  const env = {
    HOME: root, USERPROFILE: root, PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
    DSH_BIN: explicit ? mock : "", MOCK_ACP_STEER_LOG: log, AGENT_CONTROL_DISABLE_SEARCH_INDEX: "1",
  };
  const spec = {
    id, label: "Mock", binaryName: "dsh", envVar: "DSH_BIN", acpArgs: ["--profile", "acp"],
    customConfigured: custom,
  };
  const provider = new GenericAcpProvider({ spec, dataDir, env, resolveImpl: () => mock });
  const hub = new ProviderHub({ env, dataDir, providers: [provider], enableQueueDrain: false, enableSearchIndex: false });
  const events = [];
  t.after(async () => {
    await hub.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  await hub.init();
  hub.subscribe((type, ev) => { if (type === "provider_event") events.push(ev); });
  const start = () => hub.startThread({ provider: id, profileId: "default", cwd: root, text: "[MOCK_STEER]", memoryBrief: false });
  const calls = async () => (await readFile(log, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  return { start, calls, hub, provider, events };
}

async function waitFor(predicate) {
  for (let i = 0; i < 200; ++i) {
    if (predicate()) return;
    await new Promise(done => setTimeout(done, 15));
  }
  assert.fail("expected event missing");
}

test("DeepSeek steers both direct and queued messages in the original ACP turn, never sends another prompt or cancels", async t => {
  const { start, calls, hub, provider, events } = await fixture(t);
  assert.equal((await provider.probeProfile()).nativeSteer, true);
  const { thread, turn } = await start();
  const target = { threadId: thread.id, expectedTurnId: turn.id, steer: true };
  await waitFor(() => events.some(e => e.delta === "before steer"));
  await assert.rejects(hub.sendTurn({ ...target, text: "stale", expectedTurnId: "old" }), { code: "turn_changed" });
  await assert.rejects(hub.sendTurn({ threadId: thread.id, text: "ordinary" }), { code: "thread_busy" });
  const image = "data:image/png;base64,eA==";
  const accepted = await hub.sendTurn({ ...target, text: "first", images: [image] });
  assert.equal(accepted.steered, true);
  assert.equal(accepted.turn.id, turn.id);
  assert.equal((await provider.getActivity("default", thread.rawId)).live, true);
  const queued = await hub.queueTurn({ threadId: thread.id, text: "finish" });
  const applied = await hub.steerQueuedTurn(thread.id, queued.entry.id, { expectedTurnId: turn.id });
  assert.equal(applied.steered, true);
  assert.deepEqual(applied.items, []);
  await waitFor(() => events.some(e => e.type === "turn_completed"));
  const ended = events.filter(e => e.type === "turn_completed");
  assert.equal(ended.length, 1);
  assert.equal(ended[0].turnId, turn.id);
  assert.equal(ended[0].status, "completed");
  assert.equal(events.filter(e => e.type === "turn_started").length, 1);
  const after = await provider.readThread("default", thread.rawId);
  assert.equal(after.thread.turns.length, 1);
  assert.equal(after.thread.live, false);
  const items = after.thread.turns[0].items;
  assert.deepEqual(items.filter(item => item.type === "userMessage").map(item => item.content[0].text), ["[MOCK_STEER]", "first", "finish"]);
  assert.deepEqual(items.filter(item => item.type === "agentMessage").map(item => item.text), ["before steer", "after steer"]);
  await assert.rejects(provider.sendTurn({ rawId: thread.rawId, steer: true, expectedTurnId: turn.id, text: "late" }), { code: "turn_changed" });
  const all = await calls();
  const requests = all.filter(row => row.method === "_cantor/steer");
  assert.equal(requests.length, 2);
  assert.notEqual(requests[0].requestId, requests[1].requestId);
  assert.deepEqual(requests[0].prompt[1], { type: "image", mimeType: "image/png", data: "eA==" });
  assert.equal(all.filter(row => row.method === "session/cancel").length, 0);
  const prompts = all.filter(row => row.method === "session/prompt");
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0]._meta.cantorTurnId, turn.id);
  assert.deepEqual(prompts[0].args, ["--profile", "acp"]);
});

test("DeepSeek distinguishes unsupported, stale, rejected and unconfirmed deliveries; lost replies require review", async t => {
  const { hub, provider, start, calls } = await fixture(t);
  const { thread, turn } = await start();
  const target = { threadId: thread.id, expectedTurnId: turn.id, steer: true };
  for (const [text, code] of [["unsupported", "deepseek_steer_unavailable"], ["stale", "turn_changed"], ["invalid", "deepseek_steer_invalid"]]) {
    await assert.rejects(hub.sendTurn({ ...target, text }), { code });
  }
  for (const text of ["wrong-requestId", "wrong-sessionId", "wrong-turnId", "wrong-steered", "unknown"]) {
    await assert.rejects(hub.sendTurn({ ...target, text }), { code: "delivery_uncertain", uncertain: true });
  }
  const live = await provider.readThread("default", thread.rawId);
  assert.equal(live.thread.live, true);
  assert.equal(live.thread.turns[0].items.filter(item => item.type === "userMessage").length, 1);
  const queued = await hub.queueTurn({ threadId: thread.id, text: "disconnect" });
  await assert.rejects(hub.steerQueuedTurn(thread.id, queued.entry.id), { code: "delivery_uncertain", uncertain: true });
  assert.equal(hub.allQueuedTurns()[0].needsReview, true);
  const all = await calls();
  assert.equal(all.filter(row => row.method === "session/prompt").length, 1);
  assert.equal(all.filter(row => row.method === "_cantor/steer").length, 9);
  assert.equal(all.filter(row => row.method === "session/cancel").length, 0);
});

test("DeepSeek correlates by runtime session even for colliding CLI-local identifiers and racing completion", async t => {
  const { hub, provider, start, calls, events } = await fixture(t);
  const a = await start();
  const b = await start();
  assert.notEqual(a.thread.id, b.thread.id);
  const res = await hub.sendTurn({ threadId: b.thread.id, steer: true, expectedTurnId: b.turn.id, text: "complete-before-reply" });
  assert.equal(res.steered, true);
  await waitFor(() => events.some(e => e.type === "turn_completed" && e.threadId === b.thread.id));
  assert.equal((await provider.getActivity("default", a.thread.rawId)).live, true);
  assert.equal((await provider.getActivity("default", b.thread.rawId)).live, false);
  const sent = (await calls()).find(row => row.method === "_cantor/steer");
  assert.equal(sent.sessionId, a.thread.rawId);
  assert.equal(sent.turnId, b.turn.id);
  assert.equal(events.filter(e => e.type === "turn_completed").length, 1);
});

for (const [mode, opts] of Object.entries({
  absent: { bridge: false }, explicit: { explicit: true }, custom: { custom: true }, other: { id: "gemini" },
})) {
  test("DeepSeek bridge discovery honors limits: " + mode, async t => {
    const { start, calls, hub, provider } = await fixture(t, opts);
    const { thread, turn } = await start();
    await assert.rejects(hub.sendTurn({ threadId: thread.id, expectedTurnId: turn.id, steer: true, text: "test" }),
      { code: mode === "other" ? "thread_busy" : "deepseek_steer_unavailable" });
    assert.equal((await provider.getActivity("default", thread.rawId)).live, true);
    const all = await calls();
    assert.equal(all.filter(row => row.method === "_cantor/steer").length, 0);
    assert.equal(all.filter(row => row.method === "session/cancel").length, 0);
    assert.equal(all.find(row => row.method === "session/prompt")?._meta, undefined);
  });
}
