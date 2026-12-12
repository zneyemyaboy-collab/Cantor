import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import test from "node:test";
import assert from "node:assert/strict";
import { createRelayServer } from "../relay/relay-server.mjs";
import { RemoteBridge } from "../src/remote-bridge.mjs";

async function fixture(t, handler, timeout = 10_000) {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-files-"));
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const relay = createRelayServer({ port: 0, relayKey: "fixture", dataPath: join(dataDir, "relay.json"),
    requestTimeoutMs: timeout });
  const bridge = new RemoteBridge({ targetOrigin: origin, dataDir, instanceId: "fixture-files" });
  t.after(async () => {
    await bridge.close();
    await relay.close();
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    await rm(dataDir, { recursive: true, force: true, maxRetries: 4 });
  });
  await relay.start();
  const invite = await fetch(relay.url + "/admin/invites", { method: "POST",
    headers: { "content-type": "application/json", "x-relay-key": "fixture" }, body: "{}" });
  const { inviteCode } = await invite.json();
  const auth = await bridge.pair({ relayUrl: relay.url, inviteCode });
  const response = await fetch(auth.pairUrl, { redirect: "manual" });
  const cookie = response.headers.get("set-cookie").split(";")[0];
  const start = performance.now();
  while (!bridge.statusSnapshot().connected && performance.now() - start < 2500) await wait(10);
  assert.equal(bridge.statusSnapshot().connected, true);
  const base = relay.url + "/i/" + auth.instanceId;
  return { base, headers: { cookie }, bridge, relay };
}

test("a stalled phone download resumes byte-exactly without blocking a control request", async t => {
  const block = Buffer.alloc(64 * 1024, 0x43);
  const repeats = 448;
  const check = createHash("sha256");
  for (let i = 0; i < repeats; i++) check.update(block);
  const { base, headers, bridge } = await fixture(t, (req, res) => {
    if (req.url.startsWith("/health")) { res.end("ok"); return; }
    res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": block.length * repeats });
    let n = 0;
    function write() {
      while (n < repeats && !res.destroyed) {
        n++;
        if (!res.write(block)) { res.once("drain", write); return; }
      }
      res.end();
    }
    write();
  });
  const req = http.get(base + "/api/thread/file", { headers });
  const [download] = await once(req, "response");
  assert.equal(download.statusCode, 200);
  download.pause();
  await wait(1100);
  const health = await fetch(base + "/health", { headers, signal: AbortSignal.timeout(2000) });
  assert.equal(await health.text(), "ok");
  const actual = createHash("sha256");
  let total = 0;
  for await (const chunk of download) { actual.update(chunk); total += chunk.length; }
  assert.equal(total, block.length * repeats);
  assert.equal(actual.digest("hex"), check.digest("hex"));
  assert.equal(bridge.statusSnapshot().lastDisconnect, null);
});

test("relay cancels upstream requests that time out before headers or stall mid-body", async t => {
  let closed = 0;
  const { base, headers } = await fixture(t, (req, res) => {
    res.on("close", () => { closed++; });
    if (req.url.endsWith("stalled")) res.write("head");
  }, 430);
  const first = await fetch(base + "/api/nohead", { headers, signal: AbortSignal.timeout(3500) });
  assert.equal(first.status, 504);
  await first.text();
  const stream = await fetch(base + "/api/stalled", { headers, signal: AbortSignal.timeout(3500) });
  assert.equal(stream.status, 200);
  await assert.rejects(stream.text(), err => err.name !== "TimeoutError");
  await wait(200);
  assert.equal(closed, 2);
});
