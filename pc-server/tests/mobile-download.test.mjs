import test from "node:test";
import assert from "node:assert/strict";
import { createFileTransfer, isThreadDownload, saveToHarmony } from "../public/mobile-download.js";

const url = "https://example.test/i/home/api/thread/file?threadId=t&path=%E8%AF%BE%E4%BB%B6.pptx&mode=raw&download=1";
const source = Buffer.from(Array.from({ length: 55000 }, (_, i) => (i * 137) % 251));
const controller = () => new AbortController();
const noWait = async () => {};
const bytes = async blob => Buffer.from(await blob.arrayBuffer());
function partial(start, end = source.length, { tag = 'W/"v1"', body = source.subarray(start, end), total = source.length } = {}) {
  return new Response(body, { status: 206, headers: {
    "content-length": String(end - start), "content-range": "bytes " + start + "-" + (end - 1) + "/" + total,
    "content-type": "application/octet-stream", ...(tag ? { etag: tag } : {}),
  } });
}
function range(opts) {
  const match = /^bytes=(\d+)-(\d+)$/.exec(opts.headers.Range);
  assert.ok(match, "the client must request a bounded byte range");
  return match.slice(1).map(Number);
}
function offset(opts) { return range(opts)[0]; }

test("a buffering gateway can return the first block independently of a large attachment", async () => {
  const ranges = [], priority = [], retries = [], total = 26 * 1024 * 1024 + 137;
  const raw = Buffer.alloc(total);
  for (let i = 0; i < raw.length; i++) raw[i] = i % 251;
  let firstProgress = 0;
  const tx = createFileTransfer(url, { wait: noWait, request: async (_, opts) => {
    const [start, end] = range(opts);
    const length = end - start + 1;
    priority.push(opts.priority);
    ranges.push([start, end]);
    if (ranges.length === 1) {
      assert.ok(length <= 65536, "do not wait for a whole file before progress");
    } else {
      assert.ok(firstProgress > 0);
      assert.equal(start, ranges.at(-2)[1] + 1 - 8192);
      assert.ok(length <= 8 * 1024 * 1024 && end < total);
    }
    return partial(start, end + 1, { body: raw.subarray(start, end + 1), total });
  } });
  const blob = await tx.receive(controller().signal, e => {
    if (!firstProgress && e.received) firstProgress = e.received;
    if (e.retry) retries.push(e.reason);
  });
  assert.equal(firstProgress, 65536);
  assert.deepEqual(retries, []);
  assert.equal(priority[0], "high");
  assert.ok(priority.slice(1).every(p => p === "auto"));
  assert.ok(ranges.length <= 12, "grow promptly on a fast link");
  assert.deepEqual(await bytes(blob), raw);
});

test("requests shrink after a stalled gateway and resume at the verified prefix", async () => {
  const raw = Buffer.alloc(1800000, 9), requests = [], reasons = [];
  let stalled = 0;
  const tx = createFileTransfer(url, { wait: noWait, headerMs: 15, request: async (_, opts) => {
    const [start, end] = range(opts);
    requests.push([start, end]);
    if (!stalled && end - start >= 256 * 1024) {
      stalled = requests.length;
      return new Promise(() => {});
    }
    return partial(start, end + 1, { body: raw.subarray(start, end + 1), total: raw.length });
  } });
  const actual = await tx.receive(controller().signal, e => { if (e.retry) reasons.push(e.reason); });
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /响应超时/);
  assert.ok(stalled > 1);
  assert.equal(requests[stalled][0], requests[stalled - 1][0]);
  assert.ok(requests[stalled][1] < requests[stalled - 1][1]);
  assert.deepEqual(await bytes(actual), raw);
});

test("a stalled reader that ignores abort cannot trap a retry or cancel", { timeout: 2500 }, async () => {
  const reasons = [];
  let tries = 0;
  const tx = createFileTransfer(url, { wait: noWait, stallMs: 15, request: async () => {
    const res = partial(0);
    if (!tries++) Object.defineProperty(res, "body", { value: { getReader: () => ({
      read: () => new Promise(() => {}), cancel: async () => {},
    }) } });
    return res;
  } });
  const blob = await tx.receive(controller().signal, e => { if (e.retry) reasons.push(e.reason); });
  assert.deepEqual(await bytes(blob), source);
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /首段.*超时/);
});

test("download route binds origin, relay PC and raw file mode", () => {
  const ok = (raw, base = "/i/home") => isThreadDownload(raw, base, "https://example.test");
  assert.ok(ok(url));
  assert.ok(ok(url.replace("/i/home", ""), ""));
  for (const bad of [url.replace("example", "evil"), url.replace("//", "//a@"), url.replace("home", "work"),
    url.replace("raw", "preview"), url.replace("download=1", ""), url.replace("threadId=t", ""),
    url.replace("file?", "file/other?"), "javascript:alert(0)", "blob:https://example.test/1"]) assert.equal(ok(bad), false);
});

test("gateway, truncated stream and stall resume at the verified overlap with one allocation per batch", async () => {
  const starts = [], retries = [];
  const dl = createFileTransfer(url, { wait: noWait, stallMs: 12, request: async (path, opts) => {
    assert.equal(path, url);
    assert.equal(opts.redirect, "manual");
    assert.equal(opts.credentials, "same-origin");
    assert.ok(!("If-Range" in opts.headers));
    const start = offset(opts);
    starts.push(start);
    if (starts.length === 1) return new Response(null, { status: 502 });
    if (starts.length === 2) return partial(0, undefined, { body: source.subarray(0, 20000) });
    if (starts.length === 3) return partial(start, undefined, { body: new ReadableStream({
      start(c) { c.enqueue(source.subarray(start, 36000)); },
    }) });
    return partial(start);
  } });
  const result = await dl.receive(controller().signal, e => { if (e.retry) retries.push(e.reason); });
  assert.deepEqual(await bytes(result), source);
  assert.deepEqual(starts, [0, 0, 20000 - 8192, 36000 - 8192]);
  assert.equal(dl.filename, "课件.pptx");
  assert.match(retries.join(" "), /502.*收全.*超时/);
});

test("strong validators use If-Range and a full HTTP 200 replaces partial data; never append it", async () => {
  let requests = 0;
  const dl = createFileTransfer(url, { wait: noWait, request: async (_, opts) => {
    if (++requests === 1) return partial(0, undefined, { tag: '"A"', body: source.subarray(0, 18000) });
    assert.equal(opts.headers["If-Range"], '"A"');
    return new Response(source, { headers: {
      etag: '"A"', "Content-Length": String(source.length),
      "Content-Disposition": "attachment; filename*=UTF-8''real%20file.pptx",
    } });
  } });
  assert.deepEqual(await bytes(await dl.receive(controller().signal)), source);
  assert.equal(dl.filename, "real file.pptx");
  assert.equal(requests, 2);
});

test("a short bounded range always makes progress, even through a proxy sending less than 8 KiB", async () => {
  let requests = 0;
  const dl = createFileTransfer(url, { request: async (_, opts) => {
    assert.ok(++requests < 60);
    const start = offset(opts);
    return partial(start, Math.min(start + 3000, source.length));
  } });
  assert.deepEqual(await bytes(await dl.receive(controller().signal)), source);
  assert.ok(requests > 12);
});

test("never splice a changed version, wrong range or mismatching overlap", async () => {
  for (const bad of [
    i => partial(i, undefined, { tag: 'W/"version-two"' }),
    i => partial(i + 1),
    i => partial(i, undefined, { total: source.length + 1 }),
    i => partial(i, undefined, { body: Buffer.alloc(source.length - i) }),
  ]) {
    let n = 0;
    const dl = createFileTransfer(url, { wait: noWait, request: async (_, opts) => {
      if (!n++) return partial(0, undefined, { body: source.subarray(0, 15200) });
      return bad(offset(opts));
    } });
    await assert.rejects(dl.receive(controller().signal), /原文件|范围|断点/);
    assert.equal(dl.received, 0);
    assert.equal(n, 2);
  }
});

test("authentication, missing files, unsafe bodies, wrong lengths and empty documents never become saved blobs", async () => {
  for (const res of [
    ...[401, 403, 404, 410, 416].map(status => new Response(null, { status })),
    new Response("", { headers: { "Content-Length": "0" } }),
    new Response("ok", { headers: { "Content-Length": "2", "Content-Type": "application/json" } }),
    new Response("ok", { headers: { "Content-Length": "2", "Content-Type": "text/html" } }),
    new Response("abc", { headers: { "Content-Length": "2" } }),
    new Response("abc", { status: 206, headers: { "content-range": "bytes 0-2/10" } }),
    new Response("abc", { status: 206 }),
    new Response("abc", { status: 206, headers: { "content-range": "bytes 0-2/3", "content-length": "30" } }),
  ]) {
    let n = 0;
    const dl = createFileTransfer(url, { wait: noWait, request: async () => { n++; return res; } });
    await assert.rejects(dl.receive(controller().signal), e => e.retry === false);
    assert.equal(n, 1);
    assert.equal(dl.received, 0);
  }
});

test("outage pauses with retained data and manual Continue does not replay a completed prefix", async () => {
  let n = 0, restored = false;
  const dl = createFileTransfer(url, { wait: noWait, request: async (_, opts) => {
    if (!n++) return partial(0, undefined, { body: source.subarray(0, 17000) });
    if (!restored) return new Response(null, { status: 503 });
    assert.equal(offset(opts), 17000 - 8192);
    return partial(offset(opts));
  } });
  await assert.rejects(dl.receive(controller().signal), /503/);
  assert.equal(n, 7);
  assert.equal(dl.received, 17000);
  restored = true;
  assert.deepEqual(await bytes(await dl.receive(controller().signal)), source);
  assert.equal(n, 8);
});

test("header stalls, cancellation during backoff and concurrent retries stay bounded", async () => {
  const c = controller();
  let count = 0;
  const dl = createFileTransfer(url, {
    request: () => { count++; return new Promise(() => {}); },
    headerMs: 6, wait: async () => { c.abort(); },
  });
  const pending = dl.receive(c.signal);
  await assert.rejects(dl.receive(c.signal), /正在下载/);
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(count, 1);
  const d = controller();
  const retry = createFileTransfer(url, { request: async () => new Response(null, { status: 429 }) });
  await assert.rejects(retry.receive(d.signal, e => { if (e.retry) d.abort(); }), { name: "AbortError" });
});

const read = async b => "data:;base64," + (await bytes(b)).toString("base64");

test("Harmony acknowledges one bounded block at a time before opening a single save picker", async () => {
  const buf = Buffer.alloc(1024 * 1024 + 9, 111);
  const chunks = [], events = [];
  let writing = false, received = 0;
  const host = { HarmonyBridge: { saveFileBlock(key, action, at, value) {
    assert.equal(writing, false);
    events.push(action);
    if (action === "start") { assert.equal(at, buf.length); assert.equal(value, "test.pptx"); return true; }
    assert.equal(at, received);
    writing = true;
    if (action === "part") {
      const data = Buffer.from(value, "base64");
      assert.ok(data.length <= 256 * 1024);
      chunks.push(data);
      received += data.length;
    } else assert.equal(received, buf.length);
    queueMicrotask(() => {
      writing = false;
      host.LoomaFileSaveAck("old", "failed", 0);
      host.LoomaFileSaveAck(key, action === "save" ? "saved" : "next", received);
    });
    return true;
  } } };
  await saveToHarmony(new Blob([buf]), "test.pptx", { host, id: "d", signal: controller().signal, read });
  assert.deepEqual(events, ["start", ...Array(5).fill("part"), "save"]);
  assert.deepEqual(Buffer.concat(chunks), buf);
  assert.equal(host.LoomaFileSaveAck, undefined);
});

test("native failure, wrong offset, lost receipt, user cancellation never report a successful export", async () => {
  for (const mode of ["deny", "wrong", "lost", "cancelled", "abort"]) {
    const c = controller(), events = [];
    const host = { HarmonyBridge: { saveFileBlock(id, action) {
      events.push(action);
      if (action === "part") {
        if (mode === "deny") return false;
        if (mode === "abort") c.abort();
        if (mode === "wrong") host.LoomaFileSaveAck(id, "next", 2);
        if (mode === "cancelled") host.LoomaFileSaveAck(id, "next", 1);
      }
      if (action === "save") host.LoomaFileSaveAck(id, "cancelled", 0);
      return true;
    } } };
    await assert.rejects(saveToHarmony(new Blob(["a"]), "a", { host, id: "new", signal: c.signal, read, timeoutMs: 10 }));
    assert.equal(events.at(-1), "cancel");
    assert.equal(events.includes("save"), mode === "cancelled");
    assert.equal(host.LoomaFileSaveAck, undefined);
  }
});
