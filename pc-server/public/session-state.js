// Share one small read per visible client. Large thread snapshots are only
// refreshed on transitions. Streaming from Cantor's own writer takes priority.
export function createSessionState({ get, post, changed, now = Date.now }) {
  let source = null;
  let pending = null;
  let nextCheck = 0;
  let lastGood = 0;
  let active = new Map();
  let workspaces = new Map();

  function update(entries, bindings) {
    const next = new Map();
    for (const item of entries) {
      if (/^deepseek:default:[\w.-]{1,150}$/.test(item?.id) && item.cursor && item.turnId) next.set(item.id, item);
    }
    const dirs = new Map();
    for (const binding of bindings || []) {
      if (binding?.id?.startsWith("codex:") && binding.from && binding.to) dirs.set(binding.id, binding);
    }
    const ids = new Set([...next.keys(), ...active.keys(), ...dirs.keys(), ...workspaces.keys()]);
    for (const id of ids) {
      if (active.get(id)?.turnId === next.get(id)?.turnId &&
          workspaces.get(id)?.to === dirs.get(id)?.to) ids.delete(id);
    }
    active = next;
    workspaces = dirs;
    if (ids.size) changed(ids);
  }

  async function read() {
    if (!source) {
      const info = await get("api/apps");
      if (info?.desktopActivity?.instanceId) {
        source = { id: info.desktopActivity.instanceId, native: true };
      } else {
        const app = info?.apps?.find((entry) => entry.id === "cantor-session-state");
        const ids = app?.enabledInstanceIds;
        if (!Array.isArray(ids) || ids.length !== 1 || !ids[0]) {
          nextCheck = now() + 60_000;
          if (active.size || workspaces.size) update([], []);
          return;
        }
        source = { id: ids[0], native: false };
      }
    }
    const result = source.native ? await get("api/threads/desktop-activity")
      : await post("apps/cantor-session-state/api/status", { instanceId: source.id });
    if (!result?.ok || result.instanceId !== source.id || !Array.isArray(result.active)) throw new Error("Session host changed");
    lastGood = now();
    update(result.active, source.native ? [] : result.workspaces);
  }

  function poll() {
    if (pending || now() < nextCheck) return pending;
    nextCheck = now() + 1000;
    pending = read().catch(() => {
      source = null;
      if (now() - lastGood >= 8000) update([], []);
    }).finally(() => { pending = null; });
    return pending;
  }

  // Only a matching old directory on the exact configured thread is relocated.
  function workspaceKey(value) {
    if (typeof value !== "string") return "";
    const path = value.replace(/^\\\\\?\\/, "");
    return /^[a-z]:[\\/]/i.test(path)
      ? path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() : path;
  }

  // Refresh visible rows immediately when the observer reports a boundary.
  // The full list/read then reconciles content, timestamps and final outcomes.
  function syncRow(thread) {
    if (!thread?.id) return false;
    const observed = active.has(thread.id);
    if (observed && !thread.live) {
      thread.live = true;
      thread.desktopLive = true;
      return true;
    }
    if (!observed && thread.desktopLive) {
      thread.live = false;
      thread.desktopLive = false;
      return true;
    }
    return false;
  }

  function apply(thread, data = null) {
    if (!thread?.id) return;
    const dir = workspaces.get(thread.id);
    if (dir && workspaceKey(thread.cwd) === workspaceKey(dir.from)) thread.cwd = dir.to;
    const observed = active.get(thread.id);
    // Native server responses already include the freshest state.
    if (source?.native || !observed || thread.live || data?.activity?.status === "running") return;
    thread.live = true;
    thread.desktopLive = true;
    if (data) {
      data.activity = observation(observed);
      data.activityCursor = observed.cursor;
    }
  }

  function observation({ turnId, startedAt, updatedAt }) {
    return { turnId, startedAt, updatedAt, status: "running", phase: "DeepSeek Harness 桌面端执行中" };
  }

  function activity(id, response, cursor) {
    const item = active.get(id);
    if (!item || !response || response.live || source?.native) return response;
    return { ...response, live: true, desktopLive: true, cursor: item.cursor, changed: cursor !== item.cursor,
      activity: observation(item) };
  }
  return { poll, apply, activity, syncRow };
}
