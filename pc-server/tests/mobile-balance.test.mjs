import test from "node:test";
import assert from "node:assert/strict";
import { retainQuota } from "../public/mobile-sync.js";
import { balanceDue, nextBalanceCheck, balanceTime, createMobileBalance, readQuotaSnapshot } from "../public/mobile-balance.js";

const at = 1_700_000_000;
const old = {
  provider: "deepseek", profileId: "default", available: true, source: "dsh-snapshot",
  primary: { id: "dsh-bal-deepseek-official", windowKind: "balance", amountText: "¥7.82" },
  credits: { updatedAt: at - 3650, formatted: "¥7.82" },
};
const sample = { instanceId: "demo", quotas: [old] };
const current = { ok: true, instanceId: "demo", totalBalance: "-0.01", currency: "CNY", updatedAt: at };

test("a legacy desktop supplies a new timestamp on every manual tap, even when the amount is unchanged", async () => {
  let time = at, calls = 0;
  const controller = createMobileBalance({
    now: () => time * 1000,
    post: async (route, body) => {
      assert.equal(route, "/apps/cantor-harness-balance/api/balance");
      assert.deepEqual(body, { instanceId: "demo", ifStale: calls === 0 });
      calls++;
      return { ...current, updatedAt: time };
    },
  });
  controller.bind(sample);
  assert.equal(controller.active, true);
  await controller.read(false);
  const first = controller.merge(old);
  assert.equal(first.credits.formatted, "−¥0.01");
  assert.equal(first.statusTone, "low");
  assert.equal(first.primary.amountText, first.summaryText);
  assert.equal(first.balanceRefreshed, true);
  assert.equal(first.stale, false);
  assert.equal(controller.read(false), undefined);
  time += 2;
  const job = controller.read(true);
  assert.equal(controller.read(true), job);
  await job;
  controller.bind(sample);
  assert.equal(controller.merge(old).credits.updatedAt, at + 2);
  assert.equal(calls, 2);
  time += 300;
  assert.equal(controller.merge(old).stale, true);
  assert.equal(controller.merge(old).statusTone, "unknown");
  assert.equal(old.credits.formatted, "¥7.82");
});

test("scope is limited to one official default legacy profile; native or ambiguous profiles disable it", async () => {
  const controller = createMobileBalance({ post: () => current, now: () => at * 1000 });
  controller.bind(sample);
  await controller.read(true);
  for (const other of [{ accountLabel: "Other" }, { accountId: "other" }, { workspaceId: "other" }, { provider: "codex" }]) {
    const row = { ...old, ...other };
    assert.equal(controller.merge(row), row);
  }
  const cases = [
    undefined, {}, { instanceId: "demo" }, { quotas: [old] }, { ...sample, quotaAlertMode: "episode" },
    { ...sample, quotas: [old, old] },
    ...[{ profileId: "other" }, { available: false }, { source: "none" }, { primary: {} },
       { canRefreshBalance: false }, { canRefreshBalance: true }].map(p => ({ ...sample, quotas: [{ ...old, ...p }] })),
  ];
  for (const data of cases) {
    controller.bind(data);
    assert.equal(controller.active, false);
    assert.equal(controller.read(true), undefined);
    assert.equal(controller.merge(old), old);
  }
});

test("a late background reply loses to explicit refresh, a switched host and fresher desktop data", async () => {
  const gate = Promise.withResolvers();
  const controller = createMobileBalance({
    now: () => at * 1000,
    post: (path, body) => body.ifStale ? gate.promise : { ...current, totalBalance: "0.00" },
  });
  controller.bind(sample);
  const slow = controller.read(false);
  await controller.read(true);
  gate.resolve({ ...current, totalBalance: "99.00" });
  await slow;
  assert.equal(controller.merge(old).credits.formatted, "¥0.00");
  const newer = { ...old, credits: { updatedAt: at + 1, formatted: "¥8.00" } };
  assert.equal(controller.merge(newer), newer);
  const switchHost = controller.read(true);
  controller.bind({ ...sample, instanceId: "another" });
  await switchHost;
  assert.equal(controller.merge(old), old);
});

test("invalid, absent, late or failed responses preserve the genuine amount as stale; a new read recovers", async () => {
  let reply = current;
  const controller = createMobileBalance({
    now: () => at * 1000,
    post: () => { if (!reply) throw Error("gateway"); return reply; },
  });
  controller.bind(sample);
  await controller.read(true);
  for (const bad of [null, ...[{ ok: false }, { currency: "EUR" }, { totalBalance: "NaN" },
       { updatedAt: at - 1 }, { updatedAt: at + 65 }, { instanceId: "another" }].map(p => ({ ...current, ...p }))]) {
    reply = bad;
    await controller.read(true);
    const q = controller.merge(old);
    assert.equal(q.credits.formatted, "−¥0.01");
    assert.equal(q.balanceRefreshed, false);
    assert.equal(q.stale, true);
  }
  reply = { ...current, totalBalance: "9.85", currency: "USD" };
  await controller.read(true);
  assert.equal(controller.merge(old).credits.formatted, "$9.85");
  assert.equal(controller.merge(old).statusTone, "ok");
  assert.equal(controller.merge(old).stale, false);
  assert.match(balanceTime(at, at * 1000), /\d{2}:\d{2}:\d{2}/);
  assert.notEqual(balanceTime(at, at * 1000), balanceTime(at, (at + 86400) * 1000));
  assert.equal(balanceTime(0), "同步时间未知");
});

test("disabling a profile or selecting a custom endpoint clears the old official balance", () => {
  const prior = [{ ...old, accountLabel: "First" }];
  const empty = { provider: "deepseek", profileId: "default", available: true, accountLabel: "First" };
  assert.equal(retainQuota(prior, empty).credits, undefined);
  const unavailable = { ...empty, canRefreshBalance: true, available: false };
  assert.equal(retainQuota(prior, unavailable).credits, undefined);
  assert.equal(retainQuota(prior, { ...empty, canRefreshBalance: true, accountLabel: "Second" }).credits, undefined);
  assert.equal(retainQuota(prior, { ...empty, canRefreshBalance: true }).stale, true);
});

test("a manual tap must not trigger the legacy chat-based all-provider quota probe", async () => {
  let gets = 0, posts = 0;
  const get = async url => { gets++; assert.equal(url, "/api/quotas"); return sample; };
  const post = async url => { posts++; assert.equal(url, "/api/quotas/refresh"); return { live: true }; };
  assert.equal(await readQuotaSnapshot({ get, post, force: true }), sample);
  assert.equal(await readQuotaSnapshot({ get, post, force: false, readOnlyRefresh: true }), sample);
  assert.equal(posts, 0);
  assert.equal((await readQuotaSnapshot({ get, post, force: true, readOnlyRefresh: true })).live, true);
  assert.equal(gets, 2);
  const safeGet = async () => ({ ...sample, quotaRefreshMode: "read-only" });
  assert.equal((await readQuotaSnapshot({ get: safeGet, post, force: true })).live, true);
  assert.equal(posts, 2);
});

test("opening an eligible panel overlaps first reads without showing a value before identity confirmation", async () => {
  const apps = [{ id: "cantor-harness-balance", enabledInstanceIds: ["demo"] }];
  const calls = [];
  const mobile = createMobileBalance({
    get: async path => { calls.push(path); return { apps }; },
    post: async (_path, body) => { calls.push(body); return current; },
    now: () => at * 1000,
  });
  await Promise.all([mobile.prepare(), mobile.prepare()]);
  assert.deepEqual(calls, ["/api/apps", { instanceId: "demo", ifStale: true }]);
  assert.equal(mobile.merge(old), old);
  mobile.bind(sample);
  await mobile.read(false);
  assert.equal(mobile.merge(old).summaryText, "−¥0.01");
  assert.equal(calls.length, 2);
  await mobile.read(true);
  assert.equal(calls.length, 3);
  assert.equal(calls.at(-1).ifStale, false);
});

test("no early read on unknown or ambiguous app registrations; wrong-device previews are discarded", async () => {
  for (const ids of [[], ["a","b"], [false], null]) {
    let posted = false;
    const mobile = createMobileBalance({
      get: async () => ({ apps: [{ id: "cantor-harness-balance", enabledInstanceIds: ids }] }),
      post: () => { posted = true; },
    });
    await mobile.prepare();
    assert.equal(posted, false);
  }
  const mobile = createMobileBalance({
    get: async () => ({ apps: [{ id: "cantor-harness-balance", enabledInstanceIds: ["demo"] }] }),
    post: (_path, body) => body.instanceId === "demo" ? current : null,
    now: () => at * 1000,
  });
  await mobile.prepare();
  mobile.bind({ ...sample, instanceId: "another" });
  await mobile.read(false);
  assert.equal(mobile.merge(old).credits, old.credits);
  assert.equal(mobile.merge(old).stale, true);
});

test("a native snapshot arriving during app discovery suppresses compatibility reads", async () => {
  const gate = Promise.withResolvers();
  let calls = 0;
  const mobile = createMobileBalance({ get: () => gate.promise, post: () => { calls++; } });
  const ready = mobile.prepare();
  mobile.bind({ ...sample, quotaAlertMode: "episode" });
  gate.resolve({ apps: [{ id: "cantor-harness-balance", enabledInstanceIds: ["demo"] }] });
  await ready;
  assert.equal(calls, 0);
});

test("opening a stale balance skips the passive cooldown and retries only once", () => {
  const at = 1800000000;
  const ds = {provider:"deepseek",available:true,profileId:"default",canRefreshBalance:true,
    accountLabel:"fixture",credits:{updatedAt:at,formatted:"¥6.00"}};
  const now = at * 1000;
  const old = {...ds,stale:true,credits:{updatedAt:at - 86400,formatted:"−¥0.01"}};
  assert.ok(balanceDue(old,true,now));
  assert.equal(balanceDue(old,false,now), false);
  assert.equal(balanceDue({...old,available:false},true,now), false);
  assert.equal(balanceDue({...old,canRefreshBalance:undefined},true,now), false);
  assert.equal(nextBalanceCheck(old,true,false,now),3000);
  assert.equal(nextBalanceCheck(old,true,true,now),0);
  assert.equal(nextBalanceCheck(ds,true,false,now),301000);
  assert.equal(nextBalanceCheck(ds,false,false,now),0);
  assert.equal(retainQuota([ds], old).credits.formatted,"¥6.00");
  assert.ok(retainQuota([ds], old).stale);
  assert.equal(retainQuota([ds], {...old,accountLabel:"different"}).credits.formatted,"−¥0.01");
  assert.equal(retainQuota([ds], {...old,workspaceId:"different"}).credits.formatted,"−¥0.01");
});
