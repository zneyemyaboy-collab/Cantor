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

test("unconfirmed requests survive a reload without saving prompts, crossing instances or replaying", async () => {
  const t = harness(() => { throw new TypeError("offline"); });
  await assert.rejects(t.api.post("/api/thread/new", { text: "private", images: ["secret"] }), { uncertain: true });
  assert.equal(t.requests.length, 4);
  assert.doesNotMatch([...t.storageMap.values()].join(""), /private|secret/);
  const other = harness(() => ok({ state: "accepted" }), "line2", t.storageMap);
  await other.api.recover(assert.fail);
  assert.equal(other.requests.length, 0);
  const back = harness(() => ok({ state: "accepted" }), "line1", t.storageMap);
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
    const t = harness(() => ok({ ok: true }));
    const uploadRef = { id: "fixture", index: 1 };
    const preview = { name: "图.png", dataUrl: "data:image/png;base64,YQ==", uploadRef };
    const inline = { name: "小图.png", dataUrl: "data:image/png;base64,Yg==" };
    await t.api.post(route, { text: "图", images: [preview, inline] });
    assert.deepEqual(t.requests[0][1].images, [{ name: "图.png", uploadRef }, inline]);
    assert.ok(preview.dataUrl);
  }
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
