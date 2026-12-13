import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { copyFile, link, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(MODULE_DIR, "..", "..");
const DEFAULT_SCRIPT_PATH = resolve(REPO_ROOT, "scripts", "capture-wechat-record.ps1");

const MAX_CAPTURED_FILES = 10;
const MAX_INBOX_ITEMS = 20;
const CAPTURE_TIMEOUT_MS = 600_000;
const PROGRESS_LINE_PREFIX = "@@PROGRESS@@ ";
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp)$/i;
const BATCH_ID_RE = /^[0-9a-zA-Z_-]{10,48}$/;
const REQUEST_ID_RE = /^[a-f0-9]{32}$/;
const SELECTIONS = new Set(["auto", "latest", "record"]);

const DEFAULT_CONFIG = Object.freeze({
  autoWatch: false,
  intervalSec: 45,
  captureScreenshots: true,
  recentCount: 6,
  skipIfUserActiveSec: 15,
});

const WECHAT_HEADER_RE = /^([^\r\n:：]{1,200}?)\s+((?:\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?\s+)?\d{1,2}:\d{2}(?::\d{2})?)$/;
const WECHAT_CN_DATE_TAIL_RE = /\s+\d{4}年\d{1,2}月\d{1,2}日\s+\d{1,2}:\d{2}(?::\d{2})?$/;
const WECHAT_NON_BODY_NEXT_RE = /^(?:聊天记录|【嵌套记录|【\/嵌套记录】|(?:文件|图片|视频|语音|动画表情)(?:\s|$)|未下载(?:\s|$))/;
const WECHAT_COLON_HEADER_RE = /^([^\r\n:：]{1,36})[：:]\s*$/;
const WECHAT_DATE_SEP_RE = /^[—\-–=_]{2,}\s*\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?.*\s*[—\-–=_]{0,}$/;
const WECHAT_MEDIA_TAG_RE = /\[(?:图片|文件|视频|语音|动画表情|链接|聊天记录|位置|小程序|音乐)(?:[^\]]{0,80})\]/g;

function sanitizeFileName(rawName, fallback = "wechat-file") {
  const cleaned = basename(String(rawName || "").trim())
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned === "." || cleaned === "..") return fallback;
  if (cleaned.length <= 140) return cleaned;
  const extension = extname(cleaned).slice(0, 24).toWellFormed();
  return cleaned.slice(0, 140 - extension.length).toWellFormed() + extension;
}

function normalizeConfig(raw = {}, base = DEFAULT_CONFIG) {
  const src = raw && typeof raw === "object" ? raw : {};
  const b = base && typeof base === "object" ? base : DEFAULT_CONFIG;
  const intervalRaw = Number(src.intervalSec ?? b.intervalSec ?? 45);
  const recentRaw = Number(src.recentCount ?? b.recentCount ?? 6);
  const idleRaw = Number(src.skipIfUserActiveSec ?? b.skipIfUserActiveSec ?? 15);
  return {
    autoWatch: Boolean(src.autoWatch ?? b.autoWatch ?? false),
    intervalSec: Number.isFinite(intervalRaw) ? Math.max(20, Math.min(300, Math.round(intervalRaw))) : 45,
    captureScreenshots: (src.captureScreenshots ?? b.captureScreenshots ?? true) !== false,
    recentCount: Number.isFinite(recentRaw) ? Math.max(1, Math.min(20, Math.round(recentRaw))) : 6,
    skipIfUserActiveSec: Number.isFinite(idleRaw) ? Math.max(0, Math.min(120, Math.round(idleRaw))) : 15,
  };
}

async function computeCaptureSignature({ recordTitle = "", text = "", files = [], compareContent = false }) {
  const h = createHash("sha256");
  h.update(String(recordTitle || "").trim());
  h.update("\0");
  h.update(String(text || "").replace(/\s+/g, " ").trim());
  h.update("\0");
  const originals = files.filter(f => f.kind !== "screenshot");
  // Watcher snapshots can share the name, size and visible text even when a
  // document has been revised. Keep the extra I/O off ordinary manual grabs.
  const parts = [];
  for (const f of (text || originals.length) ? originals : files) {
    let part = `${f.kind === "screenshot" ? "screenshot" : f.name}:${f.size || 0}`;
    if (compareContent) {
      const digest = createHash("sha256");
      for await (const chunk of createReadStream(f.path)) digest.update(chunk);
      part += ":" + digest.digest("hex");
    }
    parts.push(part);
  }
  h.update(parts.sort().join("|"));
  return h.digest("hex").slice(0, 24);
}

export function formatByteSize(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function parseWeChatChatText(rawText = "") {
  const normalized = String(rawText || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();
  if (!normalized) {
    return {
      messages: [],
      senders: [],
      mediaMentions: [],
      formatted: "",
      messageCount: 0,
      isStructured: false,
    };
  }

  const lines = normalized.split("\n");
  const nonEmptyLines = lines.map((l) => l.trim()).filter(Boolean);
  let isWeixin4InlineStream = false;
  for (let i = 1; i < nonEmptyLines.length; i += 1) {
    if (WECHAT_CN_DATE_TAIL_RE.test(nonEmptyLines[i - 1]) && WECHAT_CN_DATE_TAIL_RE.test(nonEmptyLines[i])) {
      isWeixin4InlineStream = true;
      break;
    }
  }
  const messages = [];
  const senderSet = new Set();
  const mediaMentions = [];
  let current = null;
  let currentDate = "";

  const pushCurrent = () => {
    if (!current) return;
    const body = current.lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (body) {
      messages.push({
        sender: current.sender,
        time: current.time,
        body,
      });
    } else if (current.sender) {
      // 严禁丢弃微信 4.2 单行带时间戳的消息正文（如「有答题的页面呀 2026年12月9日 17:37」）
      messages.push({
        sender: "",
        time: current.time,
        body: current.sender,
      });
    }
    current = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      if (current && current.lines.length && current.lines[current.lines.length - 1] !== "") {
        current.lines.push("");
      }
      continue;
    }

    const mediaMatches = trimmed.match(WECHAT_MEDIA_TAG_RE);
    if (mediaMatches) {
      for (const tag of mediaMatches) mediaMentions.push(tag);
    }

    if (WECHAT_DATE_SEP_RE.test(trimmed)) {
      currentDate = trimmed.replace(/^[—\-–=_\s]+|[—\-–=_\s]+$/g, "");
      continue;
    }

    const hm = trimmed.match(WECHAT_HEADER_RE);
    if (hm) {
      let nextNonEmpty = "";
      for (let j = i + 1; j < lines.length; j += 1) {
        const cand = lines[j].trim();
        if (cand) { nextNonEmpty = cand; break; }
      }
      const headText = hm[1].trim();
      const rawTime = hm[2].trim();
      const time = currentDate && !/\d{4}/.test(rawTime) ? `${currentDate} ${rawTime}` : rawTime;
      const looksLikeInlineMsg = !nextNonEmpty
        || (isWeixin4InlineStream && WECHAT_CN_DATE_TAIL_RE.test(trimmed))
        || WECHAT_HEADER_RE.test(nextNonEmpty)
        || WECHAT_DATE_SEP_RE.test(nextNonEmpty)
        || WECHAT_NON_BODY_NEXT_RE.test(nextNonEmpty)
        || WECHAT_NON_BODY_NEXT_RE.test(headText)
        || !/[\p{L}\p{N}]/u.test(headText)
        || /[，。！？?!,]/.test(headText)
        || headText.length > 18;
      pushCurrent();
      if (looksLikeInlineMsg) {
        messages.push({ sender: "", time, body: headText });
      } else {
        senderSet.add(headText);
        current = { sender: headText, time, lines: [] };
      }
      continue;
    }

    const cm = trimmed.match(WECHAT_COLON_HEADER_RE);
    if (cm && cm[1].length <= 24 && !/^(?:时间|地点|主题|要求|备注|说明|附件|链接|总结|结论|引用|方式[一二三四五\d])$/.test(cm[1].trim())) {
      pushCurrent();
      const sender = cm[1].trim();
      senderSet.add(sender);
      current = { sender, time: currentDate, lines: [] };
      continue;
    }

    if (!current) {
      current = { sender: "", time: "", lines: [trimmed] };
    } else {
      current.lines.push(trimmed);
    }
  }
  pushCurrent();

  const structuredMessages = messages.filter((m) => m.sender);
  const timedInlineCount = messages.filter((m) => !m.sender && m.time).length;
  const isStructured = structuredMessages.length >= 2 || (structuredMessages.length === 1 && Boolean(structuredMessages[0].time));

  const formatted = isStructured
    ? messages.map((m) => {
      if (!m.sender) return m.time ? `（${m.time}）${m.body}` : m.body;
      const head = m.time ? `**${m.sender}**（${m.time}）` : `**${m.sender}**`;
      return m.body.includes("\n")
        ? `${head}：\n${m.body}`
        : `${head}：${m.body}`;
    }).join("\n\n")
    : (timedInlineCount >= 2
      ? messages.map((m) => (m.time ? `（${m.time}）${m.body}` : m.body)).join("\n")
      : normalized.replace(/\n{3,}/g, "\n\n"));

  return {
    messages,
    senders: [...senderSet],
    mediaMentions,
    formatted,
    messageCount: isStructured ? structuredMessages.length : (timedInlineCount >= 2 ? messages.length : lines.filter((l) => l.trim()).length),
    isStructured: isStructured || timedInlineCount >= 2,
  };
}

function runPowerShellCapture({
  scriptPath,
  mode,
  selection,
  targetKeyword,
  inboxDir,
  recentCount = 6,
  captureScreenshots = true,
  skipIfUserActiveSec = 0,
  onProgress = () => {},
}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const args = [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-STA",
      "-File",
      scriptPath,
      "-Mode",
      mode,
      "-Selection",
      selection,
      "-InboxDir",
      inboxDir,
      "-RecentCount",
      String(recentCount),
    ];
    if (captureScreenshots) args.push("-CaptureScreenshots");
    if (skipIfUserActiveSec > 0) {
      args.push("-SkipIfUserActiveSec", String(skipIfUserActiveSec));
    }
    const child = spawn("powershell.exe", args, {
      windowsHide: true,
      // Keep private search text out of command-line arguments and logs.
      env: { ...process.env, CANTOR_WECHAT_TARGET_KEYWORD: targetKeyword },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let lineBuf = "";
    const payloadLines = [];
    let stderrBuf = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      rejectPromise(Object.assign(new Error("电脑微信采集超时（请确认微信未被弹窗阻塞）"), { status: 504 }));
    }, CAPTURE_TIMEOUT_MS);

    const handleLine = (rawLine) => {
      const line = String(rawLine || "").replace(/^\uFEFF/, "").trim();
      if (!line) return;
      if (line.startsWith(PROGRESS_LINE_PREFIX)) {
        try {
          const prog = JSON.parse(line.slice(PROGRESS_LINE_PREFIX.length));
          if (typeof prog?.pct === "number" || prog?.label) {
            onProgress({
              active: true,
              pct: Math.max(0, Math.min(100, Math.round(Number(prog.pct || 0)))),
              label: String(prog.label || "").trim(),
              ...(prog.stage ? { stage: String(prog.stage) } : {}),
              ...(prog.fileName ? { fileName: String(prog.fileName) } : {}),
              ...(Number.isFinite(Number(prog.downloadedBytes)) ? { downloadedBytes: Number(prog.downloadedBytes) } : {}),
              ...(Number.isFinite(Number(prog.totalBytes)) ? { totalBytes: Number(prog.totalBytes) } : {}),
              ...(Number.isFinite(Number(prog.filePct)) ? { filePct: Number(prog.filePct) } : {}),
              ...(Number.isFinite(Number(prog.speedBps)) ? { speedBps: Number(prog.speedBps) } : {}),
              ...(Number.isFinite(Number(prog.fileIndex)) ? { fileIndex: Number(prog.fileIndex) } : {}),
              ...(Number.isFinite(Number(prog.fileTotal)) ? { fileTotal: Number(prog.fileTotal) } : {}),
            });
          }
        } catch {}
        return;
      }
      payloadLines.push(line);
    };

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      if (settled) return;
      lineBuf += chunk;
      let nl;
      while ((nl = lineBuf.indexOf("\n")) >= 0) {
        handleLine(lineBuf.slice(0, nl));
        lineBuf = lineBuf.slice(nl + 1);
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      if (stderrBuf.length < 4000) stderrBuf += chunk;
    });
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(Object.assign(new Error(`无法启动微信采集脚本：${err.message}`), { status: 500 }));
    });
    child.on("close", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (lineBuf.trim()) handleLine(lineBuf);
      for (let i = payloadLines.length - 1; i >= 0; i -= 1) {
        const s = payloadLines[i];
        const j = s.indexOf("{");
        if (j < 0) continue;
        try {
          resolvePromise(JSON.parse(s.slice(j)));
          return;
        } catch {}
      }
      const detail = String(stderrBuf || payloadLines.join(" ") || "采集脚本无输出").trim().slice(0, 260);
      rejectPromise(Object.assign(new Error(`电脑微信采集失败：${detail}`), { status: 500 }));
    });
  });
}

export class WeChatImportService {
  #dataDir;
  #scriptPath;
  #captureRunner;
  #platform;
  #onNewItem;
  #onProgress;
  #config = { ...DEFAULT_CONFIG };
  #items = [];
  #lastSeenSignature = "";
  #lastPollAt = "";
  #lastPollNote = "";
  #timer = null;
  #closed = false;
  #inFlight = null;
  #inFlightId = "";
  #inFlightKey = "";
  #inFlightProgress = null;
  #receipts = new Map();
  #saveTail = Promise.resolve();

  constructor({
    dataDir,
    scriptPath = DEFAULT_SCRIPT_PATH,
    captureRunner = runPowerShellCapture,
    platform = process.platform,
    onNewItem = () => {},
    onProgress = () => {},
  } = {}) {
    this.#dataDir = String(dataDir || "").trim();
    this.#scriptPath = scriptPath;
    this.#captureRunner = captureRunner;
    this.#platform = platform;
    this.#onNewItem = onNewItem;
    this.#onProgress = onProgress;
  }

  getInboxRoot() {
    return resolve(this.#dataDir, "wechat-inbox");
  }

  #stateFilePath() {
    return resolve(this.getInboxRoot(), "state.json");
  }

  async load() {
    try {
      const raw = await readFile(this.#stateFilePath(), "utf8");
      const parsed = JSON.parse(raw);
      this.#config = normalizeConfig(parsed?.config, DEFAULT_CONFIG);
      this.#items = Array.isArray(parsed?.items) ? parsed.items.slice(0, MAX_INBOX_ITEMS) : [];
      this.#receipts.clear();
      if (Array.isArray(parsed?.receipts)) {
        for (const entry of parsed.receipts.slice(-2 * MAX_INBOX_ITEMS)) {
          if (REQUEST_ID_RE.test(entry?.captureRequestId)) this.#receipts.set(entry.captureRequestId, entry);
        }
      }
      this.#lastSeenSignature = String(parsed?.lastSeenSignature || "").trim();
    } catch {
      this.#config = { ...DEFAULT_CONFIG };
      this.#items = [];
      this.#receipts.clear();
      this.#lastSeenSignature = "";
    }
    this.#syncWatchTimer();
  }

  #saveState() {
    const root = this.getInboxRoot();
    const target = this.#stateFilePath();
    const tmp = `${target}.${randomUUID().slice(0, 8)}.tmp`;
    const body = JSON.stringify({
      config: this.#config,
      lastSeenSignature: this.#lastSeenSignature,
      items: this.#items.slice(0, MAX_INBOX_ITEMS),
      receipts: [...this.#receipts.values()],
    }, null, 2);
    const task = this.#saveTail.then(async () => {
      await mkdir(root, { recursive: true });
      try {
        await writeFile(tmp, body, "utf8");
        await rename(tmp, target);
      } finally {
        await rm(tmp, { force: true }).catch(() => {});
      }
    });
    this.#saveTail = task.catch(() => {});
    return task;
  }

  getPublicConfig() {
    return {
      ...this.#config,
      lastPollAt: this.#lastPollAt,
      lastPollNote: this.#lastPollNote,
      unreadCount: this.#items.filter((it) => !it.imported).length,
    };
  }

  listItems() {
    return this.#items.slice(0, MAX_INBOX_ITEMS);
  }

  getActiveProgress() {
    if (!this.#inFlight || !this.#inFlightProgress || !this.#inFlightProgress.active) return null;
    return { ...this.#inFlightProgress };
  }

  // Only the matching manual request can be recovered. Do not substitute the
  // newest capture, even if both requests produced identical text.
  getCaptureResult(captureRequestId) {
    if (!captureRequestId) return null;
    if (typeof captureRequestId !== "string" || !REQUEST_ID_RE.test(captureRequestId)) {
      throw Object.assign(new Error("无效的抓取编号"), { status: 400 });
    }
    if (captureRequestId === this.#inFlightId) return { captureRequestId, pending: true };
    const item = this.#items.find(it => it.captureRequestId === captureRequestId);
    if (item) return { ...item };
    const receipt = this.#receipts.get(captureRequestId);
    if (!receipt) return null;
    return {
      captureRequestId, ok: false, text: "", files: [],
      incomplete: Boolean(receipt.incomplete),
      warning: receipt.warning || "本次抓取已过期，请重新抓取。",
    };
  }

  #rememberResult(captureRequestId, key, result) {
    if (!captureRequestId) return;
    // Successful payloads already live in the inbox. Keep only the lookup
    // key and a bounded number of failures so recovery never reopens WeChat.
    const receipt = { captureRequestId, key };
    if (!result.ok) {
      receipt.warning = result.warning || "未读取到目标消息，请检查文件传输助手。";
      receipt.incomplete = Boolean(result.incomplete);
    }
    this.#receipts.set(captureRequestId, receipt);
    if (this.#receipts.size > 2 * MAX_INBOX_ITEMS) {
      const keep = new Set(this.#items.map(it => it.captureRequestId));
      for (const id of this.#receipts.keys()) {
        if (!keep.has(id)) this.#receipts.delete(id);
        if (this.#receipts.size <= 2 * MAX_INBOX_ITEMS) break;
      }
    }
  }

  async updateConfig(patch = {}) {
    const prevWatch = this.#config.autoWatch;
    this.#config = normalizeConfig(patch, this.#config);
    if (!prevWatch && this.#config.autoWatch) {
      this.#lastPollNote = "已开启自动监听，将在电脑空闲时轮询「文件传输助手」";
    } else if (prevWatch && !this.#config.autoWatch) {
      this.#lastPollNote = "已关闭自动监听（仍可随时点按钮一键抓取）";
    }
    await this.#saveState();
    this.#syncWatchTimer();
    return this.getPublicConfig();
  }

  async ackInbox({ action = "imported", id = "" } = {}) {
    const cleanId = String(id || "").trim();
    if (action === "clear") {
      this.#items = [];
      this.#receipts.clear();
    } else if (action === "delete" && cleanId) {
      this.#receipts.delete(this.#items.find(it => it.id === cleanId)?.captureRequestId);
      this.#items = this.#items.filter((it) => it.id !== cleanId);
    } else if (cleanId) {
      for (const it of this.#items) {
        if (it.id === cleanId) it.imported = true;
      }
    }
    await this.#saveState();
    return {
      ok: true,
      config: this.getPublicConfig(),
      items: this.listItems(),
    };
  }

  async resolveInboxFile(batchId = "", fileName = "") {
    const cleanBatch = String(batchId || "").trim();
    const cleanName = basename(String(fileName || "").trim());
    if (!BATCH_ID_RE.test(cleanBatch) || !cleanName || cleanName === "." || cleanName === "..") {
      throw Object.assign(new Error("无效的微信暂存文件参数"), { status: 400 });
    }
    const root = resolve(this.getInboxRoot());
    const full = resolve(root, cleanBatch, cleanName);
    if (!full.toLowerCase().startsWith(`${root.toLowerCase()}${sep}`)) {
      throw Object.assign(new Error("禁止越界访问暂存目录外文件"), { status: 403 });
    }
    const st = await stat(full).catch(() => null);
    if (!st?.isFile()) {
      throw Object.assign(new Error("暂存文件不存在或已清理"), { status: 404 });
    }
    return { path: full, name: cleanName, size: st.size };
  }

  #syncWatchTimer() {
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
    if (this.#closed || !this.#config.autoWatch || this.#platform !== "win32") return;
    const ms = this.#config.intervalSec * 1000;
    this.#timer = setInterval(() => {
      if (this.#inFlight || this.#closed) return;
      void this.captureFromDesktop({
        mode: "transfer",
        captureScreenshots: this.#config.captureScreenshots,
        recentCount: this.#config.recentCount,
        skipIfUserActiveSec: this.#config.skipIfUserActiveSec,
        fromWatcher: true,
      }).catch((err) => {
        this.#lastPollAt = new Date().toISOString();
        this.#lastPollNote = `轮询异常：${String(err?.message || "").slice(0, 80)}`;
      });
    }, ms);
    if (typeof this.#timer.unref === "function") {
      this.#timer.unref();
    }
  }

  close() {
    this.#closed = true;
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
  }

  async captureFromDesktop({
    selection = "auto",
    targetKeyword = "",
    captureScreenshots,
    recentCount,
    skipIfUserActiveSec = 0,
    fromWatcher = false,
    captureRequestId = "",
  } = {}) {
    if (this.#closed) throw Object.assign(new Error("微信采集已关闭"), { status: 503 });
    if (typeof captureRequestId !== "string" || (captureRequestId && !REQUEST_ID_RE.test(captureRequestId))) {
      throw Object.assign(new Error("无效的抓取编号"), { status: 400 });
    }
    if (!SELECTIONS.has(selection)) throw Object.assign(new Error("无效的抓取范围"), { status: 400 });
    if (typeof targetKeyword !== "string" || /[\u0000-\u001f\u007f]/.test(targetKeyword) ||
        targetKeyword.trim().length > 100) {
      throw Object.assign(new Error("抓取关键词应为 100 字以内的单行文字"), { status: 400 });
    }
    targetKeyword = targetKeyword.trim();
    const key = createHash("sha256").update(JSON.stringify([
      selection, targetKeyword, captureScreenshots, recentCount,
    ])).digest("hex");
    if (captureRequestId) {
      const pending = this.#inFlightId === captureRequestId;
      const existing = this.getCaptureResult(captureRequestId);
      if (existing) {
        const priorKey = pending ? this.#inFlightKey : this.#receipts.get(captureRequestId)?.key;
        if (priorKey ? key !== priorKey : selection !== "auto" || targetKeyword) {
          throw Object.assign(new Error("该抓取编号已用于其他目标，请重新发起抓取"), { status: 409 });
        }
        if (pending) return this.#inFlight;
        return { ...existing, config: this.getPublicConfig(), items: this.listItems() };
      }
    }
    if (this.#inFlight) {
      if (fromWatcher) return { ok: true, skipped: true, skipReason: "busy" };
      throw Object.assign(new Error("电脑正在采集另一批记录，请稍后再试"), { status: 409 });
    }
    const batchId = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19) + "_" + randomUUID().slice(0, 12);
    const batchDir = resolve(this.getInboxRoot(), batchId);
    const job = this.#runCapture({
      captureRequestId, key, batchId, batchDir, selection, targetKeyword,
      captureScreenshots: captureScreenshots !== undefined ? Boolean(captureScreenshots) : this.#config.captureScreenshots,
      recentCount: normalizeConfig({ recentCount }, this.#config).recentCount,
      skipIfUserActiveSec: Math.max(0, Number(skipIfUserActiveSec || 0)),
      fromWatcher: Boolean(fromWatcher),
    });
    this.#inFlight = job;
    this.#inFlightId = captureRequestId;
    this.#inFlightKey = key;
    try {
      return await job;
    } finally {
      if (this.#inFlight === job) {
        this.#inFlight = null;
        this.#inFlightId = "";
        this.#inFlightKey = "";
        this.#inFlightProgress = null;
      }
    }
  }

  async #runCapture(options) {
    const { captureRequestId, key, batchDir, batchId, selection, targetKeyword, fromWatcher } = options;
    if (this.#platform !== "win32") {
      throw Object.assign(new Error("电脑微信合规采集当前仅支持 Windows 桌面端"), { status: 400 });
    }
    const emitProg = (prog) => {
      if (fromWatcher) return;
      const payload = { ...prog, captureRequestId, mode: "transfer", at: Date.now() };
      this.#inFlightProgress = payload.active ? payload : null;
      try { this.#onProgress(payload); } catch {}
    };
    const root = this.getInboxRoot();
    if (!BATCH_ID_RE.test(batchId) || dirname(batchDir) !== root || basename(batchDir) !== batchId) {
      throw new Error("无效的微信暂存目录");
    }
    await mkdir(root, { recursive: true });
    await mkdir(batchDir);
    let retained = false;
    try {
      emitProg({ active: true, pct: 6, label: "正在启动「文件传输助手」采集…" });
      const raw = await this.#captureRunner({
        scriptPath: this.#scriptPath,
        mode: "transfer",
        selection,
        targetKeyword,
        inboxDir: batchDir,
        recentCount: options.recentCount,
        captureScreenshots: options.captureScreenshots,
        skipIfUserActiveSec: options.skipIfUserActiveSec,
        onProgress: emitProg,
      });
      this.#lastPollAt = new Date().toISOString();
      if (fromWatcher && raw?.skipped) {
        this.#lastPollNote = "检测到你正在使用电脑，本轮自动轮询已避让";
        return { ok: true, skipped: true, skipReason: String(raw.skipReason || "skipped") };
      }

      emitProg({ active: true, pct: 96, label: "正在整理聊天文本与附件…" });
      const entry = await this.#buildEntry(raw, options);
      if (!entry.ok) {
        this.#lastPollNote = entry.warning.slice(0, 80);
        this.#rememberResult(captureRequestId, key, entry);
        if (captureRequestId) await this.#saveState();
        emitProg({ active: false, pct: 0, label: entry.warning, error: true });
        return { ...entry, config: this.getPublicConfig(), items: this.listItems() };
      }

      if (fromWatcher && (!this.#lastSeenSignature || this.#lastSeenSignature === entry.signature)) {
        const seeded = !this.#lastSeenSignature;
        this.#lastPollNote = seeded ? "已建立基线，等待你转发下一条新需求" : "监听正常，暂无新消息";
        if (seeded) {
          this.#lastSeenSignature = entry.signature;
          await this.#saveState();
        }
        return { ok: true, [seeded ? "seeded" : "unchanged"]: true };
      }
      // A targeted search for an older record must not move the watcher
      // baseline away from the most recent transfer.
      if (selection === "auto" && !targetKeyword) this.#lastSeenSignature = entry.signature;
      // Never evict another phone's receipt because the contents match.
      const previous = this.#items.filter(it => it.captureRequestId || it.signature !== entry.signature);
      this.#items = [entry, ...previous].slice(0, MAX_INBOX_ITEMS);
      this.#rememberResult(captureRequestId, key, entry);
      retained = entry.files.length > 0;
      this.#lastPollNote = (fromWatcher ? "已自动抓回：" : "手动抓回：") + (entry.recordTitle || entry.sourceWindow || "新内容");
      await this.#saveState();
      if (fromWatcher) {
        this.#onNewItem(entry);
        return { ...entry, isNew: true };
      }
      emitProg({ active: false, pct: 100, label: "抓取完成" });
      return { ...entry, config: this.getPublicConfig(), items: this.listItems() };
    } catch (err) {
      const warning = err?.status === 504 ? "电脑微信采集超时，请检查微信窗口后重试。" : "电脑微信采集未完成，请检查微信窗口后重试。";
      emitProg({ active: false, pct: 0, label: warning, error: true });
      if (captureRequestId && !this.#items.some(it => it.captureRequestId === captureRequestId)) {
        this.#rememberResult(captureRequestId, key, { ok: false, warning });
        await this.#saveState().catch(() => {});
      }
      throw err;
    } finally {
      // Only remove the unique staging folder created above. Never remove a
      // source file, a previous batch, or a path referenced by a chat prompt.
      if (!retained) await rm(batchDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  }

  async #buildEntry(raw, { captureRequestId, selection, targetKeyword, batchId, batchDir, fromWatcher }) {
    const failed = (warning, incomplete = false) => ({
      captureRequestId, selection, ok: false, incomplete, text: "", files: [], warning,
    });
    const rawText = String(raw?.text || "").trim();
    const rawWarning = String(raw?.warning || "").trim();
    if (!raw?.ok || raw?.incomplete || raw?.skipped) {
      return failed(rawWarning || "未能完整读取目标消息，请检查文件传输助手。", Boolean(raw?.incomplete));
    }
    if ((raw.selection ?? "auto") !== selection || (targetKeyword && raw.targetMatched !== true)) {
      return failed("未确认抓取目标匹配，已保留原内容。");
    }
    if (selection === "record" && (raw.isMergedRecord !== true || !rawText)) {
      return failed("未读取到完整的合并聊天记录，请确认已转发到文件传输助手。", true);
    }

    const rawFiles = Array.isArray(raw.files) ? raw.files : [];
    const warnings = rawWarning ? [rawWarning] : [];
    const stagedFiles = [];
    const usedNames = new Set();
    let unavailable = 0;
    let excess = 0;
    for (const item of rawFiles) {
      if (stagedFiles.length >= MAX_CAPTURED_FILES) { excess++; continue; }
      const srcPath = typeof item === "string" ? item : String(item?.path || "").trim();
      const st = srcPath && await stat(srcPath).catch(() => null);
      if (!st || !st.isFile() || st.size <= 0) { unavailable++; continue; }

      const preferred = sanitizeFileName(item?.name || basename(srcPath), `file-${stagedFiles.length + 1}`);
      const ext = extname(preferred);
      const stem = ext ? preferred.slice(0, -ext.length) : preferred;
      let suffix = 1;
      let fileName, finalPath;
      for (;;) {
        fileName = suffix === 1 ? preferred : `${stem}_${suffix}${ext}`;
        suffix++;
        if (usedNames.has(fileName.toLowerCase())) continue;
        finalPath = resolve(batchDir, fileName);
        if (dirname(finalPath) !== batchDir) throw new Error("无效的附件名称");
        if (resolve(srcPath) === finalPath) break;
        try {
          await link(srcPath, finalPath);
          break;
        } catch (linkErr) {
          if (linkErr?.code === "EEXIST") continue;
          try {
            await copyFile(srcPath, finalPath, constants.COPYFILE_EXCL);
            break;
          } catch (err) {
            if (err.code !== "EEXIST") throw err;
          }
        }
      }
      usedNames.add(fileName.toLowerCase());
      const kind = item?.kind === "screenshot" ? "screenshot" : "file";
      const isImage = kind === "screenshot" || IMAGE_EXT_RE.test(fileName);
      stagedFiles.push({
        path: finalPath,
        batchId,
        name: fileName,
        size: st.size,
        sizeLabel: formatByteSize(st.size),
        kind,
        isImage,
        previewUrl: `/api/wechat/file?batch=${encodeURIComponent(batchId)}&name=${encodeURIComponent(fileName)}`,
      });
    }

    if (unavailable) warnings.push(`${unavailable} 个附件未找到或为空。`);
    if (excess) warnings.push(`${excess} 个附件超出本次 ${MAX_CAPTURED_FILES} 个附件上限。`);
    if (!rawText && !stagedFiles.length) return failed(warnings.join(" ") || "文件传输助手暂无可读取的内容。");
    const recordTitle = String(raw.recordTitle || "").trim();
    const parsed = parseWeChatChatText(rawText);
    const signature = await computeCaptureSignature({
      recordTitle, text: rawText, files: stagedFiles, compareContent: fromWatcher || this.#config.autoWatch,
    });
    return {
      id: `wx_${randomUUID().slice(0, 10)}`,
      ...(captureRequestId ? { captureRequestId } : {}),
      signature,
      ok: true,
      selection,
      mode: "transfer",
      sourceWindow: String(raw?.sourceWindow || "").trim(),
      recordTitle,
      isMergedRecord: Boolean(raw?.isMergedRecord),
      text: rawText,
      formattedText: parsed.formatted,
      senders: parsed.senders,
      mediaMentions: parsed.mediaMentions,
      messageCount: parsed.messageCount,
      isStructured: parsed.isStructured,
      files: stagedFiles,
      inboxDir: stagedFiles.length ? batchDir : "",
      warning: warnings.join(" "),
      capturedAt: this.#lastPollAt,
      createdAtMs: Date.now(),
      imported: !fromWatcher,
    };
  }
}
