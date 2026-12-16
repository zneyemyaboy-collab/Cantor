import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const src = await readFile(new URL("../public/mobile.js", import.meta.url), "utf8");
const probes = src.slice(src.indexOf("function cachedFileProbe("), src.indexOf("let viewingAlbum = null;"));

function fixture({ batch, head } = {}) {
  let now = 0;
  const calls = { batch: [], head: [] };
  const state = { fileProbeInFlight: new Map(), fileProbeCache: new Map(), batchFileProbeSupported: true };
  const origin = "https://example.invalid";
  const context = {
    state, URL, AbortController, Date: { now: () => now }, window: { location: { origin } },
    setTimeout, clearTimeout, formatAttachBytes: n => String(n),
    apiPost: async (path, body) => {
      calls.batch.push({ path, ...body });
      return batch(body);
    },
    fetch: async (url, options) => {
      calls.head.push({ url, options });
      return head(url);
    },
  };
  vm.runInNewContext(probes, context);
  function cards(n, start = 0) {
    const elements = Array.from({ length: n }, (_, i) => ({
      dataset: { probeUrl: origin + "/i/demo/api/thread/file?threadId=t&path=" + (start + i) + ".pdf" },
      isConnected: true, querySelector: () => null, classList: new Set(),
    }));
    context.hydrateAttachmentCards({ querySelectorAll: selector => selector === ".gallery" ? [] : elements });
    return elements;
  }
  return { ...context, cards, calls, advance: ms => { now += ms; },
    flush: async () => { await Promise.all(state.fileProbeInFlight.values()); } };
}

const failed = status => { throw Object.assign(new Error("offline"), { status }); };
const found = () => new Response(null, { headers: { "content-length": "1100" } });

test("a 502 remains unknown, joins simultaneous repaints and retries as a batch", async () => {
  let count = 0;
  const f = fixture({ batch: ({ paths }) => {
    if (!count++) failed(502);
    return { results: paths.map(path => ({ path, ok: true, size: 77 })) };
  } });
  const els = f.cards(25);
  f.cards(25);
  await f.flush();
  assert.equal(f.calls.batch.length, 1);
  assert.equal(f.calls.head.length, 0);
  assert.ok(els.every(e => !e.dataset.probed && !e.classList.has("is-unavailable")));
  f.advance(1999);
  f.cards(25);
  assert.equal(f.calls.batch.length, 1);
  f.advance(1);
  const recovered = f.cards(25);
  await f.flush();
  assert.equal(f.calls.batch.length, 2);
  assert.equal(f.calls.head.length, 0);
  assert.ok(recovered.every(e => e.dataset.probed && f.cachedFileProbe(e.dataset.probeUrl).ok));
  assert.equal(f.state.fileProbeInFlight.size, 0);
});

test("legacy hosts without the batch route share HEAD requests with at most three in flight", async () => {
  for (const status of [404, 405]) {
    let active = 0, peak = 0;
    const f = fixture({ batch: () => failed(status), head: async () => {
      peak = Math.max(peak, ++active);
      await new Promise(done => setImmediate(done));
      active--;
      return found();
    } });
    f.cards(11);
    const repeated = f.cards(11);
    await f.flush();
    assert.equal(peak, 3);
    assert.equal(f.calls.head.length, 11);
    assert.ok(f.calls.head.every(({ options }) => options.method === "HEAD" && options.priority === "low"));
    assert.equal(f.state.batchFileProbeSupported, false);
    assert.ok(repeated.every(e => e.dataset.probed === "1"));
    f.advance(120000);
    f.cards(2);
    await f.flush();
    assert.equal(f.calls.head.length, 13);
    assert.equal(f.calls.batch.length, 1);
  }
});

test("permanent misses back off and a successful read resets their history", async () => {
  let status = 404;
  const f = fixture({ head: () => status === 200 ? found() : new Response(null, { status }) });
  const url = "https://example.invalid/file";
  for (const delay of [15, 30, 60, 120, 240, 300, 300]) {
    const miss = await f.probeFile(url);
    assert.equal(miss.ok, false);
    f.advance(delay * 1000 - 1);
    assert.equal(f.cachedFileProbe(url), miss);
    f.advance(1);
    assert.equal(f.cachedFileProbe(url), null);
  }
  status = 200;
  assert.equal((await f.probeFile(url)).size, 1100);
  f.advance(120000);
  status = 502;
  assert.equal(await f.probeFile(url), null);
  status = 200;
  f.advance(1999);
  assert.equal(await f.probeFile(url), null);
  f.advance(1);
  assert.equal((await f.probeFile(url)).ok, true);
  assert.equal(f.calls.head.length, 10);
});

test("one render of many separate messages batches by thread in groups of at most 32", async () => {
  const f = fixture({ batch: ({paths}) => ({ results: paths.map(path => ({path, ok:true, size:10})) }) });
  const cards = [];
  for (let i = 0; i < 100; i++) cards.push(...f.cards(1, i));
  await f.flush();
  assert.deepEqual(f.calls.batch.map(c => c.paths.length), [32, 32, 32, 4]);
  assert.equal(f.calls.head.length, 0);
  assert.ok(cards.every(c => c.dataset.probed));
});

test("missing rows, malformed batches and transient errors never trigger individual probes or hide files", async () => {
  for (const reply of [{}, {results: []}, {results: [{ path: "0.pdf", status: 502, ok:false }]}]) {
    const f = fixture({batch: () => reply});
    const cards = f.cards(10);
    await f.flush();
    assert.equal(f.calls.head.length, 0);
    assert.equal(f.calls.batch.length, 1);
    assert.ok(cards.every(c => !c.dataset.probed && !c.classList.has("is-unavailable")));
  }
});
