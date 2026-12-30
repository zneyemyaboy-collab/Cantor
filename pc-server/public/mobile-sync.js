// Coalesce background refreshes. A user refresh can supersede a pending
// automatic read. An older response cannot replace a newer snapshot.
export function createReads() {
  const pending = new Map();
  return {
    clear({ keepForced } = {}) {
      const active = pending.get(keepForced);
      pending.clear();
      if (active?.force) pending.set(keepForced, active);
    },
    run(key, force, load) {
      const active = pending.get(key);
      if (active && (!force || active.force)) return active.job;
      const entry = { force };
      const current = () => pending.get(key) === entry;
      pending.set(key, entry);
      entry.job = Promise.resolve().then(() => load(current)).finally(() => {
        if (current()) pending.delete(key);
      });
      return entry.job;
    },
  };
}

export function createRefreshTimer({ now = Date.now, set = setTimeout, clear = clearTimeout } = {}) {
  let handle;
  let deadline = Infinity;
  function cancel() {
    if (handle != null) clear(handle);
    handle = null;
    deadline = Infinity;
  }
  function schedule(delay, run) {
    const next = now() + delay;
    if (deadline <= next) return;
    cancel();
    deadline = next;
    handle = set(() => {
      deadline = Infinity;
      handle = null;
      run();
    }, delay);
  }
  return { schedule, cancel };
}

export function quotaFor(quotas, provider, profileId) {
  const matching = quotas.filter(q => q.provider === provider);
  if (profileId) return matching.find(q => (q.profileId || "default") === profileId) || null;
  return matching.length === 1 ? matching[0] : null;
}

export function retainQuota(previous, next) {
  const hasValue = q => Boolean(q?.primary || q?.buckets?.length || q?.credits ||
    q?.statusTone === "exhausted" || String(q?.summaryText || "").trim());
  const prev = quotaFor(previous, next.provider, next.profileId || "default");
  if (next.provider === "deepseek" && next.available && next.canRefreshBalance && prev?.credits &&
      (prev.accountLabel || "") === (next.accountLabel || "") &&
      (prev.workspaceId || "") === (next.workspaceId || "") && (prev.accountId || "") === (next.accountId || "") &&
      Number(prev.credits.updatedAt) > Number(next.credits?.updatedAt || 0)) {
    return { ...prev, stale: true, balanceRefreshed: false };
  }
  if (hasValue(next)) return next;
  if (!hasValue(prev) || (prev.workspaceId || "") !== (next.workspaceId || "") ||
      (prev.accountId || "") !== (next.accountId || "")) return next;
  if (next.provider === "deepseek" && (!next.available || next.canRefreshBalance !== true ||
      (prev.accountLabel || "") !== (next.accountLabel || ""))) return next;
  return { ...prev, stale: true };
}

export function sameDraft(draft, text, attachments) {
  return draft.text === text && draft.attachments.length === attachments.length &&
    draft.attachments.every((item, i) => item === attachments[i]);
}

export function canQueueAfterSteer(error) {
  if (error?.uncertain) return false;
  const status = Number(error?.status);
  const code = String(error?.code || error?.data?.error?.code || "");
  if (![400, 409, 422, 501].includes(status)) return false;
  if (code) return ["thread_busy", "active_turn", "external_writer", "writer_conflict", "steer_unsupported", "unsupported_steer"].includes(code);
  return /(?:steer|引导).{0,16}(?:not supported|unsupported|不支持)|不支持.{0,8}引导|already has an active writer|当前会话有正在进行的任务/i.test(error.message || "");
}

// History belongs to one visit. Keep it separate from the live window so a
// repeated older prompt cannot consume an optimistic message or update state.
export function createHistory() {
  let cursor = "", older = [], recent = [], pending = false;
  const visited = new Set();
  const key = value => value == null ? "" : String(value);
  function prependUnique(batch, tail) {
    const known = new Set(tail.map(t => t.id).filter(Boolean));
    const accepted = [];
    for (const t of batch) {
      if (!t || (t.id && known.has(t.id))) continue;
      if (t.id) known.add(t.id);
      accepted.push(t);
    }
    return accepted.concat(tail);
  }
  return {
    get cursor() { return cursor; },
    get pending() { return pending; },
    get prefix() { return older; },
    sync(turns, nextCursor) {
      if (!older.length && !pending && !visited.size) cursor = key(nextCursor);
      const ids = new Set(turns.map(t => t.id).filter(Boolean));
      if (older.length || pending || visited.size) {
        const overlap = recent.findIndex(t => t.id && ids.has(t.id));
        if (overlap > 0) older = older.concat(recent.slice(0, overlap));
        older = older.filter(t => !t.id || !ids.has(t.id));
      }
      recent = turns;
    },
    async load(read) {
      if (!cursor || pending) return false;
      pending = true;
      const before = cursor;
      try {
        const page = await read(before);
        const batch = page.thread?.turns;
        if (!Array.isArray(batch)) throw Error("历史记录格式错误");
        const all = prependUnique(batch, older.concat(recent));
        older = all.slice(0, all.length - recent.length);
        visited.add(before);
        const next = key(page.nextCursor);
        cursor = visited.has(next) ? "" : next;
        return true;
      } finally {
        pending = false;
      }
    },
  };
}
