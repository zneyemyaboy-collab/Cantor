import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { stripTypeScriptTypes } from "node:module";

const ets = new URL("../../harmony-app/entry/src/main/ets/", import.meta.url);
const index = await readFile(new URL("pages/Index.ets", ets), "utf8");
const health = await readFile(new URL("model/LineHealth.ets", ets), "utf8");

const healthCode = stripTypeScriptTypes(health.replace(/^import .+$/gm, "").replace(/^export /gm, ""));
const coordinator = stripTypeScriptTypes("class Page {" +
  index.slice(index.indexOf("  private noteNavigationFailure("), index.indexOf("  aboutToAppear(): void")) +
  "\n}");

// Exercise actual ArkTS method bodies with synthetic lifecycle, timers and HTTP callbacks.
function harness() {
  const timers = new Map();
  let timerId = 0;
  const ctx = {
    probeLine: async () => ({ lineId: "pc", latencyMs: 10 }),
    findHealthyAlternate: async () => null,
    setTimeout(fn, delay) { timers.set(++timerId, { fn, delay }); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    lineKind: () => "test",
  };
  const page = vm.runInNewContext(coordinator + "\n; new Page()", ctx);
  const delays = [];
  const app = Object.assign(page, {
    activeProfile: { id: "primary" }, lineCheckEpoch: 0, linePageVisible: true, lineFailures: 0,
    lineNavigationFailed: false, isLoading: false, navigationFailures: 0, navigationEpoch: 0,
    pageLoaded: false, webAttached: false, webController: { runJavaScript: async () => "0", stop() {} },
    pageGeneration: 0, loadErrorMessage: "", switchingLine: false,
    lineRecoveryDelayMs: 1000, lineLatencyMs: -1, reloads: 0, profiles: [],
    store: { getLineId: () => "pc", rememberLineId() {}, setActiveProfile() {} },
    reloadCurrent() { this.reloads++; },
    connectToProfile(profile) { this.activeProfile = profile; this.lineCheckEpoch++; },
    scheduleLineCheck(delay) { delays.push(delay); },
    showTip() {},
  });
  return { app, ctx, delays, timers, run: () => app.checkActiveLine(app.lineCheckEpoch) };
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

test("Harmony failover requires a known machine, prefers LAN on ties and excludes unpaired alternatives", async () => {
  const profiles = [{ id: "home" }, { id: "lan", kind: "lan" }, { id: "other" }, { id: "auth" }];
  const fn = vm.runInNewContext(healthCode + "\n; findHealthyAlternate");
  const probe = async p => ({ lineId: p.id === "other" ? "elsewhere" : "pc", profile: { ...p, pairUrl: "" },
    latencyMs: p.id === "auth" ? 1 : 20, authRequired: p.id === "auth" });
  assert.equal((await fn([...profiles, {id:"fixed"}], profiles[0], "pc", probe)).profile.id, "lan");
  assert.equal(await fn(profiles.slice(2), profiles[0], "pc", probe), null);
  assert.equal(await fn(profiles, profiles[0], "", probe), null);
});

test("a healthy same-machine line wins before a slow LAN probe or a dead route returns", async () => {
  const fn = vm.runInNewContext(healthCode + "\n; findHealthyAlternate");
  const profiles = [{id:"home"}, {id:"lan",kind:"lan"}, {id:"broken"}, {id:"other"}, {id:"fast"}];
  let release;
  const probe = async profile => {
    if (profile.id === "lan") return new Promise(done => { release = done; });
    if (profile.id === "broken") throw new Error("offline");
    return { profile, lineId:profile.id === "other" ? "foreign" : "pc", latencyMs:55 };
  };
  const winner = await Promise.race([fn(profiles, profiles[0], "pc", probe),
    new Promise(resolve => setImmediate(() => resolve(null)))]);
  release({profile:profiles[1],lineId:"pc",latencyMs:2200});
  assert.equal(winner?.profile.id, "fast");
  assert.equal(await fn([profiles[2]], profiles[0], "pc", probe), null);
});

test("overlapping probes share one request without memoizing a completed result", async () => {
  let requests = 0;
  const fn = vm.runInNewContext(healthCode + "\n; probeLine", {
    profileBase: p => p.origin,
    http: { RequestMethod:{ GET:"GET" }, HttpDataType:{ STRING:"STRING" }, createHttp:() => ({
      async request() { requests++; return {responseCode:200,result:'{"ok":true,"service":"agent-control"}'}; },
      destroy() {},
    }) },
  });
  const p = { id:"demo",origin:"https://demo.invalid",pairUrl:"https://demo.invalid/m" };
  const reads = await Promise.all(Array.from({length:20}, () => fn(p)));
  assert.ok(reads.every(row => row !== null));
  assert.equal(requests, 1);
  await fn(p);
  assert.equal(requests, 2);
});

test("saved WebView sessions skip the pairing redirect, retaining first pair and deep links", async () => {
  let cookie = "";
  const fn = vm.runInNewContext(healthCode + "\n; navigationUrl", {
    profileBase: p => p.origin + "/i/demo",
    webview: { WebCookieManager: { fetchCookieSync: () => cookie } },
  });
  const profile = {origin:"https://demo.invalid",pairUrl:"https://demo.invalid/connect/demo/fixture"};
  assert.equal(fn(profile,false), profile.pairUrl);
  cookie = "fixture";
  assert.equal(fn(profile,false), "https://demo.invalid/i/demo/m");
  assert.equal(fn(profile,true), profile.pairUrl);
  profile.pairUrl += "?thread=demo";
  assert.equal(fn(profile,false), profile.pairUrl);
});

test("navigation deadlines recover a hung page, ignore stale generations and protect a live editor", async () => {
  for (const status of ["0", "1", "2"]) {
    const {app, delays, timers, run} = harness();
    app.webAttached = app.isLoading = true;
    app.webController.runJavaScript = async () => status;
    app.watchNavigation();
    const stale = app.navigationEpoch;
    app.watchNavigation();
    assert.equal(timers.size,1);
    assert.equal(timers.get(app.navigationTimer).delay,12000);
    await app.checkNavigationDeadline(stale);
    assert.equal(app.isLoading,true);
    await app.checkNavigationDeadline(app.navigationEpoch);
    assert.equal(app.isLoading,false);
    assert.equal(app.lineNavigationFailed,status==="0");
    if (status === "0") assert.deepEqual(delays,[1000]);
    await run();
    assert.equal(app.reloads, status==="0"?1:0);
  }
});

test("automatic and manual alternate checks guard drafts and never select a previously different machine", async () => {
  for (const manual of [false,true]) {
    for (const status of ["0","1","2"]) {
      const {app,ctx,run} = harness();
      app.profiles=[app.activeProfile,{id:"other"},{id:"backup"}];
      app.store.getLineId = id => id === "other" ? "foreign" : "pc";
      app.pageLoaded = app.webAttached = true;
      app.webController.runJavaScript = async () => status;
      app.lineFailures=1;
      ctx.probeLine = async () => null;
      ctx.findHealthyAlternate = async profiles => {
        assert.ok(!profiles.some(p=>p.id==="other"));
        return { profile:profiles.find(p=>p.id==="backup"),latencyMs:12 };
      };
      if (manual) await app.chooseAlternate();
      else await run();
      assert.equal(app.activeProfile.id,status==="2"?"backup":"primary");
      assert.equal(app.reloads,0);
    }
  }
});

test("repeated page errors can switch to a working same-machine route even with healthy HTTP", async () => {
  const {app,ctx,run} = harness();
  app.profiles = [app.activeProfile,{id:"backup"}];
  app.navigationFailures = 2;
  app.lineNavigationFailed = true;
  ctx.findHealthyAlternate = async () => ({profile:app.profiles[1],latencyMs:44});
  await run();
  assert.equal(app.activeProfile.id,"backup");
  assert.equal(app.reloads,0);
});

test("unbooted mobile HTML retries, while a working legacy page and user input stay intact", async () => {
  for (const state of ["missing-script", "legacy", "draft", "modern"]) {
    const {app,delays} = harness();
    app.webAttached = app.pageLoaded = true;
    const window = {};
    if (state === "legacy") window.LoomaOpenThread = () => {};
    if (state === "modern") window.LoomaCanSwitchLine = () => true;
    const document = {querySelectorAll: () => [{value:state==="draft"?"keep":""}]};
    app.webController.runJavaScript = async script => String(vm.runInNewContext(script, {window,document}));
    await app.verifyMobileShell(app.pageGeneration - 1);
    assert.equal(app.pageLoaded,true);
    await app.verifyMobileShell(app.pageGeneration);
    assert.equal(app.pageLoaded,state !== "missing-script");
    assert.equal(app.lineNavigationFailed,state === "missing-script");
    assert.deepEqual(delays,state === "missing-script" ? [1000] : []);
  }
});

test("line manager marks deliberate switches and respects page refusal even for manual actions", async () => {
  const {app} = harness();
  app.webAttached = app.pageLoaded = true;
  const backup = {id:"backup"};
  app.profiles = [app.activeProfile,backup];
  const flags = [];
  let draft = true;
  const window = {LoomaCanSwitchLine: manual => { flags.push(manual); return manual && !draft; }};
  app.webController.runJavaScript = async script => String(vm.runInNewContext(script, {window}));
  assert.equal(await app.pageSwitchState(),"1");
  await app.selectLine(backup);
  assert.equal(app.activeProfile.id,"primary");
  draft=false;
  await app.selectLine(backup);
  assert.equal(app.activeProfile.id,"backup");
  assert.deepEqual(flags,[false,true,true]);
});

test("repeated taps wait for a single selection and a late result cannot replace a newer page", async () => {
  const {app,ctx} = harness();
  const backup = {id:"backup"};
  app.profiles = [app.activeProfile,backup];
  let finish, calls = 0;
  ctx.findHealthyAlternate = () => {
    calls++;
    return new Promise(done => {finish=done;});
  };
  const requests = Array.from({length:20}, () => app.chooseAlternate());
  assert.equal(calls,1);
  app.pageGeneration++;
  finish({profile:backup,latencyMs:23});
  await Promise.all(requests);
  assert.equal(app.activeProfile.id,"primary");
  assert.equal(app.switchingLine,false);
});

test("failed foreground checks back off and a healthy route restores regular polling", async () => {
  const {ctx,delays,run} = harness();
  ctx.probeLine=async()=>null;
  for(let i=0;i<6;i++) await run();
  ctx.probeLine=async()=>({lineId:"pc",latencyMs:20});
  await run();
  ctx.probeLine=async()=>null;
  await run();
  assert.deepEqual(delays,[1500,3000,6000,12000,15000,15000,15000,1500]);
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
