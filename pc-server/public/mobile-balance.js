import { isOldBalance } from "./quota-alerts.js?v=c0afda8b9801";

// An older desktop sends a snapshot even on force. Its optional, local
// balance extension shares the same paired route and instance. As soon as
// native reads are available this path is disabled.
function binding(data) {
  if (!data?.instanceId || data.quotaAlertMode === "episode") return "";
  if (!Array.isArray(data.quotas)) return "";
  const list = data.quotas.filter(q => q?.provider === "deepseek");
  if (list.length !== 1) return "";
  const [q] = list;
  if (q.profileId !== "default" || !q.available || q.canRefreshBalance !== undefined ||
      q.source !== "dsh-snapshot" || q.primary?.id !== "dsh-bal-deepseek-official") return "";
  return profileKey(data.instanceId, q);
}

function profileKey(id, q) {
  return JSON.stringify([id, q.profileId, q.accountId, q.workspaceId, q.accountLabel]);
}

function balanceValue(reply, id, now) {
  if (!reply?.ok || reply.instanceId !== id || !["CNY", "USD"].includes(reply.currency) ||
      !/^-?\d{1,12}\.\d{2}$/.test(reply.totalBalance) || !Number.isSafeInteger(reply.updatedAt) ||
      now - reply.updatedAt * 1000 >= 300_000 || reply.updatedAt * 1000 > now + 60_000) return null;
  const amount = Number(reply.totalBalance);
  const formatted = `${amount < 0 ? "−" : ""}${reply.currency === "USD" ? "$" : "¥"}${Math.abs(amount).toFixed(2)}`;
  return { currency: reply.currency, totalBalance: reply.totalBalance, formatted, updatedAt: reply.updatedAt };
}

export function createMobileBalance({ get, post, now = Date.now }) {
  let scope = null;
  let seenSnapshot = false;
  let opening = null;
  let preload = null;

  const request = (id, force) => Promise.resolve().then(() =>
    post("/apps/cantor-harness-balance/api/balance", { instanceId: id, ifStale: !force })
  ).catch(() => null);

  // On an explicit panel open, the registered extension can start while
  // slower providers load. Never display that result before binding the
  // matching instance and official default profile from the quota response.
  function prepare() {
    if (scope) return read(false);
    if (!get || seenSnapshot) return;
    if (!opening) {
      opening = Promise.resolve().then(() => get("/api/apps")).then(data => {
        if (seenSnapshot || !Array.isArray(data?.apps)) return;
        const apps = data.apps.filter(a => a?.id === "cantor-harness-balance");
        const ids = apps[0]?.enabledInstanceIds;
        if (apps.length !== 1 || !Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== "string" || !ids[0]) return;
        preload = { id: ids[0], job: request(ids[0], false) };
      }).catch(() => {});
    }
    return opening;
  }

  function bind(data) {
    seenSnapshot = true;
    const key = binding(data);
    if (!key) scope = null;
    else if (scope?.key !== key) {
      scope = { key, id: data.instanceId, attempt: 0, first: preload?.id === data.instanceId ? preload.job : null };
    }
    preload = null;
  }
  function read(force) {
    const target = scope;
    if (!target) return;
    if (target.job && (!force || target.forced)) return target.job;
    if (!force && target.attempt && now() - target.attempt < 60_000) return;
    target.attempt = now();
    target.forced = force;
    const response = !force && target.first ? target.first : request(target.id, force);
    target.first = null;
    const job = response.then(reply => {
      if (scope !== target || target.job !== job) return;
      const next = balanceValue(reply, target.id, now());
      target.failed = !next || next.updatedAt < (target.credits?.updatedAt || 0);
      if (!target.failed) target.credits = next;
      target.job = null;
      return !target.failed;
    });
    target.job = job;
    return job;
  }
  function merge(q) {
    if (!scope || q?.provider !== "deepseek" || profileKey(scope.id, q) !== scope.key) return q;
    const credits = scope.credits;
    if (!credits || credits.updatedAt < (q.credits?.updatedAt || 0)) {
      return scope.failed ? { ...q, stale: true, balanceRefreshed: false } : q;
    }
    const stale = scope.failed || isOldBalance({ provider: q.provider, credits }, now());
    const amount = Number(credits.totalBalance);
    const primary = { ...q.primary, currency: credits.currency, amountText: credits.formatted, detail: credits.formatted };
    return {
      ...q, primary, buckets: [primary], credits, updatedAt: credits.updatedAt,
      summaryText: credits.formatted, source: "dsh-usage", canRefreshBalance: true,
      balanceRefreshed: !stale, stale, statusTone: stale ? "unknown" : amount <= 1 ? "low" : amount <= 5 ? "warn" : "ok",
    };
  }
  return { prepare, bind, read, merge, get active() { return Boolean(scope); }, get key() { return scope?.key; } };
}

export function balanceTime(at, now = Date.now()) {
  const value = Number(at);
  if (!(value > 0)) return "同步时间未知";
  // Legacy desktop snapshots use seconds, some balance readers use milliseconds.
  const time = new Date(value >= 1e12 ? value : value * 1000);
  if (!Number.isFinite(time.getTime())) return "同步时间未知";
  const short = time.toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return time.toDateString() === new Date(now).toDateString() ? short : time.toLocaleDateString("zh-CN") + " " + short;
}

// Old all-provider refresh handlers can send a chat message to probe Claude.
// Require an explicit capability before using one, even on the first tap.
export async function readQuotaSnapshot({ get, post, force, readOnlyRefresh }) {
  if (!force) return get("/api/quotas");
  if (!readOnlyRefresh) {
    const snapshot = await get("/api/quotas");
    if (snapshot?.quotaRefreshMode !== "read-only") return snapshot;
  }
  return post("/api/quotas/refresh", {});
}

// A recently refreshed *list* can still contain a very old Harness snapshot.
// Only hosts advertising a dedicated read-only balance may refresh automatically.
export function balanceDue(q, readOnly, now = Date.now()) {
  return Boolean(readOnly && q?.provider === "deepseek" && q.available !== false &&
    q.canRefreshBalance === true && (!q.credits || isOldBalance(q, now)));
}

export function nextBalanceCheck(q, readOnly, retried, now = Date.now()) {
  if (!readOnly || !q || q.provider !== "deepseek" || q.available === false || !q.canRefreshBalance) return 0;
  if (balanceDue(q, readOnly, now)) return retried ? 0 : 3000;
  const stamp = Number(q.credits?.updatedAt ?? q.updatedAt);
  if (!(stamp > 0)) return 0;
  return Math.max(1000, (stamp < 1e12 ? stamp * 1000 : stamp) + 301000 - now);
}
