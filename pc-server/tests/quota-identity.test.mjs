import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mergeCodexRateLimitUpdate as merge } from "../src/providers/codex-provider.mjs";
import { QuotaService } from "../src/quota-service.mjs";

const now = Math.floor(Date.now() / 1000);
const profile = (id = "team-a") => ({
  provider: "codex", id: "default", installed: true, account: { accountId: id, signedIn: true, planType: "team" },
});
const windows = (used = 2, weekly = 16) => ({
  limitId: "codex", planType: "team",
  primary: { usedPercent: used, windowDurationMins: 300, resetsAt: now + 17900 },
  secondary: { usedPercent: weekly, windowDurationMins: 10080, resetsAt: now + 604800 },
});
const premium = { limitId: "premium", rateLimitReachedType: "workspace_member_credits_depleted", primary: null, secondary: null };
async function fixture(t, reader) {
  const home = await mkdtemp(join(tmpdir(), "quota-identity-"));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 4 }));
  const svc = new QuotaService({ env: { HOME: home, USERPROFILE: home }, homeDir: home, cockpitDir: home,
    codexQuotaReader: reader });
  return async (account, refresh = false) => (await svc.collectAll([profile(account)], { refresh })).quotas[0];
}

test("Team 98% / 84%: a healthy new push supersedes a stale ordinary prohibition", async (t) => {
  const prev = { rateLimits: windows(100), ordinaryUsageAllowed: false, accountId: "team-a" };
  const fresh = merge(prev, windows(), null, now);
  const query = await fixture(t, async () => fresh);
  const result = await query();
  assert.equal(result.windows.fiveHour.remainingPercent, 98);
  assert.equal(result.windows.weekly.remainingPercent, 84);
  assert.equal(result.statusTone, "ok");
  assert.equal(result.statusDetail, undefined);
  assert.notEqual(fresh.ordinaryUsageAllowed, false);
});

test("premium and old per-limit messages cannot exhaust an unrelated regular window", async (t) => {
  let snapshot;
  const query = await fixture(t, async () => snapshot);
  const current = { rateLimits: windows(), accountId: "team-a", ordinaryUsageAllowed: true };
  for (snapshot of [
    { ...current, rateLimitsByLimitId: { premium } },
    merge(current, premium, null, now),
    merge(merge({ ...current, rateLimits: windows(100) }, premium, null, now - 60), windows(), null, now),
    { ...current, rateLimits: premium, rateLimitsByLimitId: { codex: windows(), premium } },
  ]) {
    const result = await query("team-a", true);
    assert.equal(result.statusTone, "ok");
    assert.equal(result.windows.fiveHour.remainingPercent, 98);
    assert.equal(result.windows.weekly.remainingPercent, 84);
  }
});

test("a current restriction is not lost and a zero window remains exhausted", async (t) => {
  let snapshot;
  const query = await fixture(t, async () => snapshot);
  for (snapshot of [{ rateLimits: windows(100) }, { rateLimits: windows(2, 100) }, { rateLimits: premium, ordinaryUsageAllowed: false }]) {
    assert.equal((await query("team-a", true)).statusTone, "exhausted");
  }
  for (snapshot of [
    merge({}, windows(), null, now, { ordinaryUsageAllowed: false }),
    { rateLimits: { ...windows(), spendControlReached: true } },
    { rateLimits: { ...windows(), rateLimitReachedType: "workspace_member_credits_depleted" } },
  ]) {
    const result = await query("team-a", true);
    assert.equal(result.statusTone, "warn");
    assert.equal(result.usageRestricted, true);
    assert.match(result.statusDetail, /限制|上限/);
    assert.doesNotMatch(result.summaryText, /耗尽/);
  }
});

test("an RPC for another workspace is ignored and its percentages never gain a new label", async (t) => {
  const query = await fixture(t, async () => ({ rateLimits: windows(100), accountId: "team-b" }));
  const result = await query();
  assert.equal(result.workspaceId, "team-a");
  assert.equal(result.statusTone, "unknown");
  assert.ok(!result.buckets?.length);
});

test("an old, slow quota read cannot take over the next workspace or its cache", async (t) => {
  const old = Promise.withResolvers();
  const gate = Promise.withResolvers();
  let calls = 0;
  const query = await fixture(t, async (p) => {
    calls++;
    if (p.account.accountId === "team-a") { gate.resolve(); await old.promise; }
    return { rateLimits: windows(), accountId: p.account.accountId };
  });
  const first = query("team-a");
  await gate.promise;
  const second = query("team-b");
  await new Promise(done => setTimeout(done, 50));
  old.resolve();
  assert.equal((await second).workspaceId, "team-b");
  assert.equal((await first).workspaceId, "team-a");
  assert.equal((await query("team-b")).workspaceId, "team-b");
  assert.equal(calls, 2);
});
