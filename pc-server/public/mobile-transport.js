// All API traffic must stay under the selected relay instance, including
// background probes. Only read receipts are retried after an ambiguous POST.
export function mobileBase(pathname = globalThis.location?.pathname || "") {
  return pathname.match(/^\/i\/[^/]+(?=\/|$)/)?.[0] || "";
}

const replyRoutes = new Set(["/api/server-request", "/api/approval"]);
const deliveryRoutes = new Set(["/api/turn", "/api/thread/new", "/api/thread/queue", ...replyRoutes]);
// These reads use POST for their filters. A stalled probe must not prevent failover.
const probeRoutes = new Set([
  "/api/thread/files/probe", "/api/quotas/refresh",
  "/apps/cantor-harness-balance/api/balance", "/apps/cantor-session-state/api/status",
]);
const etagSnapshotRoute = /^\/api\/(?:threads(?:\/search)?|thread(?:\/(?:turn|file))?|providers|quotas)(?:\?|$)/;
const MAX_ETAG_CACHE_ENTRIES = 48;
const MAX_ETAG_CACHE_CHARS = 1_000_000;

function cloneCachedJson(value) {
  try {
    if (typeof structuredClone === "function") return structuredClone(value);
  } catch {}
  return JSON.parse(JSON.stringify(value));
}

export function createId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (v) => v.toString(16).padStart(2, "0")).join("");
}

export function createMobileTransport({
  base = mobileBase(), fetchImpl = (...args) => fetch(...args), makeId = createId,
  wait = (ms) => new Promise((done) => setTimeout(done, ms)),
  storage = () => globalThis.sessionStorage,
} = {}) {
  const storageKey = "cantor-pending-v1:" + base;
  const outstanding = new Map();
  const sending = new Set();
  let pendingWrites = 0;
  const etagCache = new Map();
  let checking = false;
  try {
    const saved = JSON.parse(storage()?.getItem(storageKey) || "[]");
    for (const item of saved) {
      if (item?.id && Date.now() - item.time < 86_400_000) outstanding.set(item.id, item);
    }
  } catch {}
  function save() {
    try {
      storage()?.setItem(storageKey, JSON.stringify([...outstanding.values()].slice(-12)));
    } catch {}
  }
  function forget(id) {
    outstanding.delete(id);
    save();
  }
  function setEtagCache(path, etag, data) {
    if (etagCache.has(path)) etagCache.delete(path);
    else if (etagCache.size >= MAX_ETAG_CACHE_ENTRIES) {
      const oldest = etagCache.keys().next().value;
      if (oldest !== undefined) etagCache.delete(oldest);
    }
    etagCache.set(path, { etag, data: cloneCachedJson(data) });
  }
  async function request(path, body, timeoutMs) {
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), timeoutMs);
    const useEtag = body === undefined && etagSnapshotRoute.test(path);
    const cachedEtag = useEtag ? etagCache.get(path) : null;
    try {
      const fetchOpts = {
        credentials: "same-origin", signal: controller.signal, cache: "no-store",
        ...(replyRoutes.has(path) || path === "/api/delivery/status" || path === "/api/thread/prefs" ||
          path === "/api/thread/queue/cancel" ? { priority: "high" } : {}),
        ...(body === undefined
          ? (cachedEtag?.etag ? { headers: { "If-None-Match": cachedEtag.etag } } : {})
          : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      };
      const res = await fetchImpl(base + path, fetchOpts);
      if (res.status === 304 && cachedEtag) {
        etagCache.delete(path);
        etagCache.set(path, cachedEtag);
        return cloneCachedJson(cachedEtag.data);
      }
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch {}
      if (!res.ok) {
        const gateway = [502, 503, 504].includes(res.status);
        const message = data?.error?.message || data?.message || (gateway
          ? "电脑连接暂时不可用，请稍后重试（HTTP " + res.status + "）" : "HTTP " + res.status);
        throw Object.assign(new Error(message), { status: res.status, data, code: data?.error?.code });
      }
      if (!data || typeof data !== "object") {
        throw Object.assign(new Error("未收到有效数据，请检查线路和配对状态"), { code: "invalid_response" });
      }
      if (useEtag && text.length <= MAX_ETAG_CACHE_CHARS) {
        const respEtag = res.headers?.get?.("etag") || "";
        if (respEtag) setEtagCache(path, respEtag, data);
      }
      return data;
    } catch (error) {
      if (controller.signal.aborted) {
        throw Object.assign(new Error("等待电脑响应超时"), { name: "AbortError", code: "transport_timeout" });
      }
      throw error;
    } finally {
      clearTimeout(deadline);
    }
  }

  async function get(path) {
    const limit = path.startsWith("/api/models?") ? 6_000
      : path.startsWith("/api/thread/queue?") ? 4_000
      : path.startsWith("/api/thread/activity?") ? 6_000
      : path.startsWith("/api/thread?") || path.startsWith("/api/thread/file?") ? 30_000
      : path.startsWith("/api/wechat/inbox") ? 5_000 : 15_000;
    // Some GET endpoints consume a token or perform a download. Retry only
    // read-only snapshots and only after an explicit gateway failure.
    const snapshot = /^\/api\/(?:models|threads(?:\/search)?|thread(?:\/(?:activity|turn))?|providers|quotas|wechat\/inbox)(?:\?|$)/.test(path);
    const deadline = Date.now() + limit;
    for (let attempt = 0; ; attempt++) {
      try {
        return await request(path, undefined, Math.max(1, deadline - Date.now()));
      } catch (err) {
        const pause = [300, 1000][attempt];
        if (!snapshot || ![502, 503, 504].includes(err.status) || !pause ||
            err.code || Date.now() + pause >= deadline) throw err;
        await wait(pause);
      }
    }
  }

  async function lookup(id) {
    const receipt = await request("/api/delivery/status", { clientRequestId: id }, 3_000);
    if (receipt.state === "accepted" || receipt.state === "rejected") forget(id);
    return receipt;
  }

  async function post(path, body = {}) {
    if (!deliveryRoutes.has(path)) {
      const timeout = path === "/api/thread/prefs" && body.choiceStamp ? 4_000
        : path === "/api/thread/upload" ? 120_000 : path === "/api/wechat/capture" ? 600_000
        : path === "/api/thread/queue/cancel" ? 8_000 : path === "/api/voice/transcribe" ? 45_000 : 30_000;
      if (probeRoutes.has(path)) return request(path, body, timeout);
      pendingWrites++;
      try {
        return await request(path, body, timeout);
      } finally {
        pendingWrites--;
      }
    }
    const id = makeId();
    outstanding.set(id, { id, time: Date.now() });
    sending.add(id);
    save();
    try {
      const wire = Array.isArray(body.images) ? {
        ...body,
        images: body.images.map(img => img?.uploadRef ? { name: img.name, uploadRef: img.uploadRef } : img),
      } : body;
      const result = await request(path, { ...wire, clientRequestId: id }, replyRoutes.has(path) ? 12_000 : 40_000);
      forget(id);
      return result;
    } catch (error) {
      const status = Number(error?.status || 0);
      if (status >= 400 && status < 500 && status !== 408 && error.code !== "delivery_uncertain") {
        forget(id);
        throw error;
      }
      // The caller may already have started a turn even if the network failed.
      for (const pause of [0, 450, 1_100]) {
        if (pause) await wait(pause);
        const receipt = await lookup(id).catch(() => null);
        if (receipt?.state === "accepted") return { ...receipt.result, recovered: true };
        if (receipt?.state === "rejected") throw error;
        // Old hosts accept answers without recording a receipt. A missing
        // receipt is not permission to repeat a choice or an approval.
        if (replyRoutes.has(path) && receipt?.state === "missing") {
          forget(id);
          break;
        }
        if (receipt?.state === "uncertain") break;
      }
      throw Object.assign(new Error("暂时无法确认电脑是否收到，请先核对会话，避免重复发送"), {
        cause: error, code: "delivery_uncertain", uncertain: true,
      });
    } finally {
      sending.delete(id);
    }
  }

  async function recover(onResult) {
    if (checking) return;
    checking = true;
    try {
      await Promise.all([...outstanding.values()].map(async ({ id, time }) => {
        if (sending.has(id)) return;
        if (Date.now() - time >= 86_400_000) { forget(id); return; }
        const receipt = await lookup(id).catch(() => null);
        if (receipt?.state === "accepted" || receipt?.state === "rejected") onResult(receipt);
      }));
    } finally {
      checking = false;
    }
  }
  // Include uncertain deliveries even after the POST has stopped waiting for a reply.
  function hasOutstanding() {
    return pendingWrites > 0 || sending.size > 0 || outstanding.size > 0;
  }
  return { get, post, recover, hasOutstanding };
}
