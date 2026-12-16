// A file is confined to the selected PC. Do not pass credentials or partial
// content to another origin, relay instance, thread or redirected login page.
export function isThreadDownload(raw, base, origin) {
  try {
    const url = new URL(raw, origin);
    return url.origin === origin && !url.username && !url.password &&
      url.pathname === base + "/api/thread/file" && url.searchParams.get("mode") === "raw" &&
      url.searchParams.get("download") === "1" && !!url.searchParams.get("threadId") && !!url.searchParams.get("path");
  } catch { return false; }
}

const MiB = 1024 * 1024;
const firstRange = 64 * 1024;
const maxRange = 8 * MiB;
const overlapLimit = 8192;

// Some routes hold back a response until all bytes of that response arrive.
// Start with a short, high-priority request. Aim for about six seconds per
// response on a buffering route, ramping up quickly on a streaming connection.
function nextRange(bytes, elapsedMs, streaming) {
  const factor = streaming ? 4 : Math.min(4, 6000 / Math.max(1, elapsedMs));
  return Math.max(firstRange, Math.min(maxRange, Math.round(bytes * factor)));
}
const pauses = [350, 900, 1800, 3500, 6500, 10000];
const error = (message, retry = false, after = 0) => Object.assign(new Error(message), { retry, after });
const cancelled = () => Object.assign(new Error("已取消下载"), { name: "AbortError" });

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(cancelled());
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() { clearTimeout(timer); reject(cancelled()); }
    signal.addEventListener("abort", abort, { once: true });
  });
}

function downloadName(url, disposition = "") {
  let original = "";
  try {
    const encoded = /(?:^|;)\s*filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
    if (encoded) original = decodeURIComponent(encoded);
  } catch {}
  try {
    original ||= new URL(url, "https://local.invalid").searchParams.get("path") || "";
  } catch {}
  return original.split(/[\/\\]/).pop().replace(/[\u0000-\u001f<>:"|?*\u202a-\u202e]/g, "_").trim();
}

function checkHeaders(res, url) {
  const { status, headers } = res;
  if ([401, 403].includes(status) || res.type === "opaqueredirect" || res.redirected) {
    throw error("请确认电脑配对和文件访问权限");
  }
  if (status === 404 || status === 410) throw error("找不到原文件，请检查电脑上的文件位置");
  if (status === 416 && headers.get("Content-Range") === "bytes */0") throw error("原文件为空，未保存文件");
  if (status === 416 || status === 412) throw error("原文件已变化，请重新下载");
  if (status !== 206 && status !== 200) {
    const seconds = Number(headers.get("Retry-After")) || 0;
    throw error("下载暂时不可用（HTTP " + status + "）", [408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 530].includes(status),
      Math.min(30000, seconds * 1000));
  }
  const type = (headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (/^(text\/html|application\/(?:json|xhtml\+xml))$/.test(type) && !/^attachment\b/i.test(headers.get("Content-Disposition") || "")) {
    throw error("线路返回了网页或错误信息，未保存文件");
  }
  const length = headers.get("Content-Length");
  const size = length != null && /^\d+$/.test(length) && !headers.get("Content-Encoding") ? Number(length) : null;
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(headers.get("Content-Range") || "");
  if ((status === 206) !== Boolean(range)) throw error("下载范围不完整，未保存文件");
  const [start, end, total] = range ? range.slice(1).map(Number) : [0, size - 1, size];
  if (![start, end, total].every(Number.isSafeInteger) || total < 0 || end >= total ||
      (range && start > end) || (size != null && size !== end - start + 1)) {
    throw error("文件长度无法核实，未保存文件");
  }
  const tag = headers.get("ETag") || headers.get("Last-Modified") || "";
  const name = downloadName(url, headers.get("Content-Disposition") || "");
  if (!total && !/\.(txt|log|csv|md)$/i.test(name)) throw error("原文件为空，未保存文件");
  if (status === 206 && end + 1 < total && !tag) throw error("无法核对分段文件的版本，请重新下载");
  return { start, end, total, type, tag, name };
}

// Keep only one small batch of JS buffers. Larger immutable blocks can move to
// the WebView's blob store. A timeout is measured since the last byte, not the
// first click. Never append bytes to a different revision or to an HTTP 200.
export function createFileTransfer(url, {
  request = (...args) => fetch(...args), wait = delay, stallMs = 18000, headerMs = 16000,
} = {}) {
  const blocks = [];
  const tail = new Uint8Array(overlapLimit);
  let rangeSize = firstRange;
  let pending = [], buffered = 0, received = 0, info = null, busy = false;
  function reset() {
    blocks.length = 0;
    pending = [];
    buffered = received = 0;
    rangeSize = firstRange;
    info = null;
  }
  function flush() {
    if (buffered) blocks.push(new Blob(pending));
    pending = [];
    buffered = 0;
  }
  function progress(report, retry = 0, reason = "", waiting = "") {
    report({ received, total: info?.total ?? null, retry, reason, waiting });
  }
  function append(bytes) {
    // A ring retains the last 8 KiB for the next validator check. No need to
    // create or read a Blob over the entire growing file for each segment.
    const keep = bytes.subarray(-overlapLimit);
    const at = (received + bytes.length - keep.length) % overlapLimit;
    tail.set(keep.subarray(0, overlapLimit - at), at);
    tail.set(keep.subarray(overlapLimit - at));
    pending.push(bytes);
    received += bytes.length;
    buffered += bytes.length;
    if (buffered >= MiB) flush();
  }
  async function readOnce(signal, report) {
    // A weak ETag is not valid for If-Range. For older Cantor hosts, compare
    // it plus the total and a small overlap before accepting resumed bytes.
    if (received && !info?.tag) reset();
    // Even a proxy returning shorter ranges must still send fresh bytes.
    const previousRange = info ? info.end - info.start + 1 : 0;
    const overlap = Math.min(overlapLimit, received, Math.floor(previousRange / 2));
    const start = received - overlap;
    const end = Math.min(start + rangeSize, info?.total ?? Infinity) - 1;
    const headers = { Range: "bytes=" + start + "-" + end };
    if (start && info?.tag.startsWith('"')) headers["If-Range"] = info.tag;
    const controller = new AbortController();
    const started = performance.now();
    let reader, rejectAbort, headersReady = false, firstByteAt;
    // Only retain the current read. A long stream can have many tiny reads,
    // and some WebViews won't settle a read immediately when cancelled.
    const interruptible = operation => new Promise((resolve, reject) => {
      rejectAbort = reject;
      operation.then(resolve, reject);
    });
    const abort = () => {
      rejectAbort?.(cancelled());
      controller.abort();
      try { reader?.cancel()?.catch(() => {}); } catch {}
    };
    signal.addEventListener("abort", abort, { once: true });
    let timer = setTimeout(abort, headerMs);
    const notice = setTimeout(() => {
      if (firstByteAt == null && !controller.signal.aborted) {
        progress(report, 0, "", headersReady ? "正在等文件数据…" : "正在等电脑响应…");
      }
    }, 2500);
    try {
      const res = await interruptible(request(url, {
        signal: controller.signal, headers, credentials: "same-origin", cache: "no-store",
        redirect: "manual", priority: received ? "auto" : "high",
      }));
      if (controller.signal.aborted) throw cancelled();
      headersReady = true;
      const next = checkHeaders(res, url);
      if (info && (info.total !== next.total || info.tag !== next.tag)) throw error("原文件已更新，请重新下载");
      if (res.status === 200) {
        // Some proxies strip Range. Reuse the full response from byte zero.
        reset();
      } else if (next.start !== start || next.end > end || next.end + 1 <= received) {
        throw error("返回的文件范围不匹配，请重新下载");
      }
      info = next;
      progress(report);
      if (!info.total) return;
      if (!res.body?.getReader) throw error("未收到文件内容", true);
      reader = res.body.getReader();
      const checkLength = res.status === 206 ? overlap : 0;
      let pos = 0;
      clearTimeout(timer);
      timer = setTimeout(abort, stallMs);
      for (;;) {
        const { done, value } = await interruptible(reader.read());
        if (controller.signal.aborted) throw cancelled();
        if (done) break;
        if (!value?.byteLength) continue;
        firstByteAt ??= performance.now();
        clearTimeout(timer);
        timer = setTimeout(abort, stallMs);
        let off = 0;
        while (pos < checkLength && off < value.byteLength) {
          if (tail[(start + pos++) % overlapLimit] !== value[off++]) throw error("断点处内容已变化，请重新下载");
        }
        const bytes = value.subarray(off);
        if (!bytes.length) continue;
        if (received + bytes.length > next.end + 1) throw error("下载内容超过声明长度，未保存文件");
        append(bytes);
        progress(report);
      }
      if (received !== next.end + 1) throw error("网络中断，文件尚未收全", true);
      const finished = performance.now();
      rangeSize = nextRange(next.end - next.start + 1, finished - started, finished - firstByteAt > 200);
    } catch (err) {
      if (signal.aborted) throw cancelled();
      if (controller.signal.aborted || err?.name === "AbortError") {
        throw error(!headersReady ? "电脑响应超时" : received ? "传输停顿超时" : "首段数据超时", true);
      }
      if (err instanceof TypeError || err?.name === "NetworkError") throw error("下载连接中断", true);
      throw err;
    } finally {
      clearTimeout(timer);
      clearTimeout(notice);
      signal.removeEventListener("abort", abort);
      controller.abort();
      try { reader?.releaseLock(); } catch {}
    }
  }

  async function receive(signal, report = () => {}) {
    if (busy) throw error("该文件正在下载");
    busy = true;
    let failures = 0, watermark = received;
    try {
      while (!info || received < info.total) {
        if (signal.aborted) throw cancelled();
        try {
          await readOnce(signal, report);
        } catch (err) {
          if (signal.aborted) throw cancelled();
          if (!err.retry) { reset(); throw err; }
          // A stream that stops after receiving progress is resumable. A
          // persistent outage gets a finite budget and a manual Continue button.
          if (received >= watermark + MiB && info?.tag) {
            watermark = received;
            failures = 0;
          }
          rangeSize = Math.max(firstRange, Math.floor(rangeSize / 4));
          if (failures >= pauses.length) throw err;
          progress(report, failures + 1, err.message);
          await wait(Math.max(pauses[failures++], err.after || 0), signal);
        }
      }
      if (signal.aborted) throw cancelled();
      flush();
      const blob = new Blob(blocks, { type: info.type || "application/octet-stream" });
      if (blob.size !== info.total) throw error("文件大小校验失败");
      return blob;
    } finally {
      busy = false;
    }
  }
  return { receive, get received() { return received; }, get filename() { return info?.name || ""; } };
}

// Acknowledge exactly one chunk at a time. The phone chooses its own cache
// path and the document picker owns the final destination. No paths in JS.
export async function saveToHarmony(blob, name, { host, id, read, signal, progress = () => {}, timeoutMs = 20000 }) {
  const bridge = host.HarmonyBridge;
  let pending, completed = false;
  const onAbort = () => pending?.reject(cancelled());
  const failed = () => error("无法写入手机，请检查空间后再保存");
  function send(action, at, value, expected) {
    if (signal.aborted) throw cancelled();
    return new Promise((resolve, reject) => {
      pending = { resolve, reject, expected, action };
      pending.timer = setTimeout(() => reject(error("手机保存响应超时，请检查目标文件")), action === "save" ? 300000 : timeoutMs);
      if (!bridge.saveFileBlock(id, action, at, value)) reject(failed());
    }).finally(() => {
      clearTimeout(pending.timer);
      pending = null;
    });
  }
  const ack = host.LoomaFileSaveAck = (key, status, next) => {
    if (key !== id || !pending) return;
    if (status === "cancelled") return pending.reject(cancelled());
    if (status !== (pending.action === "save" ? "saved" : "next") || next !== pending.expected) {
      pending.reject(failed());
    } else pending.resolve();
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    if (signal.aborted) throw cancelled();
    if (!bridge.saveFileBlock(id, "start", blob.size, name)) throw failed();
    let offset = 0;
    do {
      const slice = blob.slice(offset, offset + 256 * 1024);
      const data = await read(slice);
      const comma = data.indexOf(",");
      if (comma < 0 || !data.slice(0, comma).endsWith(";base64")) throw failed();
      await send("part", offset, data.slice(comma + 1), offset + slice.size);
      offset += slice.size;
      progress(offset);
    } while (offset < blob.size);
    await send("save", offset, "", offset);
    completed = true;
  } finally {
    signal.removeEventListener("abort", onAbort);
    if (!completed) {
      try { bridge.saveFileBlock(id, "cancel", 0, ""); } catch {}
    }
    if (host.LoomaFileSaveAck === ack) delete host.LoomaFileSaveAck;
  }
}

export function createDownloadPanel({ root, base, toast, makeId, read, hold }) {
  const name = root.querySelector("strong"), detail = root.querySelector("small");
  const action = root.querySelector("button"), close = root.querySelector("[data-dismiss]");
  const link = root.querySelector("a");
  const queue = [];
  let active, expiry = 0;
  const format = n => n >= MiB ? (n / MiB).toFixed(1) + " MB" : Math.ceil(n / 1024) + " KB";

  function paint(label, fraction = 0) {
    detail.textContent = label;
    root.style.setProperty("--transfer", Math.floor(100 * fraction) + "%");
    root.hidden = false;
  }
  function remove(job) {
    if (job !== active) return;
    clearTimeout(expiry);
    active = null;
    job.controller?.abort();
    job.release?.();
    if (job.objectUrl) {
      const url = job.objectUrl;
      // Let the WebView's local download retain the blob before revoking it.
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    root.hidden = true;
    link.onclick = null;
    link.removeAttribute("href");
    if (queue.length) start(queue.shift());
  }
  function allowRetry(job, label, button) {
    job.paused = true;
    // An unavailable route with no recoverable bytes should not pin the
    // WebView to the failed line for the lifetime of the retry banner.
    if (!job.blob && !job.transfer.received && !queue.length) {
      job.release?.();
      job.release = null;
    }
    paint(label, job.blob ? 1 : job.fraction || 0);
    action.textContent = button;
    action.hidden = false;
    close.setAttribute("aria-label", "关闭下载");
    expiry = setTimeout(() => remove(job), 600000);
  }
  function offerBlob(job) {
    // Local previews keep their own origin protections. The saving link
    // should always download, even for HTML or SVG deliverables.
    job.objectUrl = URL.createObjectURL(job.blob.slice(0, job.blob.size, "application/octet-stream"));
    link.href = job.objectUrl;
    link.download = job.name;
    link.hidden = false;
    link.textContent = "保存";
    job.paused = true;
    close.setAttribute("aria-label", "关闭下载");
    paint("已收全 · " + format(job.blob.size), 1);
    link.onclick = () => {
      clearTimeout(expiry);
      job.handedOff = true;
      link.textContent = "再次保存";
      paint("已请求保存 · " + format(job.blob.size), 1);
      expiry = setTimeout(() => remove(job), queue.length ? 800 : 20000);
    };
    expiry = setTimeout(() => remove(job), 600000);
    // Old Harmony builds need a real user gesture on a local blob URL.
    // Don't start another network request through their download delegate.
    if (typeof window.HarmonyBridge?.downloadFile !== "function") link.click();
  }
  async function run(job) {
    clearTimeout(expiry);
    job.paused = false;
    job.controller = new AbortController();
    const { signal } = job.controller;
    let paintedAt = 0, showNext = true;
    action.hidden = link.hidden = true;
    close.setAttribute("aria-label", "取消下载");
    name.textContent = job.name;
    paint(job.blob ? "准备保存…" : job.transfer.received ?
      "继续下载 · 已接收 " + format(job.transfer.received) : "正在请求首段…", job.fraction || 0);
    try {
      job.blob ||= await job.transfer.receive(signal, ({ received, total, retry, reason, waiting }) => {
        if (active !== job) return;
        const now = performance.now();
        if (!showNext && !retry && !waiting && now - paintedAt < 160 && received !== total) return;
        showNext = !received || Boolean(retry || waiting);
        paintedAt = now;
        job.fraction = total ? received / total : 0;
        const progress = received ? format(received) + " / " + format(total) : "";
        if (retry) {
          const message = received ? "保留 " + format(received) : reason.replace("下载暂时不可用（", "").replace("）", "");
          paint(message + " · 正在重试 " + retry + "/" + pauses.length, job.fraction);
        } else if (waiting) {
          paint(progress ? progress + " · 等待下一段…" : waiting, job.fraction);
        } else {
          paint(progress || "正在接收首段…", job.fraction);
        }
      });
      if (active !== job || signal.aborted) return;
      job.name = job.transfer.filename || job.name;
      name.textContent = job.name;
      if (typeof window.HarmonyBridge?.saveFileBlock !== "function") return offerBlob(job);
      paint("正在暂存到手机…", 1);
      await saveToHarmony(job.blob, job.name, {
        host: window, id: makeId(), read, signal,
        progress: offset => {
          if (offset === job.blob.size && active === job) paint("请选择保存位置", 1);
        },
      });
      if (active === job) {
        toast("已保存到手机文件");
        remove(job);
      }
    } catch (err) {
      if (active !== job) return;
      if (job.blob) {
        allowRetry(job, err.name === "AbortError" ? "已取消保存 · 文件已收全" : "保存未确认，请检查手机空间或位置", "再保存");
      } else {
        if (!err.retry) job.fraction = 0;
        allowRetry(job, err.retry && job.transfer.received ?
          "已暂停 · 保留 " + format(job.transfer.received) : err.message, err.retry ? "继续" : "重试");
      }
    }
  }
  function start(job) {
    active = job;
    // Replacing the WebView on failover would also discard a paused
    // transfer or a verified blob waiting for its save picker.
    if (!job.release) void hold(new Promise(resolve => { job.release = resolve; }));
    void run(job);
  }
  action.onclick = () => { if (active?.paused) start(active); };
  close.onclick = () => { if (active) remove(active); };
  return (url, filename) => {
    if (!isThreadDownload(url, base, window.location.origin)) return false;
    if (active?.url === url) {
      if (active.paused && !active.objectUrl) start(active);
      else if (active.objectUrl) link.click();
      else toast("正在下载，请勿重复点击");
      return true;
    }
    if (queue.some(q => q.url === url)) { toast("该文件已在下载队列"); return true; }
    const job = { url, name: downloadName(url) || filename, transfer: createFileTransfer(url) };
    if (!active) start(job);
    else if (active.handedOff) {
      queue.push(job);
      remove(active);
    } else if (queue.length < 9) {
      queue.push(job);
      toast("已排队 · 前面还有 " + queue.length + " 个文件");
    } else toast("下载队列已满，请稍后再试");
    return true;
  };
}
