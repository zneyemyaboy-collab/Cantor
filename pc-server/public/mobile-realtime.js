export function bindMobileRealtime({ connect, probe, bindEvents, onState, onSync, onOffline,
  backgroundEnabled = () => false,
  document, window, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let heartbeatMs = 35_000;
  const graceMs = 12_000;
  const handshakeMs = 12_000;
  let source = null;
  let lastActivity = 0;
  let bootId = "";
  let connected = false;
  let previouslyConnected = false;
  let retryDelay = 1_000;
  let retryTimer;
  let watchdog;
  let silenceProbe;
  let graceTimer;
  let outageSince;
  let alerted = false;
  let healthRequest;
  let resuming = false;
  let networkChanged = false;
  let lifecycle = 0;
  let activityVersion = 0;

  const isVisible = () => document.visibilityState !== "hidden";
  // Native notification clients can reconnect while the WebView is runnable.
  // Ordinary browser tabs and phones with alerts disabled stay quiet.
  const canConnect = () => isVisible() || (backgroundEnabled() && window.navigator?.onLine !== false);
  const checkHealth = () => {
    if (healthRequest) return healthRequest;
    const pending = Promise.resolve().then(probe).catch(() => null).finally(() => {
      if (healthRequest === pending) healthRequest = undefined;
    });
    healthRequest = pending;
    return pending;
  };

  function closeSource() {
    clearTimer(watchdog);
    clearTimer(silenceProbe);
    const old = source;
    source = null;
    old?.close();
  }

  function stopGraceTimer() {
    clearTimer(graceTimer);
    graceTimer = undefined;
  }

  function ensureGraceTimer() {
    if (graceTimer != null || !isVisible() || outageSince === undefined) return;
    const timer = setTimer(async () => {
      const outage = outageSince;
      const epoch = lifecycle;
      if (!isVisible() || outage === undefined) return;
      const result = await checkHealth();
      if (graceTimer !== timer || epoch !== lifecycle || !isVisible()) return;
      graceTimer = undefined;
      if (outageSince !== outage) return ensureGraceTimer();
      if (!result && !alerted) {
        alerted = true;
        onState("error");
        onOffline();
      } else if (result && alerted) {
        recoveredHttp();
      } else if (result) {
        onSync({ httpOnly: true });
      }
      ensureGraceTimer();
    }, graceMs);
    graceTimer = timer;
  }

  function queueRetry() {
    if (!canConnect() || source || retryTimer != null) return;
    const delay = isVisible() ? Math.min(retryDelay, 15_000) : Math.max(5_000, retryDelay);
    retryTimer = setTimer(open, delay);
    retryDelay = Math.min(delay * 2, isVisible() ? 15_000 : 60_000);
  }

  function disconnect() {
    closeSource();
    connected = false;
    onState(alerted ? "error" : "reconnecting");
    if (outageSince === undefined) outageSince = now();
    ensureGraceTimer();
    queueRetry();
  }

  function armWatchdog() {
    clearTimer(watchdog);
    watchdog = setTimer(disconnect, Math.max(0, lastActivity + heartbeatMs - now()));
    clearTimer(silenceProbe);
    if (!bootId || !source) return;
    // One missed ping may be harmless. Only replace a quiet stream early
    // when a separate lightweight request confirms a different server boot.
    const current = source;
    const seen = activityVersion;
    const epoch = lifecycle;
    silenceProbe = setTimer(async () => {
      if (!isVisible() || !connected || source !== current || seen !== activityVersion || epoch !== lifecycle) return;
      const result = await checkHealth();
      if (!isVisible() || !connected || source !== current || seen !== activityVersion || epoch !== lifecycle) return;
      if (result?.bootId && result.bootId !== bootId) {
        connected = false;
        onState("reconnecting");
        open();
      }
    }, heartbeatMs === 25_000 ? 13_000 : 18_000);
  }

  function activity(id) {
    activityVersion++;
    networkChanged = false;
    const restarted = Boolean(id && bootId && id !== bootId);
    if (id) bootId = id;
    lastActivity = now();
    armWatchdog();
    if (connected && !restarted) return;
    const recovered = previouslyConnected || outageSince !== undefined;
    connected = true;
    previouslyConnected = true;
    retryDelay = 1_000;
    outageSince = undefined;
    alerted = false;
    stopGraceTimer();
    onState("online");
    if (recovered || restarted) onSync({ restarted });
  }

  function open() {
    clearTimer(retryTimer);
    retryTimer = undefined;
    if (!canConnect()) return;
    closeSource();
    try {
      source = connect();
    } catch {
      disconnect();
      return;
    }
    const current = source;
    lastActivity = now();
    // The server sends ready immediately. Waiting for two missed pings only
    // makes sense after the stream has actually delivered an event.
    watchdog = setTimer(disconnect, handshakeMs);

    const listen = (name, handler, lifecycle = false) => {
      current.addEventListener(name, (event) => {
        if (source !== current) return;
        if (!lifecycle) {
          let id = "";
          if (name === "ready" || name === "ping") {
            try {
              const packet = JSON.parse(event.data || "{}");
              id = packet.bootId;
              // Give two full ping intervals plus five seconds of jitter.
              // Older servers still send every 15s and omit the interval.
              if (name === "ready") heartbeatMs = packet.heartbeatMs === 10_000 ? 25_000 : 35_000;
            } catch {}
          }
          activity(id);
        }
        handler?.(event);
      });
    };

    listen("error", disconnect, true);
    listen("host_offline", disconnect, true);
    listen("ping");
    listen("message");
    bindEvents(listen);
  }

  function recoveredHttp() {
    // Some public lines have healthy HTTP without streaming support.
    alerted = false;
    outageSince = now();
    onState("reconnecting");
    onSync();
  }

  async function resume() {
    if (!isVisible() || resuming) return;
    ensureGraceTimer();
    resuming = true;
    const current = source;
    const epoch = lifecycle;
    const seen = activityVersion;
    const result = await checkHealth();
    if (epoch !== lifecycle) return;
    resuming = false;
    if (!isVisible() || current !== source) return;
    if (seen !== activityVersion && connected) {
      onSync();
      return;
    }
    if (current && !connected && now() - lastActivity < handshakeMs) {
      // A pageshow, online and visibilitychange burst must not keep closing
      // the same in-progress handshake. Its own deadline bounds this wait.
      if (result && alerted) recoveredHttp();
    } else if (!result) {
      // A short-lived HTTP failure is not a loss of a stream that delivered
      // an event within one heartbeat. Its silence watchdog remains armed.
      const pingMs = heartbeatMs === 25_000 ? 10_000 : 15_000;
      if (current && connected && !networkChanged && now() - lastActivity < pingMs) return;
      if (current || outageSince === undefined) disconnect();
      else queueRetry();
    } else {
      if (alerted) recoveredHttp();
      const newBoot = Boolean(result.bootId && bootId && result.bootId !== bootId);
      const needsStream = !connected || !source || networkChanged || now() - lastActivity >= heartbeatMs || newBoot;
      if (needsStream) {
        if (!alerted) onState("reconnecting");
        connected = false;
        open();
      } else {
        onSync();
      }
    }
  }

  function invalidateProbe() {
    lifecycle++;
    if (!isVisible() || healthRequest) stopGraceTimer();
    healthRequest = undefined;
    resuming = false;
  }

  document.addEventListener("visibilitychange", () => {
    if (!isVisible()) {
      invalidateProbe();
      clearTimer(retryTimer);
      retryTimer = undefined;
      queueRetry();
    } else {
      clearTimer(retryTimer);
      retryTimer = undefined;
      retryDelay = 1_000;
      void resume();
    }
  });
  window.addEventListener("offline", () => {
    invalidateProbe();
    networkChanged = true;
    disconnect();
  });
  window.addEventListener("online", () => {
    // A previous TCP connection may remain half open after a handoff.
    if (now() - lastActivity >= 1_000) networkChanged = true;
    if (!isVisible()) queueRetry();
    else void resume();
  });
  window.addEventListener("pageshow", resume);
  open();
  // A manual retry uses the same health probe and single-flight guards.
  return { resume };
}

const TRANSIENT_CAPTURE_STATUSES = new Set([502, 503, 504, 520, 522, 524, 530]);

export function isWeChatCaptureNetworkError(err) {
  if (!err) return false;
  const status = Number(err.status || 0);
  if (status > 0) return TRANSIENT_CAPTURE_STATUSES.has(status);
  const msg = String(err.message || err || "");
  const name = String(err.name || "");
  if (name === "TypeError" || name === "AbortError") return true;
  return /failed to fetch|load failed|network|timeout|timed out|aborted|connection|reset|offline|断|超时/i.test(msg);
}

export async function recoverWeChatCaptureResult({
  captureRequestId = "",
  baselineId = "",
  baselineCreatedAtMs = 0,
  fetchInbox,
  maxWaitMs = 55_000,
  intervalMs = 2_000,
  now = Date.now,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  onPoll = null,
  onProgress = null,
} = {}) {
  const deadline = now() + Math.max(0, Number(maxWaitMs) || 0);
  let attempt = 0;
  let lastInbox = null;
  while (true) {
    attempt += 1;
    try {
      onPoll?.(attempt);
      const inbox = await fetchInbox();
      if (inbox && typeof inbox === "object") {
        lastInbox = inbox;
        if (inbox.activeProgress?.active && (!captureRequestId || inbox.activeProgress.captureRequestId === captureRequestId)) {
          onProgress?.(inbox.activeProgress);
        }
        const items = Array.isArray(inbox.items) ? inbox.items : [];
        const receipt = inbox.captureResult;
        if (captureRequestId && receipt?.captureRequestId === captureRequestId &&
            receipt.pending !== true && typeof receipt.ok === "boolean") {
          // A negative receipt is terminal as well. Never replace it with an
          // earlier success from the same or another phone.
          return { recovered: true, attempts: attempt, res: { ...receipt, config: inbox.config, items } };
        }
        const top = captureRequestId
          ? items.find(item => item.captureRequestId === captureRequestId) : items[0];
        if (top && top.id) {
          const topCreated = Number(top.createdAtMs || 0);
          const isNewAfterBaseline = captureRequestId
            ? top.captureRequestId === captureRequestId
            : baselineId && top.id !== baselineId && (baselineCreatedAtMs <= 0 || topCreated >= baselineCreatedAtMs);
          if (isNewAfterBaseline) {
            return {
              recovered: true,
              attempts: attempt,
              res: {
                ...top,
                config: inbox.config,
                items,
              },
            };
          }
        }
      }
    } catch {}
    if (now() >= deadline) {
      return { recovered: false, attempts: attempt, lastInbox };
    }
    const waitMs = Math.min(Math.max(1, intervalMs), Math.max(0, deadline - now()));
    if (waitMs > 0) await sleep(waitMs);
  }
}

// A capture POST can stay open even after a startup or disk failure. Make
// exactly one attempt and allow only the matching receipt to complete it.
export function watchWeChatCapture({
  captureRequestId, send, fetchInbox, onProgress, onWaiting,
  currentPercent = () => 0, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  return new Promise((resolve, reject) => {
    let timer, ended = false, reading = false, disconnected = false;
    let launched = false, lastLive = now();
    let navigation = null, readingMessages = false;
    const start = lastLive;
    const finish = (value, error) => {
      if (ended) return;
      ended = true;
      clearTimer(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const schedule = delay => {
      clearTimer(timer);
      if (!ended) timer = setTimer(check, delay);
    };
    async function check() {
      if (ended || reading) return;
      reading = true;
      try {
        const reply = await recoverWeChatCaptureResult({ captureRequestId, fetchInbox, maxWaitMs: 0, now });
        if (ended) return;
        if (reply.recovered) return finish(reply);
        const inbox = reply.lastInbox;
        const current = inbox?.activeProgress;
        const live = current?.active && current.captureRequestId === captureRequestId;
        const pending = inbox?.captureResult?.captureRequestId === captureRequestId && inbox.captureResult.pending;
        const elapsed = now() - start;
        if (live) {
          onProgress?.(current);
          lastLive = now();
          const pct = Number(current.pct);
          if (pct >= 34 || current.stage === "ready" || current.stage === "downloading" ||
              current.stage === "downloaded" || current.filePct != null) readingMessages = true;
          if (!readingMessages && pct >= 12 && pct < 34) {
            // An old host can keep returning the same pending 26% snapshot
            // after its worker has exited. Polling is not forward progress.
            if (navigation?.pct !== pct) navigation = {pct, since: now()};
            else if (now() - navigation.since >= 30_000) {
              return finish(null, Object.assign(
                new Error("电脑定位微信超过 30 秒，已停止等待，原草稿已保留。请先查看抓取记录，避免重复操作。"),
                { isRecoveredTimeout: true },
              ));
            }
          }
        }
        if ((live && Number(current.pct) >= 12) || currentPercent() >= 12) launched = true;
        // 12% is the first window lookup. A real file download may take minutes.
        const stalled = !launched && elapsed >= 30_000;
        const missing = !live && now() - lastLive >= 45_000;
        if (stalled || missing || elapsed >= 610_000) {
          const message = stalled && live ? "电脑采集程序启动超时，请检查电脑和存储设备。"
            : pending ? "电脑尚未完成这批记录，已停止等待。稍后可在抓取记录里查看。"
            : "暂时无法确认电脑端的结果。请先查看抓取记录，避免重复操作。";
          return finish(null, Object.assign(new Error(message), { isRecoveredTimeout: true }));
        }
        if (!live || !launched) onWaiting?.({ elapsed, live, pending, launched });
      } catch (error) {
        return finish(null, error);
      } finally {
        reading = false;
      }
      schedule(disconnected ? 2_000 : launched ? 8_000 : 3_000);
    }
    schedule(5_000);
    Promise.resolve().then(send).then(res => finish({ res, recovered: false }), err => {
      if (ended) return;
      if (!isWeChatCaptureNetworkError(err)) return finish(null, err);
      disconnected = true;
      if (!reading) schedule(0);
    });
  });
}
