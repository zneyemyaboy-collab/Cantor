import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { defaultDataDir } from "./instance-identity.mjs";

export function queuedTurnsPath(dataDir = defaultDataDir()) {
  return resolve(dataDir, "queued-turns.json");
}

async function writeJsonAtomic(filePath, payload) {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  try {
    await writeFile(tempPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    await rename(tempPath, filePath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

export function createQueuedTurnQueue({
  deliver,
  canDeliver = () => true,
  isRetryable,
  onEvent = () => {},
  retryMs = 1_500,
  autoStart = true,
  initialEntries = [],
  filePath = "",
} = {}) {
  const queues = new Map();
  const claimedIds = new Set();
  let closed = false;
  let draining = null;
  let timer = null;
  let writeChain = Promise.resolve();

  const snapshotEntries = () => [...queues.values()].flat();

  const persist = () => {
    if (!filePath) return;
    const entries = snapshotEntries().map((entry) => ({ ...entry }));
    writeChain = writeChain.catch(() => {}).then(async () => {
      try {
        await writeJsonAtomic(filePath, { version: 1, entries });
      } catch (cause) {
        throw Object.assign(new Error("队列未能写入磁盘，请检查存储空间与权限", { cause }),
          { code: "queue_persist_failed", status: 503 });
      }
    });
    // Synchronous mutations have a separate flush() barrier for HTTP acknowledgements.
    void writeChain.catch(() => {});
  };

  const schedule = () => {
    if (closed || !autoStart || timer || !queues.size) return;
    timer = setTimeout(async () => {
      timer = null;
      await drainOnce();
      schedule();
    }, retryMs);
    timer.unref?.();
  };

  const removeById = (threadId, id) => {
    const entries = queues.get(threadId) || [];
    const index = entries.findIndex((item) => item?.id === id);
    if (index < 0) return null;
    const [entry] = entries.splice(index, 1);
    if (!entries.length) queues.delete(threadId);
    if (entry) persist();
    return entry;
  };

  function claim(entry) {
    claimedIds.add(entry.id);
    entry.dispatching = true;
    persist();
  }

  function release(entry) {
    claimedIds.delete(entry.id);
    delete entry.dispatching;
  }

  function holdForReview(entry, error) {
    entry.needsReview = true;
    entry.reviewId = randomUUID();
    entry.lastRetryAt = Date.now();
    entry.lastRetryError = "发送结果未确认，已暂停。请核对会话后再编辑或取消";
    persist();
    onEvent({ type: "retry_blocked", entry, error: { code: error?.code || "", message: entry.lastRetryError } });
  }

  const dispatchHead = async ([threadId, entries]) => {
    const entry = entries[0];
    if (closed || !entry || entry.dispatching || entry.needsReview || claimedIds.has(entry.id)) return;
    try {
      if (!await canDeliver(entry)) return;
    } catch {
      return; // Recheck later. A failed probe is not evidence of an idle thread.
    }
    if (closed || entry.needsReview || queues.get(threadId)?.[0] !== entry || claimedIds.has(entry.id)) return;
    claim(entry);
    try {
      // Commit a dispatch marker before crossing the process boundary.
      await writeChain;
      if (closed) {
        release(entry);
        persist();
        return;
      }
      const result = await deliver(entry);
      release(entry);
      delete entry.lastRetryError;
      delete entry.lastRetryAt;
      removeById(threadId, entry.id);
      onEvent({ type: "started", entry, result });
    } catch (error) {
      release(entry);
      if (error?.code === "queue_persist_failed" || isRetryable?.(error)) {
        const msg = String(error?.message || error || "").trim();
        if (msg && entry.lastRetryError !== msg) {
          entry.lastRetryError = msg;
          entry.lastRetryAt = Date.now();
          onEvent({ type: "retry_blocked", entry, error: { message: msg, code: error?.code || "" } });
        }
        persist();
        return;
      }
      // Missing/failed acknowledgements are not evidence of non-delivery.
      // Keep even terminal errors visible until the user edits or cancels.
      if (error?.status >= 400 && error.status < 500 && error.status !== 408 && error.code !== "delivery_uncertain") {
        entry.needsReview = true;
        entry.reviewId = randomUUID();
        entry.reviewKind = "rejected";
        entry.lastRetryAt = Date.now();
        entry.lastRetryError = String(error?.message || "发送失败，请核对后再编辑或取消");
        persist();
        onEvent({ type: "failed", entry, error: { message: entry.lastRetryError } });
      } else {
        holdForReview(entry, error);
      }
    }
  };

  const drain = async () => {
    const pending = [...queues].values();
    // Preserve ordering within one thread without blocking every other provider.
    async function worker() {
      for (const pair of pending) await dispatchHead(pair);
    }
    await Promise.all(Array.from({ length: Math.min(4, queues.size) }, worker));
  };

  const drainOnce = async () => {
    if (draining) return draining;
    draining = drain().finally(() => { draining = null; });
    return draining;
  };

  for (const entry of initialEntries) {
    if (!entry?.id || !entry?.threadId) continue;
    const entries = queues.get(entry.threadId) || [];
    entries.push(entry);
    queues.set(entry.threadId, entries);
  }

  const api = {
    async load() {
      if (!filePath) return;
      let raw = "";
      try {
        raw = await readFile(filePath, "utf8");
      } catch (error) {
        if (error?.code === "ENOENT") return;
        throw error;
      }
      let parsed = null;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      const entries = Array.isArray(parsed?.entries) ? parsed.entries : [];
      if (!entries.length) return;
      const seen = new Set(snapshotEntries().map((item) => item.id));
      for (const entry of entries) {
        if (!entry?.id || !entry?.threadId || seen.has(entry.id)) continue;
        seen.add(entry.id);
        if (entry.dispatching) {
          delete entry.dispatching;
          entry.needsReview = true;
          entry.lastRetryError = "上次发送期间服务中断，请先核对会话，确认后再编辑或取消该消息";
        }
        if (entry.needsReview && !entry.reviewId) entry.reviewId = randomUUID();
        const list = queues.get(entry.threadId) || [];
        list.push(entry);
        queues.set(entry.threadId, list);
      }
      schedule();
    },
    async flush() {
      await writeChain;
    },
    enqueue(threadId, input) {
      const entries = queues.get(threadId) || [];
      const entry = { id: randomUUID(), threadId, createdAt: Date.now(), ...input };
      entries.push(entry);
      queues.set(threadId, entries);
      persist();
      onEvent({ type: "queued", entry, position: entries.length });
      schedule();
      return { ...entry, position: entries.length };
    },
    enqueuePriority(threadId, input) {
      const entries = queues.get(threadId) || [];
      const source = String(input?.source || "resume");
      if (source === "resume") {
        const existingResume = entries.find((item) => item?.source === "resume");
        if (existingResume) {
          return { ...existingResume, position: 1, deduplicated: true };
        }
      }
      const entry = {
        id: randomUUID(),
        threadId,
        createdAt: Date.now(),
        source,
        sourceLabel: input?.sourceLabel || "断点优先恢复",
        ...input,
      };
      entries.unshift(entry);
      queues.set(threadId, entries);
      persist();
      onEvent({ type: "queued", entry, position: 1 });
      schedule();
      return { ...entry, position: 1 };
    },
    list(threadId) {
      return [...(queues.get(threadId) || [])];
    },
    get(threadId, id) {
      const entries = queues.get(threadId) || [];
      const index = entries.findIndex((item) => item?.id === id);
      if (index < 0) return null;
      return { ...entries[index], position: index + 1 };
    },
    update(threadId, id, patch = {}) {
      const entries = queues.get(threadId) || [];
      const index = entries.findIndex((item) => item?.id === id);
      if (index < 0) return null;
      const current = entries[index];
      if (!current || claimedIds.has(current.id)) return null;
      if (patch.reviewId !== undefined && (!current.needsReview || current.reviewId !== patch.reviewId)) return null;
      if (current.needsReview && !patch.reviewId && patch.text === undefined && patch.images === undefined) return null;
      const updated = {
        ...current,
        ...(patch.text !== undefined ? { text: String(patch.text || "") } : {}),
        ...(patch.images !== undefined ? { images: Array.isArray(patch.images) ? patch.images : [] } : {}),
        ...(patch.model !== undefined ? { model: String(patch.model || "") } : {}),
        ...(patch.effort !== undefined ? { effort: String(patch.effort || "") } : {}),
        ...(patch.permissionMode !== undefined ? { permissionMode: String(patch.permissionMode || "workspace") } : {}),
        ...(patch.goalMode !== undefined ? { goalMode: Boolean(patch.goalMode) } : {}),
        updatedAt: Date.now(),
      };
      if (updated.needsReview) {
        delete updated.needsReview;
        delete updated.reviewId;
        delete updated.reviewKind;
        delete updated.lastRetryAt;
        delete updated.lastRetryError;
      }
      entries[index] = updated;
      persist();
      onEvent({ type: "updated", entry: updated, position: index + 1 });
      return { ...updated, position: index + 1 };
    },
    beginSteer(threadId, id) {
      const entry = (queues.get(threadId) || []).find((item) => item?.id === id);
      if (!entry || entry.needsReview || claimedIds.has(entry.id)) return null;
      claim(entry);
      return { ...entry };
    },
    abortSteer(id, error) {
      const entry = snapshotEntries().find((item) => item.id === id);
      if (entry && claimedIds.has(id)) {
        release(entry);
        const rejected = error?.status >= 400 && error.status < 500 && error.status !== 408
          && error.code !== "delivery_uncertain";
        if (error && !rejected && error.code !== "queue_persist_failed") holdForReview(entry, error);
        else persist();
      }
    },
    completeSteer(threadId, id, result = null) {
      if (!claimedIds.delete(id)) return false;
      const entry = removeById(threadId, id);
      if (!entry) return false;
      onEvent({ type: "steered", entry, result });
      return true;
    },
    has(threadId) {
      return (queues.get(threadId)?.length || 0) > 0;
    },
    all() {
      return [...queues.values()].flat();
    },
    cancel(threadId, id) {
      if (claimedIds.has(id)) return false;
      const entry = removeById(threadId, id);
      if (!entry) return false;
      onEvent({ type: "cancelled", entry });
      return true;
    },
    drainOnce,
    close() {
      closed = true;
      clearTimeout(timer);
      timer = null;
    },
  };
  schedule();
  return api;
}
