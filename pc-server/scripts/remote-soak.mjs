// Local Codex fixture, real sockets, slow streamed uploads and SSE churn.
// Default run is 30 minutes. Shorter runs are smoke tests only.
import { setTimeout as delay } from "node:timers/promises";
import { performance } from "node:perf_hooks";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { root, dataDir, srv, request, stats, cleanup } from "./remote-test-server.mjs";

const seconds = Number(process.argv[2] || 1800);
if (!Number.isSafeInteger(seconds) || seconds < 8 || seconds > 86_400) throw new Error("Invalid duration");
const now = () => performance.now();
const samples = { health: [], ack: [], event: [], reconnect: [], upload: [], history: [] };
const failures = {};
const memory = [];
const sent = new Map();
let bootId, stream, threadId, seen = 0, submitted = 0, uploads = 0, healthAttempts = 0;
let expected = null;
let started = 0;
function failure(key) { failures[key] = (failures[key] || 0) + 1; }
function checkEvent(event, generation) {
  if (event.method !== "turn/completed") return;
  const turn = event.params.turn;
  const reply = turn.items.find(item => item.type === "agentMessage")?.text;
  seen++;
  if (!expected || stream !== generation || expected.received || reply !== "Codex 已处理: " + expected.text) {
    failure("unexpected-or-duplicate");
    return;
  }
  const produced = sent.get(turn.id);
  if (produced == null) failure("unknown-turn");
  else samples.event.push(now() - produced);
  sent.delete(turn.id);
  expected.received = { id: turn.id, threadId: event.threadId };
}
async function pump(generation, response) {
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let idx;
      while ((idx = buffer.indexOf("\n\n")) >= 0) {
        const raw = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        if (raw.startsWith("event: ready\n")) {
          const data = JSON.parse(raw.split("\ndata: ")[1]);
          if (data.bootId !== bootId) failure("wrong-instance");
          generation.ready = true;
        }
        if (raw.startsWith("event: provider_event\n")) checkEvent(JSON.parse(raw.split("\ndata: ")[1]), generation);
      }
    }
  } catch {
    if (!generation.abort.signal.aborted) failure("sse-read");
  }
  if (!generation.abort.signal.aborted) failure("sse-ended");
}
async function reopen() {
  const start = now();
  const reconnect = Boolean(stream);
  if (stream) {
    stream.abort.abort();
    await stream.done;
    await delay(1_000); // mobile initial retry
  }
  stream = { abort: new AbortController(), ready: false };
  const response = await fetch(srv.url + "/api/events", { signal: stream.abort.signal });
  stream.done = pump(stream, response);
  while (!stream.ready && now() - start < 5_000) await delay(5);
  if (!stream.ready) throw new Error("No ready event");
  if (reconnect) samples.reconnect.push(now() - start);
}
async function command() {
  const index = ++submitted;
  const text = "soak-" + String(index).padStart(6, "0");
  expected = { text };
  const route = threadId ? "/api/turn" : "/api/thread/new";
  const payload = { ...(threadId ? { threadId } : { provider: "codex", profileId: "default" }), text, cwd: root, clientRequestId: "unique-" + text };
  const start = now();
  const [first, retry] = await Promise.all([request(route, payload), request(route, payload)]);
  samples.ack.push(now() - start);
  threadId ||= first.thread?.id || first.threadId;
  if (!first.turn?.id || first.turn.id !== retry.turn?.id) failure("idempotence");
  while (!expected.received && now() - start < 5_000) await delay(4);
  if (!expected.received) failure("missing-event");
  else if (expected.received.id !== first.turn?.id || expected.received.threadId !== threadId) failure("wrong-turn");
  expected = null;
}
async function slowUpload() {
  const start = now();
  const payload = Buffer.from(JSON.stringify({ threadId, files: [{ name: "流式测试.bin", type: "application/octet-stream",
    dataBase64: Buffer.alloc(2 * 1024 * 1024, 97).toString("base64") }] }));
  async function* chunks() {
    for (let i = 0; i < payload.length; i += 65536) {
      yield payload.subarray(i, i + 65536);
      await delay(30);
    }
  }
  const res = await fetch(srv.url + "/api/thread/upload", { method: "POST", duplex: "half", body: chunks(),
    headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(12_000) });
  const body = await res.json();
  if (!body.ok || !body.files?.[0]?.path || !(await readFile(body.files[0].path)).equals(Buffer.alloc(2 * 1024 * 1024, 97))) {
    failure("upload-mismatch");
  } else uploads++;
  samples.upload.push(now() - start);
}
async function history() {
  const start = now();
  const res = await request("/api/thread?id=" + encodeURIComponent(threadId) + "&compact=1&limit=30");
  samples.history.push(now() - start);
  if (res.thread?.id !== threadId || !res.compact) failure("history-mismatch");
}
async function health() {
  healthAttempts++;
  const start = now();
  try {
    const result = await request("/health?lite=1");
    if (!result.ok || result.bootId !== bootId) failure("health");
  } catch { failure("health"); }
  samples.health.push(now() - start);
}
async function periodic(period, task) {
  const until = started + seconds * 1000;
  let next = started;
  do {
    await delay(Math.max(0, next - now()));
    await task();
    next = Math.max(next + period, now());
  } while (next < until);
}
function snapshot() {
  const mem = process.memoryUsage();
  const snap = { elapsed: Math.round((now() - started) / 1000), healthAttempts, submitted, seen, uploads, failures: { ...failures },
    streams: srv.streamCount, connections: srv.server._connections, heapMiB: +(mem.heapUsed / 1048576).toFixed(2), rssMiB: +(mem.rss / 1048576).toFixed(2) };
  memory.push(snap);
  console.log(JSON.stringify(snap));
}
let unsub;
try {
  await srv.start();
  bootId = (await request("/health?lite=1")).bootId;
  unsub = srv.hub.subscribe((name, event) => {
    if (name === "provider_event" && event.method === "turn/completed") sent.set(event.params.turn.id, now());
  });
  await reopen();
  await command();
  started = now();
  await Promise.all([
    periodic(1_000, health),
    periodic(4_000, async () => {
      if (submitted % (seconds < 60 ? 2 : 15) === 0) await reopen();
      await command().catch(() => failure("command"));
    }),
    periodic(45_000, () => slowUpload().catch(() => failure("upload"))),
    periodic(15_000, () => history().catch(() => failure("history"))),
    periodic(60_000, snapshot),
    delay(seconds * 1000),
  ]);
  const elapsed = now() - started;
  stream.abort.abort();
  await stream.done;
  unsub();
  await delay(6500); // Allow default HTTP keep-alive sockets to expire naturally.
  snapshot();
  const inflight = await readFile(join(dataDir, "inflight-turns.json"), "utf8").catch(e => {
    if (e.code === "ENOENT") return '{"entries":[]}';
    throw e;
  });
  if (JSON.parse(inflight).entries.length) failure("stale-recovery");
  if (srv.streamCount || srv.server._connections || sent.size || submitted !== seen) failure("pending");
  const metrics = Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, v.length ? stats(v) : null]));
  const success = 1 - (failures.health || 0) / healthAttempts;
  const ok = !Object.keys(failures).some(key => key !== "health") && success >= .999 && metrics.health.p99 <= 500 &&
    (seconds < 1800 || (metrics.reconnect?.count >= 20 && metrics.reconnect.max <= 3000 && healthAttempts >= 1790));
  console.log(JSON.stringify({ ok, elapsedMs: Math.round(elapsed), submitted, seen, uploads, failures, success, metrics }));
  if (!ok) process.exitCode = 1;
} finally {
  stream?.abort.abort();
  unsub?.();
  await cleanup();
}
