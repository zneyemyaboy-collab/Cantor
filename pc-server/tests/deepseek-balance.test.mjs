import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { MobileNotificationService } from "../src/notification-service.mjs";
import { QuotaService } from "../src/quota-service.mjs";
import { parseBalanceReply } from "../src/deepseek-balance.mjs";

test("quota notices share an episode across profile updates, polls, window changes and recovery", async () => {
  let at = 1_700_000_000_000;
  const events = [];
  const svc = new MobileNotificationService({ onNotice: n => events.push(n), now: () => at });
  await svc.updateConfig({ enabled: true });
  const snapshot = (value, profileId = "desktop") => ({
    provider: "antigravity", profileId, updatedAt: Math.floor(at / 1000),
    buckets: [{ id: "week", label: "Gemini 周", remainingPercent: value }],
  });
  const emit = quota => svc.handleHubEvent("profiles_updated", { profiles: [
    { provider: quota.provider, id: quota.profileId, installed: true, health: { status: "healthy" }, quota },
  ] });
  emit(snapshot(67));
  emit(snapshot(2));
  svc.handleQuotaSnapshot([snapshot(2)]);
  at += 9 * 3600_000;
  svc.handleQuotaSnapshot([snapshot(0)]);
  emit(snapshot(0));
  svc.handleQuotaSnapshot([{ ...snapshot(100), stale: true }]);
  svc.handleQuotaSnapshot([snapshot(null)]);
  emit(snapshot(3));
  assert.equal(events.length, 1);
  assert.match(events[0].body, /Gemini 周剩余 2%/);
  emit(snapshot(100));
  svc.handleQuotaSnapshot([snapshot(3)]);
  assert.equal(events.length, 2);
  assert.notEqual(events[1].dedupeKey, events[0].dedupeKey);
  emit(snapshot(2, "other"));
  emit(snapshot(30, "other"));
  emit(snapshot(0, "other"));
  assert.equal(events.length, 3);
});

test("Harness reader accepts only one numeric result, even with an unrelated diagnostic", () => {
  const line = "CANTOR_BALANCE CNY -0.01 1700000000100";
  assert.deepEqual(parseBalanceReply("info\n" + line + "\r\n"), { currency: "CNY", totalBalance: "-0.01", updatedAt: 1700000000100 });
  for (const raw of ["", line + "\n" + line, line + " extra", line.replace("CNY", "ZZZ"), line.replace("-0.01", "NaN")]) {
    assert.equal(parseBalanceReply(raw), null);
  }
});

const profile = { provider: "deepseek", installed: true, id: "default" };
async function fixture(t, reader) {
  const homeDir = await mkdtemp(join(tmpdir(), "quota-ds-"));
  t.after(() => rm(homeDir, { recursive: true, force: true }));
  const dir = join(homeDir, ".dsh", "dsh-usage");
  await mkdir(dir, { recursive: true });
  const env = {};
  const clock = { now: 1_700_000_000_000 };
  const svc = new QuotaService({ env, homeDir, nowFn: () => clock.now, deepseekBalanceReader: reader });
  const collect = async (refresh = false, p = profile) => (await svc.collectAll([p], { refresh })).quotas[0];
  const save = providers => writeFile(join(dir, "provider-snapshots.json"),
    JSON.stringify({ providers, spendWatch: { lastBalanceCny: 997 } }));
  return { collect, clock, save, svc };
}

test("force refresh obtains a new balance, joins simultaneous requests and keeps the last true timestamp on failure", async t => {
  let calls = 0;
  const { collect, save, clock } = await fixture(t, async () => {
    calls++;
    if (calls > 1) throw new Error("simulated outage");
    return { currency: "CNY", totalBalance: "0.42", updatedAt: clock.now };
  });
  await save({
    "deepseek-compatible": { balance: { currency: "USD", totalBalance: "100", updatedAt: clock.now } },
    "deepseek-official": { balance: { currency: "CNY", totalBalance: "6.21", updatedAt: clock.now - 35 * 86400_000 } },
  });
  const old = await collect();
  assert.equal(old.credits.formatted, "¥6.21");
  assert.equal(old.stale, true);
  assert.equal(old.statusTone, "unknown");
  assert.equal(calls, 0);
  const [fresh, same] = await Promise.all([collect(true), collect(true)]);
  assert.equal(calls, 1);
  assert.equal(fresh.balanceRefreshed, true);
  assert.equal(fresh.stale, false);
  assert.equal(fresh.statusTone, "low");
  assert.equal(same.credits.formatted, "¥0.42");
  clock.now += 40_000;
  assert.equal((await collect()).credits.formatted, "¥0.42");
  const failure = await collect(true);
  assert.equal(failure.balanceRefreshed, false);
  assert.equal(failure.stale, true);
  assert.equal(failure.updatedAt, fresh.updatedAt);
  assert.equal(failure.credits.formatted, "¥0.42");
  clock.now += 40_000;
  assert.equal((await collect()).stale, true);
  await save({ "deepseek-official": { balance: { currency: "CNY", totalBalance: "15", updatedAt: clock.now } } });
  clock.now += 40_000;
  assert.equal((await collect()).credits.formatted, "¥15.00");
  assert.equal((await collect()).stale, false);
});

test("custom profiles, bad data, unrelated accounts and legacy spend observations never supply a live balance", async t => {
  let calls = 0;
  const { collect, save, clock } = await fixture(t, () => {
    calls++;
    return { totalBalance: " ", updatedAt: clock.now };
  });
  await save({ "deepseek-account": { balance: { totalBalance: 64, updatedAt: clock.now } } });
  for (const p of [{...profile, id:"other"}, {...profile, customConfigured: true}, {...profile, installed: false}]) {
    assert.equal((await collect(true, p)).credits, null);
  }
  assert.equal(calls, 0);
  assert.equal((await collect(true)).credits, null);
  await save({ "deepseek-official": { updatedAt: clock.now, balance: { totalBalance: "0.00" } } });
  const undated = await collect(true);
  assert.equal(undated.stale, true);
  assert.equal(undated.updatedAt, 0);
  assert.equal(undated.credits.totalBalance, "0.00");
});

test("manual Harness reads do not hold unrelated quota or profile requests", async t => {
  const gate = Promise.withResolvers();
  let calls = 0;
  const { collect, clock, svc } = await fixture(t, () => { calls++; return gate.promise; });
  const refresh = collect(true);
  const passive = await collect();
  assert.equal(passive.credits, null);
  const push = await svc.collectAll([profile], { refresh: true, refreshBalance: false });
  assert.equal(push.quotas[0].credits, null);
  assert.equal(calls, 1);
  clock.now += 9_000;
  gate.resolve({ currency: "CNY", totalBalance: "-0.01", updatedAt: clock.now });
  assert.equal((await refresh).credits.formatted, "−¥0.01");
  assert.equal((await collect()).stale, false);
});

test("a previously fresh official balance is not served to a custom, offline or replaced profile", async t => {
  const { collect, save, clock } = await fixture(t, async () => ({ totalBalance: "4.51", currency: "CNY", updatedAt: clock.now }));
  await save({ "deepseek-official": { balance: { totalBalance: "1.23", currency: "CNY", updatedAt: clock.now - 5000 } } });
  for (const changes of [{customConfigured: true}, {installed: false}, {health: {disabled: true}}]) {
    assert.equal((await collect(true)).credits.formatted, "¥4.51");
    assert.equal((await collect(false, { ...profile, ...changes })).credits, null);
    assert.equal((await collect(true, { ...profile, ...changes })).credits, null);
  }
});

test("refresh overlaps unrelated quota I/O and an older account finishing last cannot poison the cache", async t => {
  const gate = Promise.withResolvers();
  const homeDir = await mkdtemp(join(tmpdir(), "balance-race-"));
  t.after(() => rm(homeDir, { recursive: true, force: true }));
  const sdk = new QuotaService({
    env: {}, homeDir,
    deepseekBalanceReader: p => p.account.accountId === "old" ? gate.promise :
      { currency: "CNY", totalBalance: "2.20", updatedAt: Date.now() },
    codexQuotaReader: async () => { observed = true; return null; },
  });
  let observed = false;
  const run = async (id, refresh = true) => (await sdk.collectAll([
    { ...profile, account: { accountId: id } },
    { provider: "codex", installed: true, id: "default" },
  ], { refresh })).quotas[0];
  const first = run("old");
  const deadline = Date.now() + 1600;
  while (!observed && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 12));
  const overlapped = observed;
  const next = await run("new");
  gate.resolve({ currency: "CNY", totalBalance: "9.99", updatedAt: Date.now() });
  assert.equal((await first).credits.formatted, "¥9.99");
  assert.equal(next.credits.formatted, "¥2.20");
  assert.equal((await run("new", false)).credits?.formatted, "¥2.20");
  assert.equal(overlapped, true);
});
