import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createAgentControlServer } from "../src/server.mjs";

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
