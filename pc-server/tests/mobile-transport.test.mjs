import test from "node:test";
import assert from "node:assert/strict";
import { createMobileTransport, mobileBase } from "../public/mobile-transport.js";

const ok = (value, status = 200) => Response.json(value, { status });
function harness(fn, inst = "line1", storageMap = new Map()) {
  const requests = [];
  const base = mobileBase("/i/" + inst + "/m");
  const api = createMobileTransport({
    base, wait: async () => {}, storage: () => ({ getItem: (k) => storageMap.get(k), setItem: (k, v) => storageMap.set(k, v) }),
    fetchImpl: async (path, opts) => {
      assert.equal(opts.credentials, "same-origin");
      assert.ok(opts.signal instanceof AbortSignal);
      const item = [path, opts.body ? JSON.parse(opts.body) : undefined];
      requests.push(item);
      return fn(...item);
    },
  });
  return { api, requests, storageMap };
}

test("direct and relayed mobile reads, posts and status queries keep the selected instance", async () => {
  assert.equal(mobileBase("/m"), "");
  assert.equal(mobileBase("/i/abc-123/m/"), "/i/abc-123");
  const t = harness((path) => ok({ path }));
  assert.equal((await t.api.get("/api/threads")).path, "/i/line1/api/threads");
  await t.api.post("/api/turn", { text: "same" });
  await t.api.post("/api/turn", { text: "same" });
  assert.notEqual(t.requests[1][1].clientRequestId, t.requests[2][1].clientRequestId);
  assert.equal(t.requests[2][0], "/i/line1/api/turn");
  assert.equal([...t.storageMap.values()][0], "[]");
});

test("queue cancellation is prioritized and never replayed after a gateway error", async () => {
  const requests = [];
  const api = createMobileTransport({
    base: "/i/queue-test",
    fetchImpl: async (path, opts) => {
      requests.push([path, opts.method, opts.priority, JSON.parse(opts.body)]);
      return new Response("gateway", { status: 502 });
    },
  });
  const entry = { threadId: "test:profile:one", id: "queue-item" };
  await assert.rejects(api.post("/api/thread/queue/cancel", entry), { status: 502 });
  assert.deepEqual(requests, [["/i/queue-test/api/thread/queue/cancel", "POST", "high", entry]]);
});

test("dropped POST responses and transient gateways only retry status, never the command", async () => {
  for (const route of ["/api/thread/new", "/api/turn", "/api/thread/queue", "/api/server-request", "/api/approval"]) {
    for (const status of [0, 408, 502, 503, 504, 530]) {
      let count = 0;
      const t = harness(() => {
        if (++count === 1) {
          if (!status) throw new TypeError("offline");
          return new Response("gateway", { status });
        }
        return ok(count === 2 ? { state: "pending" } : { state: "accepted", result: { threadId: "test" } });
      });
      const reply = await t.api.post(route, { text: "private" });
      assert.equal(reply.threadId, "test");
      assert.equal(reply.recovered, true);
      assert.deepEqual(t.requests.map(([path]) => path), [route, "/api/delivery/status", "/api/delivery/status"].map(p => "/i/line1" + p));
      assert.equal(new Set(t.requests.map(([, b]) => b.clientRequestId)).size, 1);
    }
  }
});

// A proxy can keep the POST open after the host has already saved its receipt.
// Drive only the clock. The original response is never needed for this case.
const flush = () => new Promise(done => setImmediate(done));
test("a stalled new conversation opens from its receipt before the POST times out", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [], progress = [];
  let original, release;
  const api = createMobileTransport({
    base: "/i/mobile", makeId: () => "new-conversation", storage: () => null,
    fetchImpl: async (path, options) => {
      calls.push([path, JSON.parse(options.body), options.priority]);
      if (path.endsWith("/thread/new")) {
        original = options.signal;
        return new Promise(done => { release = done; });
      }
      return calls.length === 2 ? ok({ state: "pending" })
        : ok({ state: "accepted", result: { threadId: "codex:a:created", turn: { id: "first" } } });
    },
  });
  const pending = api.post("/api/thread/new", { text: "draft" }, state => progress.push(state));
  t.mock.timers.tick(1499);
  await flush();
  assert.equal(calls.length, 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(calls.length, 2, "probe while the original response is still pending");
  assert.ok(progress.includes("pending"));
  assert.ok(api.hasOutstanding());
  assert.equal(original.aborted, false);
  await api.recover(assert.fail);
  t.mock.timers.tick(3000);
  await flush();
  assert.deepEqual(await pending, { threadId: "codex:a:created", turn: { id: "first" }, recovered: true });
  assert.equal(original.aborted, true);
  assert.equal(api.hasOutstanding(), false);
  release(ok({ thread: { id: "late" } }));
  t.mock.timers.tick(60_000);
  await flush();
  assert.deepEqual(calls, [
    ["/i/mobile/api/thread/new", { text: "draft", clientRequestId: "new-conversation" }, "high"],
    ...Array(2).fill(["/i/mobile/api/delivery/status", { clientRequestId: "new-conversation" }, "high"]),
  ]);
});

test("a normal response wins over a slow probe and terminal late results stay silent", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let resolvePost, resolveProbe, probeSignal;
  const progress = [], calls = [];
  const api = createMobileTransport({
    base: "", storage: () => null,
    fetchImpl: (path, options) => new Promise(done => {
      calls.push(path);
      if (path.endsWith("/new")) resolvePost = done;
      else { resolveProbe = done; probeSignal = options.signal; }
    }),
  });
  const pending = api.post("/api/thread/new", { text: "once" }, state => progress.push(state));
  t.mock.timers.tick(1500);
  await flush();
  assert.deepEqual(calls, ["/api/thread/new", "/api/delivery/status"]);
  resolvePost(ok({ thread: { id: "created" } }));
  assert.deepEqual(await pending, { thread: { id: "created" } });
  assert.equal(probeSignal.aborted, true);
  const count = progress.length;
  resolveProbe(ok({ state: "pending" }));
  await flush();
  t.mock.timers.tick(60_000);
  assert.equal(progress.length, count);
  assert.equal(calls.length, 2);
  assert.equal(api.hasOutstanding(), false);
});

test("missing, inconclusive or malformed receipts cannot claim success or cancel the original", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let resolvePost, original;
  const replies = [{ state: "missing" }, { state: "uncertain" }, { state: "accepted", result: { ok: true } }];
  const api = createMobileTransport({
    base: "", storage: () => null,
    fetchImpl: (path, options) => {
      if (path.endsWith("/new")) {
        original = options.signal;
        return new Promise(done => { resolvePost = done; });
      }
      return ok(replies.shift() || { state: "missing" });
    },
  });
  const pending = api.post("/api/thread/new", {});
  for (let i = 0; i < 3; i++) { t.mock.timers.tick(5000); await flush(); }
  assert.equal(replies.length, 0);
  assert.equal(original.aborted, false);
  assert.equal(api.hasOutstanding(), true);
  resolvePost(ok({ threadId: "correct" }));
  assert.deepEqual(await pending, { threadId: "correct" });
});

test("a rejected receipt ends a stalled new conversation without sending again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness(path => path.endsWith("/new") ? new Promise(() => {}) : ok({ state: "rejected" }));
  const result = assert.rejects(h.api.post("/api/thread/new", {}), { code: "delivery_rejected" });
  t.mock.timers.tick(1500);
  await result;
  assert.equal(h.requests.length, 2);
  assert.equal(h.api.hasOutstanding(), false);
});

test("an early network error keeps checking a known pending creation instead of resending", async () => {
  let count = 0;
  const h = harness(() => {
    if (++count === 1) throw new TypeError("lost response");
    return ok(count < 5 ? { state: "pending" } : { state: "accepted", result: { threadId: "late" } });
  });
  assert.deepEqual(await h.api.post("/api/thread/new", {}), { threadId: "late", recovered: true });
  assert.equal(h.requests.filter(([url]) => url.endsWith("/thread/new")).length, 1);
  assert.equal(h.api.hasOutstanding(), false);
});

test("even a stuck response body and probes that ignore abort release the composer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const never = new Promise(() => {});
  const calls = [];
  const api = createMobileTransport({
    storage: () => null, base: "",
    fetchImpl: async path => {
      calls.push(path);
      return path.endsWith("/new") ? { ok: true, status: 200, text: () => never } : never;
    },
  });
  let outcome;
  const result = api.post("/api/thread/new", {}).catch(error => { outcome = error; });
  await flush();
  for (let i = 0; i < 55 && !outcome; i++) { t.mock.timers.tick(1000); await flush(); }
  assert.equal(outcome?.uncertain, true);
  await result;
  assert.ok(api.hasOutstanding(), "the unresolved receipt must remain recoverable");
  assert.equal(calls.filter(path => path.endsWith("/new")).length, 1);
  const count = calls.length;
  t.mock.timers.tick(120_000);
  await flush();
  assert.equal(calls.length, count, "the probe loop has stopped");
});

test("concurrent reconnect and resend checks share pending status without authorizing another write", async () => {
  let state = "uncertain";
  const h = harness(path => path.endsWith("/new") ? new Response("", { status: 502 }) : ok({ state }));
  const failure = await h.api.post("/api/thread/new", {}).catch(error => error);
  state = "pending";
  const [a, b] = await Promise.all([h.api.recover(assert.fail), h.api.recover(assert.fail)]);
  assert.ok(a.has(failure.clientRequestId) && b.has(failure.clientRequestId));
  assert.equal(h.requests.length, 3);
  assert.equal(h.api.hasOutstanding(), true);
});

test("unconfirmed requests survive a reload without saving prompts, crossing instances or replaying", async () => {
  const t = harness(() => { throw new TypeError("offline"); });
  await assert.rejects(t.api.post("/api/thread/new", { text: "private", images: ["secret"] }), { uncertain: true });
  assert.equal(t.requests.length, 4);
  assert.doesNotMatch([...t.storageMap.values()].join(""), /private|secret/);
  const other = harness(() => ok({ state: "accepted" }), "line2", t.storageMap);
  await other.api.recover(assert.fail);
  assert.equal(other.requests.length, 0);
  const back = harness(() => ok({ state: "accepted", result: { threadId: "restored" } }), "line1", t.storageMap);
  const found = [];
  await Promise.all([back.api.recover(x => found.push(x)), back.api.recover(assert.fail)]);
  await back.api.recover(assert.fail);
  assert.equal(found.length, 1);
  assert.equal(back.requests.length, 1);
  assert.equal(back.requests[0][0], "/i/line1/api/delivery/status");
});

test("rejected commands, rate limits and HTML responses do not turn into successful empty results", async () => {
  const t = harness(() => ok({ error: { code: "slow_down", message: "later" } }, 429));
  await assert.rejects(t.api.post("/api/turn", {}), { status: 429, code: "slow_down", message: "later" });
  assert.equal(t.requests.length, 1);
  const bad = harness(() => new Response("<title>Please pair</title>"));
  await assert.rejects(bad.api.get("/api/threads"), { code: "invalid_response" });
});

test("only a committed image reference travels over the wire while the pending UI keeps its preview", async () => {
  for (const route of ["/api/thread/new", "/api/turn", "/api/thread/queue", "/api/server-request", "/api/approval"]) {
    const t = harness(() => ok({ ok: true, threadId: "image-thread" }));
    const uploadRef = { id: "fixture", index: 1 };
    const preview = { name: "图.png", dataUrl: "data:image/png;base64,YQ==", uploadRef };
    const inline = { name: "小图.png", dataUrl: "data:image/png;base64,Yg==" };
    await t.api.post(route, { text: "图", images: [preview, inline] });
    assert.deepEqual(t.requests[0][1].images, [{ name: "图.png", uploadRef }, inline]);
    assert.ok(preview.dataUrl);
  }
});

test("a partial success response cannot discard a creation until the host identifies its thread", async () => {
  let result = { ok: true };
  const h = harness(path => path.endsWith("/new") ? ok(result) : ok({ state: "accepted", result }));
  const failure = await h.api.post("/api/thread/new", { text: "draft" }).catch(error => error);
  assert.equal(failure.uncertain, true);
  assert.equal(failure.clientRequestId, h.requests[0][1].clientRequestId);
  await h.api.recover(assert.fail);
  assert.equal(h.api.hasOutstanding(), true);
  result = { threadId: "created" };
  const receipts = [];
  await h.api.recover((receipt, id) => receipts.push([receipt.result.threadId, id]));
  assert.deepEqual(receipts, [["created", failure.clientRequestId]]);
  assert.equal(h.api.hasOutstanding(), false);
});

test("transient 502 retries only a read snapshot on the same route, bounded to two retries", async () => {
  let n = 0;
  const t = harness(() => ++n <= 2 ? new Response("Bad gateway", { status: 502 }) : ok({ thread: { id: "mine" } }));
  assert.equal((await t.api.get("/api/thread?id=mine&trace=lazy")).thread.id, "mine");
  assert.deepEqual(t.requests.map(r => r[0]), Array(3).fill("/i/line1/api/thread?id=mine&trace=lazy"));
  for (const [path, code, status, attempts] of [
    ["/api/threads", null, 502, 3], ["/api/thread/activity?id=a", null, 504, 3],
    ["/api/threads", "provider_error", 502, 1], ["/api/threads", null, 401, 1],
    ["/api/thread/file?id=a", null, 502, 1], ["/api/other", null, 503, 1],
  ]) {
    const other = harness(() => ok({ error: { code } }, status));
    await assert.rejects(other.api.get(path), { status });
    assert.equal(other.requests.length, attempts);
  }
});

test("answers and permissions use high priority, recover a dropped acknowledgement and never repeat a decision", async () => {
  for (const route of ["/api/server-request", "/api/approval"]) {
    for (const state of ["accepted", "missing", "pending", "uncertain"]) {
      const seen = [];
      const api = createMobileTransport({
        base: "/i/demo", wait: async () => {}, storage: () => null, makeId: () => "reply-id",
        fetchImpl: async (path, opt) => {
          const body = JSON.parse(opt.body);
          assert.equal(body.clientRequestId, "reply-id");
          assert.equal(opt.priority, "high");
          seen.push(path);
          if (path.endsWith(route)) return new Response("", { status: 502 });
          assert.deepEqual(body, { clientRequestId: "reply-id" });
          return ok({ state, result: { queued: true } });
        }
      });
      const result = api.post(route, { requestId: "id", requestVersion: "v1", decision: "accept" });
      if (state === "accepted") assert.deepEqual(await result, { queued: true, recovered: true });
      else await assert.rejects(result, { uncertain: true });
      assert.equal(seen[0], "/i/demo" + route);
      assert.ok(seen.length > 1 && seen.slice(1).every(path => path === "/i/demo/api/delivery/status"));
    }
  }
});

test("routing, uploads and first history reads finish even if a suspended fetch ignores abort", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const api = createMobileTransport({
    base: "/i/test", storage: () => null,
    fetchImpl: async (path, opts) => {
      calls.push({ path, signal: opts.signal, priority: opts.priority });
      if (path.endsWith("/upload")) return {ok:true, text:()=>new Promise(()=>{})};
      return new Promise(()=>{});
    },
  });
  const blocked = [
    api.get("/api/providers?view=routing"),
    api.get("/api/thread?id=codex%3Aa%3Ademo&compact=1"),
    api.post("/api/thread/upload", { files: [] }),
  ].map(p => assert.rejects(p, {code: "transport_timeout"}));
  await flush();
  assert.equal(calls[0].priority, "high");
  t.mock.timers.tick(120_001);
  await Promise.all(blocked);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(c => c.signal.aborted));
  assert.ok(!api.hasOutstanding());
});
