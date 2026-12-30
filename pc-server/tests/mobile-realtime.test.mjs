import assert from "node:assert/strict";
import test from "node:test";
import { watchWeChatCapture, bindMobileRealtime, isWeChatCaptureNetworkError, recoverWeChatCaptureResult } from "../public/mobile-realtime.js";

function createHarness(backgroundEnabled) {
  let time = 0;
  let nextTimer = 0;
  const timers = new Map();
  const created = [];
  const states = [];
  const notices = [];
  const syncs = [];
  const syncOptions = [];
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  let health = null;
  let probes = 0;

  const control = bindMobileRealtime({
    document,
    window,
    backgroundEnabled,
    now: () => time,
    setTimer: (fn, delay) => {
      const id = ++nextTimer;
      timers.set(id, { fn, at: time + delay });
      return id;
    },
    clearTimer: (id) => timers.delete(id),
    connect: () => {
      const source = Object.assign(new EventTarget(), {
        closed: false,
        close() { this.closed = true; },
        emit(name, body) {
          this.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(body) }));
        },
      });
      created.push(source);
      return source;
    },
    probe: async () => {
      probes++;
      return health;
    },
    bindEvents: (listen) => {
      listen("ready");
      listen("provider_event");
    },
    onState: (state) => states.push(state),
    onOffline: () => notices.push(time),
    onSync: (options = {}) => { syncs.push(time); syncOptions.push(options); },
  });

  return {
    created, states, notices, syncs, syncOptions, document, window, flush, control,
    setHealth: (result) => { health = result; },
    get probes() { return probes; },
    async advance(ms) {
      const end = time + ms;
      for (;;) {
        const next = [...timers].filter(([, timer]) => timer.at <= end)
          .sort(([, a], [, b]) => a.at - b.at)[0];
        if (!next) break;
        const [id, timer] = next;
        time = timer.at;
        timers.delete(id);
        timer.fn();
        await flush();
      }
      time = end;
    },
  };
}

test("a failed foreground probe cannot strand a stream lost while the phone was asleep", async () => {
  for (const loss of ["error", "host_offline", "offline", "retry-before-hide"]) {
    const t = createHarness();
    t.created[0].emit("ready", { bootId: "A" });
    if (loss === "retry-before-hide") t.created[0].emit("error");
    t.document.visibilityState = "hidden";
    t.document.dispatchEvent(new Event("visibilitychange"));
    if (loss === "offline") t.window.dispatchEvent(new Event("offline"));
    else if (loss !== "retry-before-hide") t.created[0].emit(loss);
    await t.advance(30_000);
    assert.equal(t.created.length, 1);
    assert.equal(t.probes, 0);
    t.document.visibilityState = "visible";
    t.document.dispatchEvent(new Event("visibilitychange"));
    await t.flush();
    assert.equal(t.probes, 1);
    await t.advance(500);
    assert.equal(t.probes, 1, "background time must not cause immediate repeated probes");
    assert.equal(t.notices.length, 0);
    t.setHealth({ bootId: "A" });
    await t.advance(2_000);
    assert.equal(t.created.length, 2, loss);
    t.created[1].emit("ready", { bootId: "A" });
    await t.advance(12_000);
    assert.equal(t.created.length, 2);
    assert.equal(t.states.at(-1), "online");
    assert.equal(t.notices.length, 0);
  }
});

test("native background notifications restore a broken stream with backoff and no foreground warnings", async () => {
  let allowed=true;
  const t=createHarness(()=>allowed);
  t.created[0].emit("ready",{bootId:"one"});
  t.document.visibilityState="hidden";
  t.document.dispatchEvent(new Event("visibilitychange"));
  t.created[0].emit("error");
  t.window.dispatchEvent(new Event("online"));
  await t.advance(4999);
  assert.equal(t.created.length,1);
  await t.advance(1);
  assert.equal(t.created.length,2);
  t.created[1].emit("error");
  await t.advance(9999);
  assert.equal(t.created.length,2);
  await t.advance(1);
  assert.equal(t.created.length,3);
  t.created[2].emit("ready",{bootId:"one"});
  assert.equal(t.states.at(-1),"online");
  assert.equal(t.probes,0);
  assert.deepEqual(t.notices,[]);
  t.created[2].emit("error");
  allowed=false;
  await t.advance(60000);
  assert.equal(t.created.length,3);
});

test("native background skips retries offline, reconnects on the online event, and drops stale events", async () => {
  const t=createHarness(()=>true);
  t.created[0].emit("ready",{bootId:"one"});
  t.window.navigator={onLine:false};
  t.document.visibilityState="hidden";
  t.document.dispatchEvent(new Event("visibilitychange"));
  t.window.dispatchEvent(new Event("offline"));
  await t.advance(60000);
  assert.equal(t.created.length,1);
  t.window.navigator.onLine=true;
  t.window.dispatchEvent(new Event("online"));
  await t.advance(5001);
  assert.equal(t.created.length,2);
  t.created[0].emit("ready",{bootId:"old"});
  assert.equal(t.states.at(-1),"reconnecting");
  t.created[1].emit("ready",{bootId:"one"});
  assert.equal(t.states.at(-1),"online");
  assert.deepEqual(t.notices,[]);
});

test("one failed foreground HTTP check does not tear down a recently active stream", async () => {
  const t = createHarness();
  t.created[0].emit("ready", { bootId: "A", heartbeatMs: 10_000 });
  await t.advance(4_000);
  t.window.dispatchEvent(new Event("pageshow"));
  await t.flush();
  assert.equal(t.created[0].closed, false);
  assert.equal(t.states.at(-1), "online");
  await t.advance(21_000);
  assert.equal(t.created[0].closed, true, "a genuinely silent stream still times out");
});

test("a network change during the HTTP fallback probe cannot stop later checks", async () => {
  const t = createHarness();
  let finish;
  t.created[0].emit("ready", { bootId: "A" });
  t.created[0].emit("error");
  t.setHealth(new Promise(resolve => { finish = resolve; }));
  await t.advance(12_000);
  t.window.dispatchEvent(new Event("offline"));
  t.setHealth({ bootId: "A" });
  finish(null);
  await t.advance(12_000);
  assert.equal(t.notices.length, 0);
  assert.equal(t.syncOptions.at(-1)?.httpOnly, true);
});

test("a replacement stream announces a new server boot exactly once", async () => {
  const t = createHarness();
  t.created[0].emit("ready", { bootId: "A" });
  t.created[0].emit("host_offline");
  await t.advance(1_000);
  t.created[1].emit("ready", { bootId: "B" });
  t.created[0].emit("ready", { bootId: "A" });
  t.created[1].emit("ping", { bootId: "B" });
  t.created[1].emit("error");
  await t.advance(1_000);
  t.created[2].emit("ready", { bootId: "B" });
  assert.deepEqual(t.syncOptions.map(o => Boolean(o.restarted)), [true, false]);
});

test("a stale probe from a previous outage cannot create duplicate fallback polling", async () => {
  const t = createHarness();
  let finish;
  t.created[0].emit("ready", { bootId: "A" });
  t.created[0].emit("error");
  t.setHealth(new Promise(resolve => { finish = resolve; }));
  await t.advance(12_000);
  t.created[1].emit("ready", { bootId: "A" });
  t.created[1].emit("error");
  t.setHealth({ bootId: "A" });
  finish(null);
  await t.flush();
  await t.advance(24_000);
  assert.equal(t.syncOptions.filter(o => o.httpOnly).length, 2);
  assert.equal(t.notices.length, 0);
});

test("repeated foreground signals preserve a pending handshake and stalled handshakes retry", async () => {
  const t = createHarness();
  t.created[0].emit("ready", { bootId: "A" });
  t.created[0].emit("error");
  t.setHealth({ bootId: "B" });
  await t.advance(1_000);
  for (let i = 0; i < 4; i++) {
    await t.advance(1_500);
    t.window.dispatchEvent(new Event("online"));
    await t.flush();
    await t.control.resume();
  }
  assert.equal(t.created.length, 2);
  await t.advance(6_000);
  assert.equal(t.created[1].closed, true);
  await t.advance(2_000);
  assert.equal(t.created.length, 3);
  t.created[2].emit("ready", { bootId: "B" });
  assert.equal(t.states.at(-1), "online");
  assert.equal(t.notices.length, 0);
});

test("manual reconnect coalesces taps and leaves a healthy stream alone", async () => {
  const t = createHarness();
  t.created[0].emit("ready", { bootId: "A" });
  t.setHealth({ bootId: "A" });
  await Promise.all([t.control.resume(), t.control.resume(), t.control.resume()]);
  assert.equal(t.probes, 1);
  assert.equal(t.created.length, 1);
  assert.equal(t.syncs.length, 1);
  t.created[0].emit("error");
  await t.control.resume();
  assert.equal(t.created.length, 2);
  t.created[1].emit("ready", { bootId: "A" });
  await t.advance(1500);
  assert.equal(t.created.length, 2);
  assert.equal(t.states.at(-1), "online");
});

test("SSE activity extends the 35 s watchdog and a stale stream is replaced", async () => {
  const t = createHarness();
  const first = t.created[0];
  first.emit("ready", { bootId: "A" });
  await t.advance(15_000);
  first.emit("ping", { bootId: "A" });
  await t.advance(30_000);
  first.emit("provider_event", {});
  await t.advance(34_999);
  assert.equal(first.closed, false);
  await t.advance(1);
  assert.equal(first.closed, true);
  assert.equal(t.states.at(-1), "reconnecting");
  await t.advance(1_000);
  assert.equal(t.created.length, 2);
  first.emit("ready", { bootId: "old" });
  assert.equal(t.states.at(-1), "reconnecting");
  t.created[1].emit("ready", { bootId: "B" });
  assert.equal(t.states.at(-1), "online");
  assert.equal(t.syncs.length, 1);
});

test("SSE retries at 1, 2, 4, 8 and no more than 15 seconds", async () => {
  const t = createHarness();
  for (const delay of [1_000, 2_000, 4_000, 8_000, 15_000, 15_000]) {
    const count = t.created.length;
    t.created.at(-1).emit("error");
    await t.advance(delay - 1);
    assert.equal(t.created.length, count);
    await t.advance(1);
    assert.equal(t.created.length, count + 1);
  }
  assert.equal(t.notices.length, 1);
  assert.equal(t.notices[0], 12_000);
});

test("visibilitychange, online and pageshow probe health with foreground boot changes", async () => {
  const t = createHarness();
  t.created[0].emit("ready", { bootId: "A" });
  t.document.visibilityState = "hidden";
  t.document.dispatchEvent(new Event("visibilitychange"));
  await t.flush();
  assert.equal(t.probes, 0);
  t.document.visibilityState = "visible";
  t.setHealth({ bootId: "B" });
  t.document.dispatchEvent(new Event("visibilitychange"));
  t.window.dispatchEvent(new Event("pageshow"));
  await t.flush();
  assert.equal(t.probes, 1);
  assert.equal(t.created[0].closed, true);
  t.created[1].emit("ready", { bootId: "B" });
  t.window.dispatchEvent(new Event("online"));
  await t.flush();
  assert.equal(t.probes, 2);
  assert.equal(t.created.length, 2);
  assert.equal(t.syncs.length, 2);
});

test("relay host_offline gets a grace period and healthy HTTP clears an extended outage", async () => {
  const t = createHarness();
  t.created[0].emit("ready", { bootId: "A" });
  t.created[0].emit("host_offline");
  await t.advance(4_000);
  t.created.at(-1).emit("ready", { bootId: "B" });
  await t.advance(12_000);
  assert.equal(t.notices.length, 0);
  assert.equal(t.states.at(-1), "online");

  t.created.at(-1).emit("error");
  await t.advance(11_999);
  assert.equal(t.notices.length, 0);
  await t.advance(1);
  assert.equal(t.states.at(-1), "error");
  assert.equal(t.notices.length, 1);
  t.setHealth({ bootId: "C" });
  await t.advance(12_000);
  assert.equal(t.states.at(-1), "reconnecting");
  assert.equal(t.syncs.length, 2);
  assert.equal(t.notices.length, 1);
});

test("isWeChatCaptureNetworkError classifies transient network/gateway errors without swallowing 4xx", () => {
  assert.equal(isWeChatCaptureNetworkError(new TypeError("Failed to fetch")), true);
  assert.equal(isWeChatCaptureNetworkError(Object.assign(new Error("HTTP 504"), { status: 504 })), true);
  assert.equal(isWeChatCaptureNetworkError(Object.assign(new Error("HTTP 530"), { status: 530 })), true);
  assert.equal(isWeChatCaptureNetworkError(Object.assign(new Error("电脑已锁屏"), { status: 400 })), false);
  assert.equal(isWeChatCaptureNetworkError(Object.assign(new Error("Not Found"), { status: 404 })), false);
  assert.equal(isWeChatCaptureNetworkError(Object.assign(new Error("Unauthorized"), { status: 401 })), false);
});

test("recoverWeChatCaptureResult polls past transient errors and recovers newly completed PC batch", async () => {
  let nowMs = 10_000;
  let calls = 0;
  const responses = [
    () => { throw new TypeError("Failed to fetch"); },
    () => ({ ok: true, config: {}, items: [{ id: "wx_old", createdAtMs: 5_000, text: "旧内容" }] }),
    () => ({
      ok: true,
      config: { unreadCount: 0 },
      items: [
        { id: "wx_new", createdAtMs: 12_000, text: "新客户需求", files: [{ name: "a.png" }] },
        { id: "wx_old", createdAtMs: 5_000, text: "旧内容" },
      ],
    }),
  ];
  const result = await recoverWeChatCaptureResult({
    baselineId: "wx_old",
    baselineCreatedAtMs: 5_000,
    maxWaitMs: 20_000,
    intervalMs: 2_000,
    now: () => nowMs,
    sleep: async (ms) => { nowMs += ms; },
    fetchInbox: async () => responses[calls++](),
  });
  assert.equal(result.recovered, true);
  assert.equal(result.attempts, 3);
  assert.equal(result.res.id, "wx_new");
  assert.equal(result.res.text, "新客户需求");
  assert.equal(result.res.files.length, 1);
  assert.equal(result.res.items.length, 2);
});

test("recoverWeChatCaptureResult returns recovered=false on timeout without returning stale baseline", async () => {
  let nowMs = 10_000;
  const result = await recoverWeChatCaptureResult({
    baselineId: "wx_old",
    baselineCreatedAtMs: 5_000,
    maxWaitMs: 4_000,
    intervalMs: 2_000,
    now: () => nowMs,
    sleep: async (ms) => { nowMs += ms; },
    fetchInbox: async () => ({ ok: true, config: {}, items: [{ id: "wx_old", createdAtMs: 5_000, text: "旧内容" }] }),
  });
  assert.equal(result.recovered, false);
  assert.equal(result.attempts, 3);
});

test("20 cycles each of explicit and silent loss ignore old streams and resume the next event", async () => {
  const t = createHarness();
  t.setHealth({ bootId: "mobile" });
  t.created[0].emit("ready", { bootId: "mobile" });
  for (let cycle = 0; cycle < 20; cycle++) {
    for (const silent of [false, true]) {
      const before = t.created.length;
      const old = t.created.at(-1);
      if (silent) await t.advance(35_000);
      else old.emit(cycle % 2 ? "host_offline" : "error");
      assert.equal(old.closed, true);
      await t.advance(999);
      assert.equal(t.created.length, before);
      await t.advance(1);
      assert.equal(t.created.length, before + 1);
      old.emit("ready", { bootId: "late" });
      assert.equal(t.states.at(-1), "reconnecting");
      t.created.at(-1).emit("ready", { bootId: "mobile" });
      old.emit("error");
      t.created.at(-1).emit("provider_event", { cycle, silent });
      assert.equal(t.states.at(-1), "online");
    }
  }
  assert.equal(t.syncs.length, 40);
  assert.equal(t.notices.length, 0);
});

test("a stale foreground probe cannot close a stream that just delivered a fresh event", async () => {
  const t = createHarness();
  let finish;
  t.created[0].emit("ready", { bootId: "A" });
  t.setHealth(new Promise(done => { finish = done; }));
  t.window.dispatchEvent(new Event("pageshow"));
  await t.flush();
  t.created[0].emit("ping", { bootId: "A" });
  finish(null);
  await t.flush();
  assert.equal(t.created[0].closed, false);
  assert.equal(t.states.at(-1), "online");
});

test("healthy HTTP keeps data fresh during a stream outage without spurious offline warnings", async () => {
  const t = createHarness();
  t.setHealth({ bootId: "A" });
  t.created[0].emit("ready", { bootId: "A" });
  t.created[0].emit("error");
  await t.advance(24_000);
  assert.equal(t.syncs.length, 2);
  assert.equal(t.notices.length, 0);
  t.created.at(-1).emit("ready", { bootId: "A" });
  await t.advance(13_000);
  assert.equal(t.syncs.length, 3);
});

test("mobile network transitions replace silent old streams, including hidden offline/online", async () => {
  const t = createHarness();
  t.setHealth({ bootId: "A" });
  t.created[0].emit("ready", { bootId: "A" });
  for (let i = 0; i < 20; ++i) {
    await t.advance(3_000);
    const old = t.created.at(-1);
    if (i % 2) {
      t.document.visibilityState = "hidden";
      t.document.dispatchEvent(new Event("visibilitychange"));
      t.window.dispatchEvent(new Event("offline"));
      t.window.dispatchEvent(new Event("online"));
      t.document.visibilityState = "visible";
      t.document.dispatchEvent(new Event("visibilitychange"));
    } else {
      t.window.dispatchEvent(new Event("online"));
    }
    await t.flush();
    assert.equal(old.closed, true);
    assert.equal(t.created.length, i + 2);
    t.created.at(-1).emit("ready", { bootId: "A" });
    assert.equal(t.states.at(-1), "online");
  }
  assert.equal(t.notices.length, 0);
});

test("capture recovery refuses old or unrelated items and locates the exact completed batch", async () => {
  const items = [{ id: "wx_other", text: "earlier", captureRequestId: "other" },
    { id: "wx_new", text: "just captured", captureRequestId: "mine" }];
  const opts = { maxWaitMs: 0, fetchInbox: async () => ({ items }) };
  assert.equal((await recoverWeChatCaptureResult(opts)).recovered, false);
  assert.equal((await recoverWeChatCaptureResult({ ...opts, captureRequestId: "no-such" })).recovered, false);
  const res = await recoverWeChatCaptureResult({ ...opts, captureRequestId: "mine" });
  assert.equal(res.res.id, "wx_new");
});

test("exact WeChat receipt takes precedence over history, including explicit failures", async () => {
  for (const ok of [false, true]) {
    const mine = { ok, captureRequestId: "mine", text: ok ? "new" : "", warning: ok ? "" : "not complete" };
    let n = 0;
    const outcome = await recoverWeChatCaptureResult({
      captureRequestId: "mine", now: () => n, sleep: async () => {}, maxWaitMs: 3,
      fetchInbox: async () => ({items: [{ id:"other", captureRequestId:"peer", text:"unrelated" }],
        captureResult: ++n === 1 ? {captureRequestId:"mine", pending:true} : n === 2 ? {...mine, captureRequestId:"peer"} : mine }),
    });
    assert.equal(outcome.attempts, 3);
    assert.equal(outcome.res.ok, ok);
    assert.equal(outcome.res.text, mine.text);
    assert.equal(outcome.res.warning, mine.warning);
  }
});

test("recoverWeChatCaptureResult forwards live activeProgress snapshots during long downloads", async () => {
  let n = 0;
  const seen = [];
  const outcome = await recoverWeChatCaptureResult({
    captureRequestId: "mine",
    now: () => n,
    sleep: async () => {},
    maxWaitMs: 5,
    onProgress: (p) => seen.push(p),
    fetchInbox: async () => {
      n += 1;
      if (n === 1) {
        return {
          items: [],
          captureResult: { captureRequestId: "mine", pending: true },
          activeProgress: { active: true, captureRequestId: "mine", pct: 68, stage: "downloading", filePct: 42, label: "下载 素材.pptx · 42%" },
        };
      }
      if (n === 2) {
        return {
          items: [],
          captureResult: { captureRequestId: "mine", pending: true },
          activeProgress: { active: true, captureRequestId: "other", pct: 90, label: "ignore other request" },
        };
      }
      return {
        items: [{ id: "wx_1", captureRequestId: "mine", text: "完成", ok: true }],
        captureResult: { id: "wx_1", captureRequestId: "mine", text: "完成", ok: true },
      };
    },
  });
  assert.equal(outcome.recovered, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].filePct, 42);
  assert.equal(seen[0].stage, "downloading");
});

test("10 s heartbeats allow a 25 s watchdog and an older boot restores 35 s", async () => {
  const t = createHarness();
  const first = t.created[0];
  first.emit("ready", { bootId: "A", heartbeatMs: 10_000 });
  await t.advance(10_000);
  first.emit("ping", { bootId: "A" });
  assert.equal(t.probes, 0);
  await t.advance(24_999);
  assert.equal(first.closed, false);
  await t.advance(1);
  assert.equal(first.closed, true);
  await t.advance(1_000);
  t.created[1].emit("ready", { bootId: "B" });
  await t.advance(34_999);
  assert.equal(t.created[1].closed, false);
  await t.advance(1);
  assert.equal(t.created[1].closed, true);
});

test("a missed ping checks for a changed boot without dropping a healthy or slow stream", async () => {
  for (const [interval, delay] of [[undefined, 18_000], [10_000, 13_000]]) {
    const t = createHarness();
    const first = t.created[0];
    first.emit("ready", { bootId: "A", heartbeatMs: interval });
    t.setHealth({ bootId: "A" });
    await t.advance(delay);
    assert.equal(t.probes, 1);
    assert.equal(first.closed, false);
    first.emit("ping", { bootId: "A" });
    t.setHealth({ bootId: "B" });
    await t.advance(delay - 1);
    assert.equal(first.closed, false);
    await t.advance(1);
    assert.equal(first.closed, true);
    t.created[1].emit("ready", { bootId: "B" });
    assert.equal(t.syncs.length, 1);
    assert.equal(t.notices.length, 0);
  }
});

test("late missed-ping probes cannot override a live event or a newer connection", async () => {
  const t = createHarness();
  const first = t.created[0];
  first.emit("ready", { bootId: "A" });
  let finish;
  t.setHealth(new Promise((resolve) => { finish = resolve; }));
  await t.advance(18_000);
  first.emit("provider_event", {});
  finish({ bootId: "B" });
  await t.flush();
  assert.equal(first.closed, false);
  assert.equal(t.created.length, 1);
  assert.equal(t.states.at(-1), "online");
});

function captureHarness(reply, send) {
  let now = 100000, next, writes = 0, reads = 0;
  const progress = [];
  const late = Promise.withResolvers();
  const result = watchWeChatCapture({
    captureRequestId: "mine", send: () => { writes++; return send ? send() : late.promise; },
    fetchInbox: () => reply(++reads), onProgress: p => progress.push(p.pct),
    now: () => now,
    setTimer(fn,delay) { next = { fn, delay }; return next; },
    clearTimer(timer) { if (next === timer) next = undefined; },
  });
  return { result, late, progress, writes: () => writes, reads: () => reads, async tick(ms) {
    await new Promise(r => setImmediate(r));
    if (!next) return;
    const timer = next;
    next = undefined;
    now += ms ?? timer.delay;
    await timer.fn();
  }};
}

test("a stalled capture cannot sit indefinitely at startup or publish unrelated history", async () => {
  const h = captureHarness(() => ({
    activeProgress:{active:true,captureRequestId:"mine",pct:6},
    captureResult:{captureRequestId:"mine",pending:true},
    items:[{captureRequestId:"other",id:"old"}],
  }));
  const failure = assert.rejects(h.result,/启动超时/);
  await h.tick(6000);
  await h.tick(25000);
  await failure;
  h.late.resolve({ok:true,captureRequestId:"mine"});
  await h.tick(30000);
  assert.equal(h.writes(),1);
  assert.equal(h.reads(),2);
});

test("a dead worker with a pending receipt but no stage releases the mobile button",async()=>{
  const h=captureHarness(()=>({captureResult:{captureRequestId:"mine",pending:true}}));
  const failure=assert.rejects(h.result,/尚未完成/);
  await h.tick(31000);
  await failure;
  assert.equal(h.writes(),1);
});

test("repeating the same navigation snapshot does not keep the capture button busy", async () => {
  const h = captureHarness(() => ({
    activeProgress: { active: true, captureRequestId: "mine", pct: 26, at: 1234 },
    captureResult: { captureRequestId: "mine", pending: true },
  }));
  const failure = assert.rejects(h.result, {isRecoveredTimeout:true,message:/定位微信/});
  await h.tick(5_000);
  await h.tick(29_999);
  await h.tick(1);
  await failure;
  h.late.resolve({ok:true,captureRequestId:"mine"});
  await h.tick(10_000);
  assert.equal(h.writes(),1);
  assert.equal(h.reads(),3);
});

test("a 26% file download and a navigation stage change are separate from stalled startup", async () => {
  const h = captureHarness(n => n <= 4 ? {
    activeProgress: {active:true, captureRequestId:"mine", pct:n===1?25:26, ...(n>=3?{stage:"downloading"}:{})},
    captureResult: {captureRequestId:"mine",pending:true},
  } : {captureResult:{captureRequestId:"mine",ok:true,text:"完成"}});
  await h.tick(5_000);
  await h.tick(18_000);
  await h.tick(24_000);
  await h.tick(80_000);
  await h.tick(5_000);
  assert.equal((await h.result).res.text,"完成");
  assert.equal(h.writes(),1);
});

test("a real download can outlast startup and an unreturned POST is recovered by exact receipt",async()=>{
  const h=captureHarness(n=> n<3 ? {
    activeProgress:{active:true,captureRequestId:"mine",pct:65,stage:"downloading"},
    captureResult:{captureRequestId:"mine",pending:true}
  } : {captureResult:{captureRequestId:"mine",ok:true,text:"完成"}});
  await h.tick(8000);await h.tick(80000);await h.tick(10000);
  const result=await h.result;
  assert.equal(result.res.text,"完成");
  assert.equal(result.recovered,true);
  assert.equal(h.writes(),1);
  assert.deepEqual(h.progress,[65,65]);
});

test("no status traffic on a fast response and no replay after a dropped response",async()=>{
  const fast=captureHarness(()=>assert.fail("no polling"),()=>({ok:true}));
  assert.deepEqual(await fast.result,{res:{ok:true},recovered:false});
  await fast.tick();
  assert.equal(fast.reads(),0);
  const h=captureHarness(()=>({captureResult:{captureRequestId:"mine",ok:false,warning:"终止"}}),
    ()=>Promise.reject(new TypeError("Failed to fetch")));
  await h.tick();
  assert.equal((await h.result).res.warning,"终止");
  assert.equal(h.writes(),1);
});
