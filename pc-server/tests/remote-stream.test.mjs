import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createAgentControlServer } from "../src/server.mjs";
import { logRequestError } from "../src/request-logging.mjs";

async function start(t) {
  const root = await mkdtemp(join(tmpdir(), "remote-stream-"));
  const srv = await createAgentControlServer({ port: 0, dataDir: root, host: "127.0.0.1", providers: [],
    disableRelay: true, disableTunnel: true, disableUpdateCheck: true, disableTelemetry: true,
    env: { HOME: root, USERPROFILE: root, AGENT_CONTROL_DISABLE_SEARCH_INDEX: "1", AGENT_CONTROL_DISABLE_AUTOMATIONS: "1" } });
  t.after(async () => { await srv.close(); await rm(root, { recursive: true, force: true, maxRetries: 4 }); });
  await srv.start();
  return srv;
}

test("SSE ready and live updates cannot be blocked by telemetry collection", async (t) => {
  const srv = await start(t);
  const { resolve, promise } = Promise.withResolvers();
  srv.hub.getTelemetry = () => promise;
  let stream;
  try {
    stream = await fetch(srv.url + "/api/events", { signal: AbortSignal.timeout(1_500) });
    const reader = stream.body.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value), /event: ready/);
    assert.equal(srv.streamCount, 1);
    resolve({ totals: { runningCount: 1 } });
    assert.match(new TextDecoder().decode((await reader.read()).value), /event: agent_telemetry/);
    await reader.cancel();
  } finally { resolve(null); }
});

test("a stalled consumer is dropped without blocking a healthy subscriber", async (t) => {
  const srv = await start(t);
  const { resolve, promise } = Promise.withResolvers();
  srv.hub.getTelemetry = () => promise;
  let stalled;
  srv.server.prependListener("request", (req, res) => {
    if (req.headers["x-test-client"] === "stalled") stalled = res;
  });
  const open = (id) => fetch(srv.url + "/api/events", { headers: { "x-test-client": id }, signal: AbortSignal.timeout(1_500) });
  try {
    const [first, second] = await Promise.all([open("stalled"), open("fast")]);
    const reader = second.body.getReader();
    await reader.read();
    Object.defineProperty(stalled, "writableLength", { value: 4 * 1024 * 1024, configurable: true });
    resolve({ totals: { runningCount: 2 } });
    assert.match(new TextDecoder().decode((await reader.read()).value), /event: agent_telemetry/);
    assert.equal(stalled.destroyed, true);
    assert.equal(srv.streamCount, 1);
    await first.body.cancel().catch(() => {});
    await reader.cancel();
  } finally { resolve(null); }
});

test("request errors omit query paths and user home directory details", () => {
  const entry = logRequestError({
    method: "GET", path: "/api/thread/file?path=private-name&threadId=private-id",
    startedAt: Date.now(),
  }, new Error("ENOENT 'C:\\Users\\some-user\\project\\memo.md'"), { write: () => {} });
  assert.equal(entry.path, "/api/thread/file");
  assert.doesNotMatch(JSON.stringify(entry), /private-|some-user/);
});
