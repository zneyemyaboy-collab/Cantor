import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import test from "node:test";
import assert from "node:assert/strict";
import { WebSocketServer } from "ws";
import { RemoteBridge, relayAuthPath } from "../src/remote-bridge.mjs";

async function until(predicate, limit = 2500) {
  const start = performance.now();
  while (!predicate()) {
    if (performance.now() - start > limit) throw new Error("condition timeout");
    await wait(10);
  }
  return performance.now() - start;
}

async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), "bridge-heartbeat-"));
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0, autoPong: false });
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  const peers = [];
  const opts = { silent: false };
  server.on("connection", socket => {
    peers.push(socket);
    socket.on("ping", () => { if (!opts.silent && socket.readyState === 1) socket.pong(); });
  });
  await writeFile(relayAuthPath(dataDir), JSON.stringify({
    instanceId: "fixture", relayUrl: url, hostSecret: "fixture", pairUrl: url + "/pair",
  }));
  const bridge = new RemoteBridge({ targetOrigin: url, dataDir, heartbeatIntervalMs: 40, heartbeatTimeoutMs: 220 });
  t.after(async () => {
    await bridge.close();
    for (const socket of server.clients) socket.terminate();
    await new Promise(done => server.close(done));
    await rm(dataDir, { recursive: true, force: true, maxRetries: 4 });
  });
  await bridge.load();
  bridge.connect();
  await until(() => bridge.statusSnapshot().connected);
  return { bridge, peers, opts };
}

test("a delayed event loop rechecks the socket before declaring the relay offline", async t => {
  const { bridge, peers } = await fixture(t);
  await wait(100);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 460);
  await wait(350);
  assert.equal(bridge.statusSnapshot().lastDisconnect, null);
  assert.equal(peers.length, 1);
  assert.equal(bridge.statusSnapshot().connected, true);
});

test("a truly silent relay is replaced promptly and a revoked one is not retried", async t => {
  const { bridge, peers, opts } = await fixture(t);
  opts.silent = true;
  const silent = await until(() => bridge.statusSnapshot().lastDisconnect);
  assert.ok(silent < 1750);
  opts.silent = false;
  const elapsed = await until(() => peers.length === 2 && bridge.statusSnapshot().connected);
  assert.ok(elapsed < 2000);
  peers[1].close(4003, "revoked");
  await until(() => bridge.statusSnapshot().state === "revoked");
  await wait(800);
  assert.equal(peers.length, 2);
});
