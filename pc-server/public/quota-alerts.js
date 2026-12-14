// One alert per contiguous low period for a given profile and workspace.
// Missing windows and failed reads cannot establish a recovery.
export function createQuotaMonitor() {
  const states = new Map();
  return (quota, threshold) => {
    if (!quota?.provider || !(threshold > 0) || quota.stale || quota.source === "agy-cli-cached") return null;
    const key = JSON.stringify([quota.provider, quota.profileId || "default", quota.workspaceId || "", quota.accountId || ""]);
    const previous = states.get(key);
    const at = Number(quota.updatedAt || 0);
    if (previous?.at && at && at < previous.at) return null;

    const observed = new Map();
    let warning = null;
    for (const bucket of quota.buckets || []) {
      if (!bucket || bucket.stale) continue;
      const id = bucket.id || bucket.label || bucket.windowKind || "primary";
      const balance = bucket.windowKind === "balance";
      if (balance && !["low", "warn", "ok"].includes(quota.statusTone)) continue;
      if (!balance && !Number.isFinite(bucket.remainingPercent)) continue;
      const pct = balance ? null : Math.round(bucket.remainingPercent);
      const low = balance ? quota.statusTone === "low" : pct <= threshold;
      observed.set(id, low);
      if (low && (!warning || pct < warning.pct)) warning = { bucket, balance, pct };
    }
    if (!observed.size) return null;
    const pending = previous?.pending || new Set();
    const wasLow = pending.size > 0;
    for (const [id, low] of observed) {
      if (low) pending.add(id);
      else pending.delete(id);
    }
    states.set(key, { pending, at: at || previous?.at || 0 });
    // First observations establish a baseline, including after a reconnect.
    return previous && !wasLow ? warning : null;
  };
}

export function quotaWarningText({ bucket, balance, pct }, providerName, summary) {
  const label = String(bucket.label || "当前窗口").trim();
  if (balance) return {
    title: `账户余额不足 · ${providerName}`,
    body: `${label}当前仅剩 ${bucket.amountText || summary || "低余额"}，请及时充值`,
  };
  return {
    title: `${pct <= 0 ? "模型额度已耗尽" : "模型额度告急"} · ${providerName}`,
    body: `${label}剩余 ${pct}%${bucket.resetAtText ? `（预计 ${bucket.resetAtText} 重置）` : ""}`,
  };
}

export function isLegacyQuotaNotice(notice) {
  const key = String(notice?.dedupeKey || "");
  return key.startsWith("quota:") && !key.startsWith("quota:v2:");
}

export function isOldBalance(q, now = Date.now()) {
  if (q?.provider !== "deepseek" || !q.credits) return false;
  const at = Number(q.credits.updatedAt ?? q.updatedAt) * 1000;
  return q.stale || !(at > 0) || now - at >= 300_000 || at > now + 60_000;
}
