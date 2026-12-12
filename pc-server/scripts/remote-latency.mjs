// Isolated end-to-end timing. Only the fixture executable may receive prompts.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { performance } from "node:perf_hooks";
import { root, dataDir, srv, request, stats, cleanup } from "./remote-test-server.mjs";

const now = () => performance.now();
const sent = new Map(), arrived = new Map(), replies = new Map();
let wrongThread = 0;
const main = new AbortController();
let threadId = "";
const samples = { health: [], list: [], ack: [], sse: [], roundTrip: [] };
async function measure(key, path, count) {
  for (let i = -5; i < count; i++) {
    const t = now();
    const result = await request(path);
    if (key === "list" ? !Array.isArray(result.threads) : !result.ok) throw new Error("Unexpected response");
    if (i >= 0) samples[key].push(now() - t);
  }
}
async function readEvents(res) {
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let idx;
      while ((idx = buffer.indexOf("\n\n")) >= 0) {
        const raw = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        if (!raw.startsWith("event: provider_event\n")) continue;
        const evt = JSON.parse(raw.split("\ndata: ")[1]);
        const id = evt.params?.turn?.id;
        if (evt.method === "turn/completed" && id) {
          arrived.set(id, now());
          const reply = evt.params.turn.items.find((item) => item.type === "agentMessage")?.text;
          replies.set(reply, (replies.get(reply) || 0) + 1);
          if (threadId && evt.threadId !== threadId) wrongThread++;
        }
      }
    }
  } catch (error) {
    if (!main.signal.aborted) throw error;
  }
}
try {
  await srv.start();
  const unsub = srv.hub.subscribe((event, evt) => {
    if (event === "provider_event" && evt.method === "turn/completed") sent.set(evt.params.turn.id, now());
  });
  const sse = await fetch(srv.url + "/api/events", { signal: main.signal });
  const pump = readEvents(sse);
  await measure("health", "/health?lite=1", 500);
  await measure("list", "/api/threads?limit=20", 100);
  for (let i = 0; i < 105; i++) {
    const text = "latency-fixture-" + i;
    const clientRequestId = "audit-message-" + String(i).padStart(5, "0");
    const start = now();
    const result = await request(threadId ? "/api/turn" : "/api/thread/new", {
      ...(threadId ? { threadId } : { provider: "codex", profileId: "default" }), cwd: root, text, clientRequestId,
    });
    const ack = now() - start;
    threadId ||= result.thread.id;
    const id = result.turn.id;
    while (!arrived.has(id) && now() < start + 5_000) await delay(2);
    if (!arrived.has(id) || !sent.has(id)) throw new Error("Missing SSE at " + i);
    if (i >= 5) {
      samples.ack.push(ack);
      samples.sse.push(arrived.get(id) - sent.get(id));
      samples.roundTrip.push(arrived.get(id) - start);
    }
  }
  await delay(300);
  const ledger = JSON.parse(await readFile(join(dataDir, "inflight-turns.json"), "utf8").catch((e) => {
    if (e.code !== "ENOENT") throw e;
    return '{"entries":[]}';
  }));
  const incomplete = ledger.entries.length;
  const mismatches = Array.from({ length: 105 }, (_, i) => replies.get("Codex 已处理: latency-fixture-" + i)).filter((n) => n !== 1).length;
  const report = Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, stats(v)]));
  console.log(JSON.stringify({ report, completed: arrived.size, wrongThread, mismatches, incomplete }, null, 2));
  if (mismatches || wrongThread || incomplete || arrived.size !== 105 || report.health.p95 > 50 ||
      report.health.p99 > 150 || report.list.p95 > 300 || report.ack.p95 > 250 || report.sse.p95 > 250) process.exitCode = 1;
  unsub();
  main.abort();
  await pump;
} finally {
  main.abort();
  await cleanup();
}
