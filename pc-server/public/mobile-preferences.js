// Only reversible model and reasoning choices enter this queue. Never coalesce
// or replay permission changes, paid speed tiers, approvals or model commands.
const same = (prefs, patch) => prefs && (!patch.model || patch.model === prefs.model) &&
  (prefs.reasoningEffort ?? "") === patch.effort;
const transient = e => !e?.status || [408, 502, 503, 504, 520, 522, 524, 530].includes(e.status);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Balance updates also broadcast profiles_updated. Keep a warm catalog only
// for the same installed account, endpoint, workspace and plan. Never persist
// profile data in web storage or borrow speed tiers from a different profile.
export function retainModelCatalogs(catalogs, times, previous, incoming) {
  const identity = p => JSON.stringify([p.home, p.modelProvider, p.endpointHost, p.identityLabel, p.account,
    p.profileType, p.protocol, p.installed, p.needsLogin, p.health?.disabled, p.quota?.workspaceId, p.quota?.planLabel]);
  const accounts = new Map();
  if (Array.isArray(incoming)) for (const p of incoming) {
    if (p?.provider && p.id && p.installed !== false && !p.needsLogin && !p.health?.disabled) {
      accounts.set(p.provider + ":" + p.id, identity(p));
    }
  }
  const keep = new Set();
  for (const p of previous) {
    const key = p.provider + ":" + p.id;
    if (accounts.get(key) === identity(p)) keep.add(key);
  }
  for (const key of catalogs.keys()) if (!keep.has(key)) catalogs.delete(key);
  for (const key of times.keys()) if (!keep.has(key)) times.delete(key);
}

export function createModelSync({ write, changed, confirmed, failed, clientId, wait = sleep }) {
  const jobs = new Map();
  const recent = new Map();
  let sequence = 0;

  function project(thread) {
    const patch = jobs.get(thread?.id)?.desired;
    if (!patch) return thread;
    return {
      ...thread, reasoningEffort: patch.effort,
      ...(patch.model ? { model: patch.model, serviceTier: patch.model === thread.model ? thread.serviceTier : "" } : {}),
    };
  }

  function remember(threadId, prefs, sent) {
    const prev = recent.get(threadId);
    recent.delete(threadId);
    if (recent.size >= 128) recent.delete(recent.keys().next().value);
    recent.set(threadId, { sent, prefs, prev: prev?.sent, at: Date.now() });
  }

  // A matching event may arrive before the mobile POST returns through the
  // tunnel. Older hosts have no stamp, so also verify the exact saved fields.
  function observe(threadId, prefs, stamp) {
    if (!prefs) return false;
    const job = jobs.get(threadId);
    const last = recent.get(threadId);
    if (stamp && stamp.client === clientId && stamp.sequence <= (last?.sent.stamp.sequence || 0)) return true;
    if (last && Date.now() - last.at < 30000 && prefs.updatedAt && prefs.updatedAt < last.prefs.updatedAt) return true;
    if (job?.active && (!stamp || (stamp.client === clientId && stamp.sequence === job.active.stamp.sequence)) &&
        same(prefs, job.active.patch)) {
      job.accept?.({ ok: true, prefs, threadId });
      return true;
    }
    // A previous POST can beat its own ordered SSE echo on the old host.
    if (!stamp && last?.prev && Date.now() - last.at < 5000 &&
        (prefs.updatedAt || 0) <= (last.prefs.updatedAt || 0) &&
        same(prefs, last.prev.patch) && !same(prefs, last.sent.patch)) return true;
    return false;
  }

  async function drain(threadId, job) {
    let failure;
    try {
      while (job.desired) {
        const patch = job.desired;
        const stamp = { client: clientId, sequence: ++sequence };
        const sent = job.active = { patch, stamp };
        const echoed = new Promise(resolve => { job.accept = resolve; });
        let reply;
        for (let i = 0; i < 2; i++) {
          try {
            reply = await Promise.race([write(threadId, patch, stamp), echoed]);
            break;
          } catch (err) {
            if (job.desired !== patch) break;
            if (i || !transient(err) || err.code === "invalid_response") throw err;
            // Give the event channel a chance to acknowledge a lost response.
            reply = await Promise.race([wait(350).then(() => null), echoed]);
            if (reply || job.desired !== patch) break;
          }
        }
        job.accept = null;
        const valid = reply?.ok && (!reply.threadId || reply.threadId === threadId) && same(reply.prefs, patch);
        if (valid) {
          remember(threadId, reply.prefs, sent);
          confirmed(threadId, reply.prefs, patch);
        } else if (job.desired === patch) {
          throw Object.assign(new Error("电脑端未确认所选档位"), { code: "unconfirmed" });
        }
        if (job.desired === patch || (valid && same(reply.prefs, job.desired))) break;
      }
    } catch (err) {
      failure = err;
    } finally {
      jobs.delete(threadId);
      changed(threadId);
    }
    if (failure) failed(threadId, failure, transient(failure));
    return !failure;
  }

  function select(threadId, change) {
    if (!threadId || typeof change?.effort !== "string" || typeof (change.model ?? "") !== "string" ||
        Object.keys(change).some(k => k !== "model" && k !== "effort")) {
      throw new TypeError("Invalid model preference");
    }
    const existing = jobs.get(threadId);
    if (existing) {
      // Preserve an in-flight model switch when a later gesture changes only
      // its effort. Keep at most one pending selection, even during a long drag.
      existing.desired = { ...existing.desired, ...change };
      changed(threadId);
      return existing.done;
    }
    const job = { desired: { ...change } };
    jobs.set(threadId, job);
    job.done = Promise.resolve().then(() => drain(threadId, job));
    changed(threadId);
    return job.done;
  }
  return { select, observe, project, pending: id => jobs.has(id), settled: id => jobs.get(id)?.done ?? Promise.resolve(true) };
}
