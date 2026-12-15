import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const ets = new URL("../../harmony-app/entry/src/main/ets/", import.meta.url);
const index = await readFile(new URL("pages/Index.ets", ets), "utf8");
const health = await readFile(new URL("model/LineHealth.ets", ets), "utf8");

// Execute the ArkTS line coordinator with synthetic lifecycle and HTTP callbacks.
// Only the method declaration carries ArkTS types.
function harness() {
  const start = index.indexOf("private async checkActiveLine(");
  const body = start < 0 ? "" : index.slice(start).match(/\{([\s\S]*?)\n  \}/)?.[1];
  assert.ok(body);
  const ctx = {
    probeLine: async () => ({ lineId: "pc", latencyMs: 10 }),
    findHealthyAlternate: async () => null,
  };
  const check = vm.runInNewContext("(async function check(epoch) {" + body + "})", ctx);
  const delays = [];
  const app = {
    activeProfile: { id: "primary" }, lineCheckEpoch: 0, linePageVisible: true, lineFailures: 0,
    lineRecoveryAttempted: false, lineNavigationFailed: false, isLoading: false,
    lineRecoveryDelayMs: 1000, lineLatencyMs: -1, reloads: 0, profiles: [],
    store: { getLineId: () => "pc", rememberLineId() {}, setActiveProfile() {} },
    reloadCurrent() { this.reloads++; },
    scheduleLineCheck(delay) { delays.push(delay); },
    showTip() {},
  };
  return { app, ctx, delays, run: () => check.call(app, app.lineCheckEpoch) };
}

test("Harmony continues monitoring after a successful network check reloads a failed page", async () => {
  const { app, delays, run } = harness();
  for (let n = 1; n <= 20; n++) {
    app.lineNavigationFailed = true;
    await run();
    assert.equal(app.reloads, n);
    assert.equal(delays.length, n * 2 - 1);
    assert.ok(delays.at(-1) >= 1000 && delays.at(-1) <= 15000);
    app.lineNavigationFailed = false;
    await run();
    assert.equal(delays.length, n * 2);
  }
});

test("Harmony never treats a missing or foreign identity as the previously paired PC", async () => {
  for (const lineId of ["", "someone-else"]) {
    const { app, ctx, run } = harness();
    ctx.probeLine = async () => ({ lineId, latencyMs: 2 });
    await run();
    assert.equal(app.lineLatencyMs, -1);
    assert.equal(app.lineFailures, 1);
  }
});

test("Harmony ignores a delayed probe and a delayed failover after the user leaves", async () => {
  const { app, ctx, run, delays } = harness();
  ctx.probeLine = async () => { app.lineCheckEpoch++; return { lineId: "pc" }; };
  await run();
  assert.equal(delays.length, 0);
  app.lineFailures = 1;
  ctx.probeLine = async () => null;
  ctx.findHealthyAlternate = async () => { app.lineCheckEpoch++; return { profile: { id: "backup" } }; };
  await run();
  assert.equal(delays.length, 0);
  assert.equal(app.activeProfile.id, "primary");
});

test("Harmony automatic failover requires a known machine, prefers LAN and excludes unpaired alternatives", async () => {
  const src = health.slice(health.indexOf("export async function findHealthyAlternate"));
  const body = src.slice(src.indexOf("{")+1, src.lastIndexOf("}")).replace(/: ConnectionProfile\b|: LineHealth \| null\b/g, "");
  const profiles = [{ id: "home" }, { id: "lan", kind: "lan" }, { id: "other" }, { id: "auth" }];
  const fn = vm.runInNewContext("(async function alternate(profiles, current, lineId) {" + body + "})", {
    priority: p => p.kind === "lan" ? 0 : 1,
    probeLine: async p => ({ lineId: p.id === "other" ? "elsewhere" : "pc", profile: { ...p, pairUrl: "" },
      latencyMs: p.id === "auth" ? 1 : 20, authRequired: p.id === "auth" }),
  });
  assert.equal((await fn(profiles, profiles[0], "pc")).profile.id, "lan");
  assert.equal(await fn(profiles.slice(2), profiles[0], "pc"), null);
  assert.equal(await fn(profiles, profiles[0], ""), null);
});

test("Harmony keeps two PCs on one relay separate across pairing, re-pairing and late page callbacks", async () => {
  const { stripTypeScriptTypes } = await import("node:module");
  const source = await readFile(new URL("model/ConnectionStore.ets", ets), "utf8");
  const code = stripTypeScriptTypes(source.replace(/^import .+$/gm, "").replace(/^export /gm, ""));
  const context = vm.createContext({});
  const { ConnectionStore, profileBase, matchesProfile, parseEndpointUrl } = vm.runInContext(
    code + "\n;({ ConnectionStore, profileBase, matchesProfile, parseEndpointUrl })", context);
  const db = new Map();
  const store = new ConnectionStore();
  store.pref = { getSync: (k, v) => db.get(k) ?? v, putSync: (k, v) => db.set(k, v), flush: async () => {} };
  const root = "https://relay.example.test";
  const direct = store.upsertFromInput(root + "/connect/fixture");
  const first = store.upsertFromInput(root + "/connect/line-a/fixture?view=mobile");
  const second = store.upsertFromInput(root + "/connect/line-b/fixture");
  const repeat = store.upsertFromInput(root + "/connect/line-a/different");
  assert.equal(store.loadProfiles().length, 3);
  assert.notEqual(first.id, second.id);
  assert.equal(first.id, repeat.id);
  assert.equal(profileBase(first), root + "/i/line-a");
  assert.equal(profileBase(second), root + "/i/line-b");
  assert.equal(profileBase(direct), root);
  assert.equal(matchesProfile(first, root + "/i/line-a/m"), true);
  assert.equal(matchesProfile(first, root + "/i/line-b/m"), false);
  assert.equal(matchesProfile(first, root + "/m"), false);
  assert.equal(matchesProfile(first, "https://other.example.test/i/line-a/m"), false);
  assert.equal(matchesProfile(first, root + ":443/i/line-a/m"), true);
  assert.equal(matchesProfile(first, root + ":444/i/line-a/m"), false);
  assert.equal(parseEndpointUrl("192.168.1.2:43310").origin, "http://192.168.1.2:43310");
  assert.equal(parseEndpointUrl("example.test/m").origin, "https://example.test");
  assert.equal(parseEndpointUrl("https://user@example.test/").valid, false);
  assert.equal(parseEndpointUrl("file:///example").valid, false);
  assert.equal(parseEndpointUrl("https://example.test:65536/").valid, false);
});

test("Harmony health probe uses only the selected relay path, no redirects, and releases each session", async () => {
  const { stripTypeScriptTypes } = await import("node:module");
  const script = stripTypeScriptTypes(health.replace(/^import .+$/gm, "").replace(/^export /gm, ""));
  const calls = [];
  let closed = 0;
  const endpoint = "https://relay.example.test/i/demo/health?lite=1";
  const profile = { id: "a", origin: "https://relay.example.test", pairUrl: "https://relay.example.test/connect/demo/fixture" };
  const probe = vm.runInNewContext(script + "\n; probeLine", {
    profileBase: p => p.origin + "/i/demo",
    webview: { WebCookieManager: { fetchCookieSync: u => { assert.equal(u, endpoint); return "fixture"; } } },
    rcp: { createSession: options => {
      assert.equal(options.requestConfiguration.transfer.autoRedirect, false);
      return {
        async get(url) {
          calls.push(url);
          return { statusCode: 200, toString: () => JSON.stringify({ ok: true, service: "agent-control", lineId: "pc" }) };
        },
        close() { closed++; },
      };
    }},
  });
  for (let i = 0; i < 20; i++) assert.equal((await probe(profile))?.lineId, "pc");
  assert.equal(closed, 20);
  assert.equal(calls.length, 20);
  assert.ok(calls.every(u => u === endpoint));
});

test("Harmony accepts web palette colors as a set and supports older paired pages", async () => {
  const source = await readFile(new URL("model/LinePalette.ets", ets), "utf8");
  const code = source.replace(/\bexport /g, "").replace(/: (?:string|number|boolean)\b/g, "");
  const { LinePalette, lineTitle, lineDescription } = vm.runInNewContext(code + "\n;({LinePalette,lineTitle,lineDescription})");
  const dark = new LinePalette(true, "#171816,#222320,#2B2C29,#30312E,#2DD4BF,#091A18");
  assert.equal(dark.accent, "#2DD4BF");
  assert.equal(dark.accentText, "#091A18");
  const light = new LinePalette(false, "#FAF9F5,#FFFFFF,#F3F2ED,#E9E8E2,#abcd41,#141413");
  assert.equal(light.accent, "#abcd41");
  assert.notEqual(light.muted, dark.muted);
  for (const bad of ["", "transparent", "#171816,#222320,#2B2C29,#30312E,#2DD4BF,#zzzzzz"]) {
    assert.equal(new LinePalette(false, bad).accent, "#B94D23");
  }
  assert.equal(lineTitle("https://example.invalid:1234/path?value=hidden"), "example.invalid:1234");
  assert.equal(lineTitle("http://[::1]:8030"), "[::1]:8030");
  assert.equal(lineDescription("中继", "https://example.invalid", "中继 · example.invalid · abc123", 1695),
    "中继 · abc123 · HTTPS · 1695 ms");
  assert.equal(lineDescription("局域网", "http://example.invalid", "", -1), "局域网 · HTTP");
  assert.match(index, /'syncTheme',\s*'syncPalette'/);
  const manager = index.slice(index.indexOf("  ConnectionManagerModal() {"));
  assert.doesNotMatch(manager, /#E08B6C|\.maxHeight\(220\)|maxHeight: 220/);
  assert.match(manager, /Text\(lineTitle\(item\.origin\)\)[\s\S]*?\.width\('100%'\)[\s\S]*?\.maxLines\(2\)/);
  assert.match(manager, /Text\('当前'\)[\s\S]*?\.backgroundColor\(this\.palette\.accent\)/);
});
