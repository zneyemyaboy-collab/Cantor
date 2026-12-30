import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createAgentControlServer } from "../src/server.mjs";
import { createMobileTransport } from "../public/mobile-transport.js";

async function instance(t) {
  const root = await mkdtemp(join(tmpdir(), "receipt-server-"));
  let srv;
  const calls = [];
  async function start() {
    if (srv) await srv.close();
    srv = await createAgentControlServer({ port: 0, dataDir: root, host: "127.0.0.1", providers: [],
      disableRelay: true, disableTunnel: true, disableUpdateCheck: true, writeErrorLog: () => {},
      env: { HOME: root, USERPROFILE: root, AGENT_CONTROL_DISABLE_SEARCH_INDEX: "1", AGENT_CONTROL_DISABLE_AUTOMATIONS: "1" } });
    await srv.start();
    srv.hub.respondToRequest = async (id, body) => {
      calls.push(id);
      await new Promise(done => setTimeout(done, 15));
      return { ok: true, queued: true, followUpText: body.answers.choice.answers[0] };
    };
    for (const name of ["sendTurn", "startThread", "queueTurn"]) {
      srv.hub[name] = async (input) => {
        calls.push(input.text);
        const id = input.threadId || "codex:default:created";
        if (input.text === "unknown") throw new Error("upstream unavailable");
        await new Promise((done) => setTimeout(done, 15));
        return { thread: { id }, threadId: id, turn: { id: "turn-" + calls.length }, accepted: true };
      };
    }
  }
  t.after(async () => { await srv?.close(); await rm(root, { recursive: true, force: true, maxRetries: 4 }); });
  await start();
  const post = async (route, body) => {
    const res = await fetch(srv.url + route, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  return { post, start, calls };
}

test("lost receipts, concurrent retransmission, same text with different IDs and restart", async (t) => {
  const { post, start, calls } = await instance(t);
  const threadId = "codex:default:fixture";
  const first = { clientRequestId: "same-command-01", text: "repeat intentionally", threadId };
  const replies = await Promise.all(Array.from({ length: 8 }, () => post("/api/turn", first)));
  assert.equal(calls.length, 1);
  for (const reply of replies) {
    assert.equal(reply.status, 200);
    assert.equal(reply.json.turn.id, "turn-1");
  }
  const recovered = await post("/api/delivery/status", { clientRequestId: first.clientRequestId });
  assert.equal(recovered.json.state, "accepted");
  assert.equal(recovered.json.result.threadId, threadId);
  assert.ok(!JSON.stringify(recovered.json).includes(first.text));
  assert.equal((await post("/api/turn", { ...first, text: "different" })).status, 409);
  assert.equal((await post("/api/thread/queue", first)).status, 409);
  await post("/api/turn", { ...first, clientRequestId: "other-command-02" });
  assert.equal(calls.length, 2);
  await start();
  assert.equal((await post("/api/turn", first)).json.turn.id, "turn-1");
  assert.equal(calls.length, 2);
  for (const route of ["/api/thread/new", "/api/thread/queue"]) {
    const body = { ...first, clientRequestId: "client-" + route.slice(12) + "-example" };
    await post(route, body);
    await post(route, body);
  }
  assert.equal(calls.length, 4);
});

test("mobile opens a committed new thread when only its POST response gets stuck", { timeout: 12_000 }, async (t) => {
  const { post, calls } = await instance(t);
  const requests = [];
  const mobile = createMobileTransport({
    base: "", storage: () => null,
    fetchImpl: async (path, options) => {
      const body = JSON.parse(options.body);
      requests.push([path, body.clientRequestId]);
      const reply = await post(path, body);
      if (path === "/api/thread/new") {
        // The real HTTP handler committed to the isolated SQLite store. Drop
        // the response downstream without preventing the read-only lookup.
        return new Promise((_, reject) => {
          options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
        });
      }
      return Response.json(reply.json, { status: reply.status });
    },
  });
  const result = await mobile.post("/api/thread/new", { text: "fixture" });
  assert.equal(result.recovered, true);
  assert.equal(result.threadId, "codex:default:created");
  assert.equal(result.turn.id, "turn-1");
  assert.deepEqual(calls, ["fixture"]);
  assert.deepEqual(requests.map(([path]) => path), ["/api/thread/new", "/api/delivery/status"]);
  assert.equal(new Set(requests.map(([, id]) => id)).size, 1);
  assert.equal(mobile.hasOutstanding(), false);
});

test("uncertain execution is never automatically replayed, old clients remain compatible", async (t) => {
  const { post, calls, start } = await instance(t);
  const unknown = { clientRequestId: "missing-acknowledgement", text: "unknown" };
  assert.equal((await post("/api/turn", unknown)).status, 500);
  await start();
  assert.equal((await post("/api/delivery/status", unknown)).json.state, "uncertain");
  const retry = await post("/api/turn", unknown);
  assert.equal(retry.status, 409);
  assert.equal(retry.json.error.code, "delivery_uncertain");
  assert.equal(calls.length, 1);
  await post("/api/turn", { text: "legacy" });
  await post("/api/turn", { text: "legacy" });
  assert.equal(calls.length, 3);
});

test("an answer or permission is delivered once and status keeps only the outcome", async (t) => {
  const { post, calls, start } = await instance(t);
  const threadId = "codex:default:fixture";
  for (const route of ["/api/server-request", "/api/approval"]) {
    const clientRequestId = route.endsWith("approval") ? "decision-01" : "question-01";
    const body = { threadId, clientRequestId, requestId: "request", requestVersion: "v1",
      decision: "accept", answers: { choice: { answers: ["fixture-only private text"] } } };
    const before = calls.length;
    const responses = await Promise.all([post(route, body), post(route, body)]);
    assert.equal(calls.length, before + 1);
    assert.ok(responses.every(r => r.status === 200 && r.json.queued));
    await start();
    const receipt = await post("/api/delivery/status", { clientRequestId });
    assert.deepEqual(receipt.json, { state: "accepted", result: { ok: true, threadId, queued: true } });
    assert.equal((await post(route, body)).json.replayed, true);
    assert.equal((await post(route, { ...body, requestVersion: "v2" })).status, 409);
    assert.equal(calls.length, before + 1);
  }
});
