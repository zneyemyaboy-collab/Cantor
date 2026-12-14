import test from "node:test";
import assert from "node:assert/strict";
import { createQuotaMonitor, isOldBalance, isLegacyQuotaNotice } from "../public/quota-alerts.js";

const quota = (weekly, five, extra = {}) => ({
  provider: "antigravity", profileId: "desktop",
  buckets: [{ id: "weekly", remainingPercent: weekly }, { id: "short", remainingPercent: five }], ...extra,
});

test("one episode spans hours, empty windows, missing data and out-of-order reads", () => {
  const check = createQuotaMonitor();
  assert.equal(check(quota(40, 70), 10), null);
  assert.equal(check(quota(2, 3, { updatedAt: 100 }), 10).pct, 2);
  for (const q of [
    quota(50, 50, { updatedAt: 99 }), quota(0, 2, { updatedAt: 10000 }),
    quota(null, 80), quota(90, 90, { stale: true }), quota(90, 90, { source: "agy-cli-cached" }),
    quota(2, 50), quota(2, 0), quota(20, 0),
  ]) assert.equal(check(q, 10), null);
  assert.equal(check(quota(20, 60), 10), null);
  assert.equal(check(quota(10, 30), 10).pct, 10);
});

test("a low baseline stays quiet across reconnects and profiles are independent", () => {
  const check = createQuotaMonitor();
  assert.equal(check(quota(2, 30), 10), null);
  assert.equal(check(quota(60, 50, { profileId: "second" }), 10), null);
  assert.equal(check(quota(2, 60), 10), null);
  assert.equal(check(quota(2, 50, { profileId: "second" }), 10).pct, 2);
  assert.equal(check(quota(2, 60), 0), null);
  assert.ok(isLegacyQuotaNotice({ dedupeKey: "quota:antigravity:weekly:low:1" }));
  assert.ok(!isLegacyQuotaNotice({ dedupeKey: "quota:v2:antigravity:abc" }));
  assert.ok(!isLegacyQuotaNotice({ dedupeKey: "model_issue:other" }));
});

test("old balance is identified even when the desktop just read the file", () => {
  const q = { provider: "deepseek", updatedAt: 1200, credits: { updatedAt: 900 } };
  assert.ok(isOldBalance(q, 1200000));
  assert.ok(!isOldBalance(q, 1199000));
  assert.ok(isOldBalance({ ...q, stale: true }, 910000));
  assert.ok(isOldBalance({ ...q, credits: { updatedAt: 0 } }, 1200000));
});
