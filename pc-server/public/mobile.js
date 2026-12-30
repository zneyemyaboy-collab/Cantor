import { createRevisionCheck } from "./mobile-revision.js?v=9013768daf0b";
import { defaultAccent, applyAccent } from "./cantor-colors.js?v=c28aa9eb1c64";
import { createIndicator, clearPhase, setPhase } from "./cantor-activity.js?v=4b42406702d0";
import { createStylePanel, graphiteLogo } from "./cantor-style.js?v=009c5f512cfc";
import { homeNote, homeSignal } from "./graphite-home.js?v=0a971d2217f2";
import { makeTitle, nameCreatedThread, bindTitleHint } from "./opening-title.js?v=3fc6a1fca765";
import { compareFollowOrder, isFollowing, saveFollow } from "./thread-follow.js?v=e6d5a71fcc20";
import { markdownFileTarget } from "./markdown-file-target.js?v=95445fdae12f";
import { bindImageRecovery } from "./mobile-image-recovery.js?v=852f5babf9cd";
import { bindNoticeEvents, createAttentionPage, createAlertPoller, attentionTransport, parseDotNotice } from "./mobile-attention.js?v=ab4d1374d39c";
import { icon, effortChoices, effortTone, speedChoices, preferenceChange, matchesThread, renderIcons, mountEffort, bindSheetNavigation, bindPressFeedback } from "./mobile-dusk.js?v=4051f44b89b7";
import { createSessionState } from "./session-state.js?v=58eef9410fb1";
import { bindThreadMenu, isHomeConversation, damagedExecInput, recoverExecInput, groupConversations, readConversationIndex, idleArchiveMs, isIdleConversation, groupByWorkspace, workspaceRows, copyMobileText, createThreadTitles } from "./mobile-conversation.js?v=d20f9ecdfd05";
import { createMobileBalance, balanceTime, readQuotaSnapshot, balanceDue, nextBalanceCheck } from "./mobile-balance.js?v=c472c0401dbb";
import { createQuotaMonitor, quotaWarningText, isLegacyQuotaNotice, isOldBalance } from "./quota-alerts.js?v=c0afda8b9801";
import { createHistory, createReads, createRefreshTimer, quotaFor, retainQuota, sameDraft, canQueueAfterSteer } from "./mobile-sync.js?v=cb72bcbf8085";
import { createDownloadPanel } from "./mobile-download.js?v=f77c60e80e95";
import { createModelSync, retainModelCatalogs } from "./mobile-preferences.js?v=8249a4ed27bb";
import { fitsShare, unpackShare } from "./mobile-share.js?v=5603d8c6c910";
import { uploadAttachments } from "./mobile-upload.js?v=88235436de6c";
import { createMobileTransport, mobileBase, createId } from "./mobile-transport.js?v=1505338cfeaf";
import { bindMobileRealtime, isWeChatCaptureNetworkError, watchWeChatCapture } from "./mobile-realtime.js?v=f3847413389a";
import { parseWeChatChatText } from "./wechat-transcript.js?v=9ca704affb8f";

const ALLOWED_PROVIDERS = new Set(["codex", "antigravity", "deepseek"]);

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg|bmp|ico|avif)$/i;
const VIDEO_EXT_RE = /\.(?:mp4|m4v|webm|mov|mkv|avi)$/i;
const AUDIO_EXT_RE = /\.(?:mp3|wav|m4a|ogg|flac|aac|opus)$/i;
const MEDIA_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg|bmp|ico|avif|mp4|m4v|webm|mov|mkv|avi|mp3|wav|m4a|ogg|flac|aac|opus)$/i;
const DELIVERABLE_BARE_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg|bmp|ico|avif|mp4|m4v|webm|mov|mkv|avi|mp3|wav|m4a|ogg|flac|aac|opus|pdf|pptx?|docx?|xlsx?|wps|et|dps|key|pages|numbers|odt|ods|odp|epub|csv|tsv|html?|zip|rar|7z|tar|gz|tgz|bz2|xz|apk|hap|ipa|exe|msi|dmg|deb|rpm|plecs|stl|step|stp|dxf|dwg|psd|ai|sketch|fig|kicad_pcb|kicad_sch|epro|slx)$/i;
const BLOCKED_LOCAL_FILE_RE = /(?:^|[\\/])(?:\.env(?:\.[^\\/]*)?|auth\.json|dshgo-auth\.json|tunnel-auth\.json|relay-auth\.json|relay-app-shares\.json|id_rsa(?:\..*)?|id_ed25519(?:\..*)?|.*\.(?:pem|key))$/i;
const UPLOAD_NOTE_LINE_RE = /^\[(?:附件(?:文件|视频|音频|图片)?|电脑微信采集(?:文件|截屏|图片|视频|音频)?)\]\s+(.+?)\s*\(([^)\n]+)\)\s*->\s*(.+)$/;

const PERMISSION_OPTIONS = [
  { id: "safe", short: "只读安全", label: "只读安全 (Safe)", desc: "只允许读取，修改文件或执行命令前会弹窗确认" },
  { id: "workspace", short: "工作区", label: "工作区读写 (Workspace)", desc: "可直接修改当前项目文件，高危命令需确认（推荐）" },
  { id: "plan", short: "规划", label: "规划模式 (Plan)", desc: "只做方案分析与规划，不修改代码也不执行命令" },
  { id: "full", short: "全自动", label: "全自动 (Full)", desc: "允许自动修改与执行命令，不再逐项弹窗打断" },
  { id: "turbo", short: "极速全自动", label: "极速全自动 (Turbo)", desc: "全自动执行，并立即放行当前所有待确认权限" },
];

const EFFORT_LABELS = {
  persistent: "持续",
  minimal: "最低",
  none: "关闭",
  standard: "标准",
  off: "关闭",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
  max: "极限",
  ultra: "终极",
};

const SKIN_STORAGE_KEY = "ar-skin-v1";
const liveIndicator = createIndicator();
let appearance, titleHint;
let namingEnabled = true;
const SKIN_SURFACE_PRESETS = {
  graphite: {
    label: "石墨",
    light: { bg:"#F8F9FA", surface:"#FFFFFF", subtle:"#F1F2F3", pill:"#EDEEF0", border:"#DFE1E4", bubble:"#ECEEF0", code:"#F0F1F3" },
    dark: { bg:"#18191B", surface:"#242629", subtle:"#2C2F32", pill:"#35383C", border:"#343639", bubble:"#2C2F32", code:"#202225" },
  },
  warm: {
    label: "暖纸米炭",
    light: { bg: "#FAF9F5", surface: "#FFFFFF", subtle: "#F3F2ED", pill: "#EFEDE6", border: "#E9E8E2", bubble: "#F0EEE7", code: "#F3F1EA" },
    dark: { bg: "#171816", surface: "#222320", subtle: "#2B2C29", pill: "#343532", border: "#30312E", bubble: "#2C2D29", code: "#20211E" },
  },
  pure: {
    label: "纯净白黑",
    light: { bg: "#F7F7F8", surface: "#FFFFFF", subtle: "#F0F0F2", pill: "#E8E8EC", border: "#E3E3E8", bubble: "#EBEBEF", code: "#F2F2F5" },
    dark: { bg: "#0B0B0C", surface: "#151517", subtle: "#1D1D20", pill: "#252529", border: "#27272B", bubble: "#222226", code: "#141416" },
  },
  slate: {
    label: "冷灰极客",
    light: { bg: "#F4F6FA", surface: "#FFFFFF", subtle: "#EBF0F7", pill: "#E2E8F2", border: "#D9E2EF", bubble: "#E6ECF6", code: "#EEF2F8" },
    dark: { bg: "#0F131A", surface: "#171D27", subtle: "#1E2633", pill: "#252F3F", border: "#283244", bubble: "#202A3A", code: "#151B24" },
  },
  sage: {
    label: "护眼竹韵",
    light: { bg: "#F3F7F4", surface: "#FFFFFF", subtle: "#E8F0EA", pill: "#DFEAE2", border: "#D5E3D9", bubble: "#E2ECE5", code: "#EAF2EC" },
    dark: { bg: "#101613", surface: "#17201B", subtle: "#1E2923", pill: "#25332B", border: "#28372F", bubble: "#1F2D25", code: "#151E19" },
  },
};

const SKIN_HEADER_STYLES = [
  { id: "blend", label: "通透融合" },
  { id: "tinted", label: "主题轻染" },
  { id: "card", label: "微灰分层" },
];

const SKIN_BUBBLE_STYLES = [
  { id: "neutral", label: "柔和中性" },
  { id: "accent-soft", label: "主题轻色" },
  { id: "accent-solid", label: "主题实心" },
];

const SKIN_CHAT_BGS = [
  { id: "solid", label: "纯色极简" },
  { id: "dots", label: "细密点阵" },
  { id: "aurora", label: "柔和极光" },
  { id: "paper", label: "宣纸微纹" },
];

const DEFAULT_SKIN = {
  mode: "system",
  accent: defaultAccent,
  customAccent: "#2563EB",
  surface: "graphite",
  headerStyle: "blend",
  bubbleStyle: "neutral",
  chatBg: "solid",
  customBgDataUrl: "",
  bgMask: 72,
};

const connectionBase = mobileBase();
const THREADS_CACHE_KEY = "ar-threads-cache-v1" + connectionBase;
const mobileApi = createMobileTransport({ base: connectionBase });
const threadTitles = createThreadTitles();
const desktopSessions = createSessionState({
  get: (path) => mobileApi.get("/" + path),
  post: (path, body) => mobileApi.post("/" + path, body),
  changed: (ids) => {
    for (const id of ids) invalidateSnapshot(id);
    let updated = false;
    for (const row of state.threads) {
      if (!ids.has(row.id) || !desktopSessions.syncRow(row)) continue;
      if (!row.live && !isThreadSendProtected(row.id)) clearLiveTrackingForThread(row.id);
      updated = true;
    }
    if (updated && !state.activeThreadId) renderThreadList();
    scheduleRefreshThreads(60);
    if (ids.has(state.activeThreadId)) scheduleActiveThreadReload(60, { force: true });
  },
});
const mobileBalance = createMobileBalance({ get: apiGet, post: apiPost });
let balanceQuery = null;
let quotaInstance = "";
let readOnlyRefresh = false;
const NOTIFY_STORAGE_KEY = "ar-notify-v1" + connectionBase;
const NOTIFY_RECENT_KEY = "ar-notify-recent-v1" + connectionBase;
const DEFAULT_NOTIFY_PREFS = {
  enabled: false,
  onTaskCompleted: true,
  onApprovalRequired: true,
  onModelIssue: true,
  onlyWhenBackground: true,
  sound: true,
  vibrate: true,
  quotaLowThreshold: 10,
  webhook: {
    enabled: false,
    preset: "serverchan",
    url: "",
    secretConfigured: false,
  },
};

const WEBHOOK_PRESETS_UI = [
  {
    id: "serverchan",
    label: "Server酱",
    placeholder: "https://sctapi.ftqq.com/SCTxxxx.send",
    hint: "微信直接收推送（Server酱 Turbo / 3）：粘贴 SendKey 对应 URL 即可",
    secretHint: "Server酱无需填写密钥，留空即可",
  },
  {
    id: "pushplus",
    label: "PushPlus",
    placeholder: "https://www.pushplus.plus/send",
    hint: "微信公众号消息推送：URL 填发送地址，下方密钥填你的 Token（或把 token 拼进 URL）",
    secretHint: "填写 PushPlus Token（若已在 URL 中携带可留空）",
  },
  {
    id: "wecom",
    label: "企业微信",
    placeholder: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxx",
    hint: "企业微信群机器人（可同步到微信）：粘贴机器人 Webhook 地址",
    secretHint: "企业微信机器人无需填写密钥，留空即可",
  },
  {
    id: "feishu",
    label: "飞书",
    placeholder: "https://open.feishu.cn/open-apis/bot/v2/hook/xxxx",
    hint: "飞书群自定义机器人：粘贴 Webhook 地址，若开启签名校验请在下方填密钥",
    secretHint: "可选：飞书机器人签名密钥",
  },
  {
    id: "dingtalk",
    label: "钉钉",
    placeholder: "https://oapi.dingtalk.com/robot/send?access_token=xxxx",
    hint: "钉钉群自定义机器人：粘贴 Webhook 地址，若开启加签请在下方填 SEC 密钥",
    secretHint: "可选：钉钉机器人加签密钥（SEC...）",
  },
  {
    id: "bark",
    label: "Bark",
    placeholder: "https://api.day.app/你的Key/",
    hint: "Bark 推送：粘贴你的 Bark 推送地址（支持自建服务器）",
    secretHint: "可选：Bearer Token（一般留空）",
  },
  {
    id: "ntfy",
    label: "ntfy",
    placeholder: "https://ntfy.sh/你的私密主题名",
    hint: "ntfy 免费开源推送（手机装 ntfy App 订阅同一主题即可锁屏秒收）",
    secretHint: "可选：ntfy 访问令牌（Bearer Token）",
  },
  {
    id: "custom",
    label: "自定义",
    placeholder: "https://your-server.example.com/webhook",
    hint: "发送标准 JSON：{ event, kind, title, body, text, threadId, provider }",
    secretHint: "可选：放入 Authorization: Bearer 请求头",
  },
];

const state = {
  filter: "all",
  threads: [],
  showArchived: false,
  archivedThreads: [],
  archiveLoading: false,
  archiveError: "",
  profiles: [],
  quotas: [],
  quotasUpdatedAt: 0,
  modelsByProvider: new Map(),
  modelsFetchedAt: new Map(),
  workspacesInfo: null,
  selectedWsParent: "",
  pendingRequests: [],
  activeThreadId: "",
  loadingThreadId: "",
  activeThread: null,
  queuedTurns: [],
  livePhaseByThread: new Map(),
  liveStartedAtByThread: new Map(),
  liveFalseStreakByThread: new Map(),
  livePlanByThread: new Map(),
  planDockExpanded: null,
  planDockDismissedSig: "",
  streamingText: "",
  streamingThought: "",
  streamingTurnId: "",
  streamingItemId: "",
  streamingThoughtId: "",
  streamingItemPhase: "",
  retiringLiveText: false,
  retiringLiveThought: false,
  activityCursor: "",
  receipt: null,
  pendingUserMessages: new Map(),
  threadCache: new Map(),
  prefetchInFlight: new Map(),
  lastRenderedStreamKey: "",
  lastRenderedStreamThreadId: "",
  lastLiveBodyHtml: "",
  lastLiveMdHtml: "",
  lastLiveMediaHtml: "",
  lastLiveThoughtMediaHtml: "",
  lastThreadReloadAt: 0,
  threadReloadInFlight: "",
  pendingReloadAfterFlight: false,
  lockConflict: null,
  sseConnected: false,
  newProvider: "codex",
  newModel: "",
  newEffort: "",
  newServiceTier: "",
  newPermissionMode: "workspace",
  pickerMode: "",
  lightboxDownloadUrl: "",
  lightboxFileName: "",
  filePreview: null,
  fileMetaCache: new Map(),
  fileProbeCache: new Map(),
  fileProbeInFlight: new Map(),
  batchFileProbeSupported: true,
  skin: { ...DEFAULT_SKIN },
  notifyPrefs: {
    ...DEFAULT_NOTIFY_PREFS,
    webhook: { ...DEFAULT_NOTIFY_PREFS.webhook },
  },
  notifyServerSupported: true,
  notifyLastWebhookStatus: null,
  recentNotices: [],
  unreadNoticeCount: 0,
  seenNoticeKeys: new Map(),
  lastThreadIssueAt: new Map(),
  lastCompletedNoticeAtByThread: new Map(),
  runningThreadsSnapshot: new Map(),
  lastNoticePollMs: 0,
  checkQuota: createQuotaMonitor(),
  lastBalanceReadAt: 0,
  swReg: null,
  chatAttachments: [],
  newAttachments: [],
  wxAttachments: [],
  wxCapturedFiles: [],
  wxInboxItems: [],
  wxSelection: "latest",
  wxPendingAckId: "",
  wxTargetSelection: false,
  wxConfig: {
    captureScreenshots: true,
    unreadCount: 0,
  },
  wxTarget: "new",
  wxTargetThread: "",
  wxAutoFormat: true,
  autoScroll: true,
};

const reloadActiveTimer = createRefreshTimer();
const refreshListTimer = createRefreshTimer();
const profileReads = createReads();
let viewVersion = 0;
let chatHistory = createHistory();
let snapshotVersion = 0;
let pickerVersion = 0;
let threadListRead = null;
let listReadPending = false;

function invalidateSnapshot(threadId) {
  if (!threadId) return;
  if (threadId === state.activeThreadId) snapshotVersion++;
  state.threadCache.delete(threadId);
  state.prefetchInFlight.delete(threadId);
  if (threadListRead) listReadPending = true;
}

function activeProfile(provider, thread = state.activeThread) {
  if (thread?.provider === provider) return thread.profileId || thread.id?.split(":")[1] || "";
  return state.profiles.find((p) => p.provider === provider && p.installed !== false && !p.health?.disabled)?.id || "";
}

function refreshProfiles() {
  return profileReads.run("profiles", false, async (current) => {
    // Previous hosts ignore the query and send the full profile summary.
    const data = await apiGet("/api/providers?view=routing");
    if (current() && Array.isArray(data.profiles)) state.profiles = data.profiles.filter((p) => ALLOWED_PROVIDERS.has(p.provider));
  }).catch(() => {});
}
let toastTimer = null;
let notifyAudioCtx = null;

const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatAttachBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function stripWinLongPrefix(rawPath) {
  return String(rawPath || "").replace(/^\\\\\?\\/, "").trim();
}

function normalizeLocalMediaPath(raw) {
  let clean = String(raw || "").trim();
  if (!clean) return "";
  if (/^file:\/\//i.test(clean)) {
    clean = clean.replace(/^file:\/+/i, "");
    try {
      clean = decodeURIComponent(clean);
    } catch {}
    if (!/^[A-Za-z]:[\\/]/.test(clean) && !clean.startsWith("/")) {
      clean = `/${clean}`;
    }
  }
  clean = stripWinLongPrefix(clean).replace(/#L\d+(?:-L?\d+)?$/i, "");
  return clean;
}

function shortDirName(cwd) {
  const clean = stripWinLongPrefix(cwd).replace(/[\\/]+$/, "");
  if (!clean) return "";
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || clean;
}

function shortenLocalPathLabel(raw) {
  let clean = String(raw || "").trim();
  if (!clean) return "";
  clean = clean.replace(/^file:\/+/i, "").replace(/#L\d+(?:-L?\d+)?$/i, "").replace(/[\\/]+$/, "");
  if (/^(?:https?|file):/i.test(raw)) {
    try { clean = decodeURIComponent(clean); } catch {}
  }
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || clean;
}

function providerName(provider) {
  if (provider === "antigravity") return "Antigravity";
  if (provider === "deepseek") return "DeepSeek";
  if (provider === "claude") return "Claude";
  return !provider || provider === "codex" ? "Codex" : String(provider);
}

function providerIconClass(provider) {
  if (provider === "antigravity") return "is-antigravity";
  if (provider === "deepseek") return "is-deepseek";
  return "is-codex";
}

function brandIconHtml(provider, sizeCls = "") {
  if (provider && !ALLOWED_PROVIDERS.has(provider)) {
    return `<span class="brand-icon ${escapeHtml(sizeCls)}" aria-hidden="true">${icon("layers", 18)}</span>`;
  }
  const cls = [providerIconClass(provider), sizeCls].filter(Boolean).join(" ");
  return `<span class="brand-icon ${cls}" aria-hidden="true"></span>`;
}

function permShortLabel(mode) {
  const hit = PERMISSION_OPTIONS.find((p) => p.id === mode);
  return hit ? hit.short : "工作区";
}

function effortShortLabel(effort) {
  const key = String(effort || "").trim().toLowerCase();
  if (!key) return "默认";
  return Object.hasOwn(EFFORT_LABELS, key) ? EFFORT_LABELS[key] : key;
}

function formatRelativeTime(unixSec) {
  const sec = Number(unixSec || 0);
  if (!sec) return "";
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - sec);
  if (diff < 45) return "刚刚";
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
  const days = Math.floor(diff / 86400);
  if (days === 1) return "昨天";
  if (days < 7) return `${days}天前`;
  const d = new Date(sec * 1000);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function formatResetCountdown(resetsAtSec) {
  const sec = Number(resetsAtSec || 0);
  if (!sec) return "";
  const nowSec = Math.floor(Date.now() / 1000);
  const diff = sec - nowSec;
  const dt = new Date(sec * 1000);
  const hh = String(dt.getHours()).padStart(2, "0");
  const mm = String(dt.getMinutes()).padStart(2, "0");
  const weekDays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const clockStr = diff > 64_800
    ? `${weekDays[dt.getDay()]} ${hh}:${mm}`
    : `${hh}:${mm}`;
  if (diff <= 0) return `即将重置 (${clockStr})`;
  if (diff < 3600) return `${Math.max(1, Math.ceil(diff / 60))} 分钟后重置 · ${clockStr}`;
  if (diff < 86400) {
    const h = Math.floor(diff / 3600);
    const m = Math.floor((diff % 3600) / 60);
    return m > 0 ? `${h} 小时 ${m} 分后重置 · ${clockStr}` : `${h} 小时后重置 · ${clockStr}`;
  }
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  return h > 0 ? `${d} 天 ${h} 小时后重置 · ${clockStr}` : `${d} 天后重置 · ${clockStr}`;
}

const THREAD_CACHE_MAX = 24;
let pendingMsgSeq = 0;
let mobiusLoaderRaf = 0;
let liveTurnRenderTimer = 0;

const MORPH_TARGETS = (() => {
  const ga = Math.PI * (3 - Math.sqrt(5));
  const cube = [];
  for (let y = -1; y <= 1; y += 1) {
    for (let x = -1; x <= 1; x += 1) {
      for (let z = -1; z <= 1; z += 1) {
        cube.push([x * 0.72, y * 0.72, z * 0.72]);
      }
    }
  }
  const sphere = [];
  for (let i = 0; i < 27; i += 1) {
    const yn = 1 - ((i + 0.5) / 27) * 2;
    const rr = Math.sqrt(Math.max(0, 1 - yn * yn));
    const th = ga * i;
    sphere.push([Math.cos(th) * rr * 1.12, yn * 1.12, Math.sin(th) * rr * 1.12]);
  }
  const torus = [];
  for (let i = 0; i < 9; i += 1) {
    const u = (i / 9) * Math.PI * 2;
    for (let j = 0; j < 3; j += 1) {
      const v = (j / 3 + i * 0.11) * Math.PI * 2;
      torus.push([
        (0.88 + 0.36 * Math.cos(v)) * Math.cos(u),
        0.36 * Math.sin(v) * 1.15,
        (0.88 + 0.36 * Math.cos(v)) * Math.sin(u),
      ]);
    }
  }
  const octa = sphere.map(([x, y, z]) => {
    const s = 1.32 / (Math.abs(x) + Math.abs(y) + Math.abs(z) + 1e-6);
    return [x * s, y * s, z * s];
  });
  return [cube, sphere, torus, octa];
})();

function drawMobiusDotFrame(canvas, cssSize, nowMs) {
  const isMini = canvas.classList.contains("is-mini");
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const px = Math.round(cssSize * dpr);
  if (canvas.width !== px || canvas.height !== px) {
    canvas.width = px;
    canvas.height = px;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, px, px);

  // 09 多面体粒子蜕变：点魔方 → 斐波那契球 → 环面 → 正八面体 丝滑磁吸循环
  const tau = Math.PI * 2;
  const phase = (nowMs % 6000) / 6000;
  const ang = phase * tau;
  const sf = phase * 4;
  const si = Math.floor(sf) % 4;
  const st = sf - Math.floor(sf);
  let mt = 0;
  if (st >= 0.30) {
    const u = Math.max(0, Math.min(1, (st - 0.30) / 0.70));
    mt = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
  }
  const src = MORPH_TARGETS[si];
  const dst = MORPH_TARGETS[(si + 1) % 4];
  const energy = Math.sin(mt * Math.PI);
  const cSw = Math.cos(energy * 0.48);
  const sSw = Math.sin(energy * 0.48);

  const ay = ang + 0.52;
  const ax = 0.46 + Math.sin(ang) * 0.20;
  const cay = Math.cos(ay), say = Math.sin(ay);
  const cax = Math.cos(ax), sax = Math.sin(ax);

  const cx = px * 0.5;
  const cy = px * 0.5;
  const sc = px * 0.295;
  const rScale = px / 180;
  const miniMul = isMini ? 1.2 : 1;

  const dots = [];
  for (let i = 0; i < 27; i += 1) {
    let x = src[i][0] * (1 - mt) + dst[i][0] * mt;
    let y = src[i][1] * (1 - mt) + dst[i][1] * mt;
    let z = src[i][2] * (1 - mt) + dst[i][2] * mt;
    const nx = x * cSw - z * sSw;
    z = x * sSw + z * cSw;
    x = nx;

    const x1 = x * cay + z * say;
    const z1 = -x * say + z * cay;
    const y2 = y * cax - z1 * sax;
    const z2 = y * sax + z1 * cax;

    const p = 4.6 / Math.max(1, 4.6 - z2);
    const sx = cx + x1 * sc * p;
    const sy = cy + y2 * sc * p;
    const dp = Math.max(0, Math.min(1, (z2 + 1.35) / 2.7));
    const rad = (4.0 + dp * 4.8 + energy * 0.9) * rScale * miniMul;
    const alpha = 0.24 + dp * 0.76;
    dots.push({ z: z2, sx, sy, rad, alpha, dp });
  }

  dots.sort((a, b) => a.z - b.z);
  const accentHex = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#D97757";
  const { r, g, b } = hexToRgb(accentHex);

  for (let i = 0; i < dots.length; i += 1) {
    const d = dots[i];
    ctx.beginPath();
    ctx.arc(d.sx, d.sy, Math.max(0.75, d.rad), 0, tau);
    if (!isMini && d.rad > 2.6) {
      const hiBoost = Math.round(energy * 26);
      const gr = ctx.createRadialGradient(
        d.sx - d.rad * 0.3,
        d.sy - d.rad * 0.32,
        d.rad * 0.08,
        d.sx,
        d.sy,
        d.rad
      );
      gr.addColorStop(0, `rgba(${Math.min(255, r + 32 + hiBoost)},${Math.min(255, g + 34 + hiBoost)},${Math.min(255, b + 24 + hiBoost)},${d.alpha.toFixed(3)})`);
      gr.addColorStop(0.75, `rgba(${r},${g},${b},${d.alpha.toFixed(3)})`);
      gr.addColorStop(1, `rgba(${Math.max(0, r - 18)},${Math.max(0, g - 16)},${Math.max(0, b - 12)},${d.alpha.toFixed(3)})`);
      ctx.fillStyle = gr;
    } else {
      ctx.fillStyle = `rgba(${r},${g},${b},${d.alpha.toFixed(3)})`;
    }
    ctx.fill();
  }
}

function stopMobiusLoaderLoop() {
  if (mobiusLoaderRaf) {
    cancelAnimationFrame(mobiusLoaderRaf);
    mobiusLoaderRaf = 0;
  }
}

function ensureMobiusLoaderLoop() {
  // The list, history read and provisional chat never own the screen together.
  stopMobiusLoaderLoop();
  if (document.hidden) return;
  const canvas = [...document.querySelectorAll(".mobius-dot-canvas")].find(el => !el.closest("[hidden]"));
  if (!canvas) return;
  const size = canvas.clientWidth;
  const reduced = document.documentElement.dataset.motion === "reduce";
  const tick = (now) => {
    mobiusLoaderRaf = 0;
    if (document.hidden || !canvas.isConnected || canvas.closest("[hidden]")) return;
    drawMobiusDotFrame(canvas, size, reduced ? 0 : now);
    if (!reduced) mobiusLoaderRaf = requestAnimationFrame(tick);
  };
  tick(performance.now());
}

// Only an uncached read replaces the empty transcript. Keep the editor mounted.
function showHistoryWait() {
  const stream = $("chatStream");
  stream.innerHTML = `<div class="mobius-loader-wrap history-sync" role="status">
    <canvas class="mobius-dot-canvas" aria-hidden="true"></canvas>
    <span class="mobius-loader-text">同步消息…</span>
  </div>`;
  ensureMobiusLoaderLoop();
  updateComposerButtons();
}

function stopAgentCubeLoop() {
  const label=$("liveTurnBox")?.querySelector(".agent-working-text");
  if(label) clearPhase(label);
  liveIndicator.stop();
}

function ensureAgentCubeLoop() {
  const t=state.activeThread;
  const canvas=$("liveTurnBox")?.querySelector(".agent-cube-canvas");
  if(!canvas||!t)return;
  const turn=t.turns?.at(-1);
  const turnId=state.streamingTurnId || (turn && /^(?:inProgress|running|in_progress)$/.test(turn.status)?turn.id:"");
  liveIndicator.bind(canvas,t.id,turnId);
}

function shortPhase(text,provider) {
  const prefix=providerName(provider);
  return text.startsWith(prefix+" ")?text.slice(prefix.length).trimStart():text;
}

function formatElapsedCompact(ms) {
  const sec = Math.floor(Math.max(0, Number(ms) || 0) / 1000);
  if (sec < 3) return "";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function ensureLiveStartedAt(threadId, fallbackSec = 0) {
  if (!threadId) return Date.now();
  const existing = state.liveStartedAtByThread.get(threadId);
  const fromSec = Number(fallbackSec) > 0 ? Number(fallbackSec) * 1000 : 0;
  const now = Date.now();
  const validFallback = (fromSec > 0 && fromSec <= now + 5_000 && (now - fromSec) < 6 * 3_600_000)
    ? Math.min(fromSec, now)
    : 0;
  if (existing && existing > 0) {
    if (validFallback && validFallback > existing + 10_000) {
      state.liveStartedAtByThread.set(threadId, validFallback);
      return validFallback;
    }
    return existing;
  }
  const initial = validFallback || now;
  state.liveStartedAtByThread.set(threadId, initial);
  return initial;
}

function clearLiveTrackingForThread(threadId) {
  if (!threadId) return;
  state.livePhaseByThread.delete(threadId);
  state.liveStartedAtByThread.delete(threadId);
  liveIndicator.finish(threadId);
  if (state.receipt?.threadId === threadId) state.receipt = null;
  state.liveFalseStreakByThread.delete(threadId);
}

function isThreadSendProtected(threadId, { windowMs = 45_000 } = {}) {
  if (!threadId || state.liveFalseStreakByThread.get(threadId) === 99) return false;
  if (chatSends.has(threadId)) return true;
  const list = state.pendingUserMessages.get(threadId) || [];
  if (!list.length) return false;
  const lastPending = list[list.length - 1];
  return Boolean(lastPending && (Date.now() - lastPending.sentAt) < windowMs);
}

// A receipt proves delivery, not what the model has done. Age it separately
// from the whole turn. A cached page never proves the computer is online.
function noteReceipt(threadId, activity, now = Date.now(), fromCache = false) {
  const previous = state.receipt?.threadId === threadId ? state.receipt : null;
  if (activity?.phase !== "已收到指令") {
    if (previous && activity?.phase) state.receipt = null;
    return;
  }
  const stamp = Number(activity.updatedAt) || 0;
  const time = stamp > 1e12 ? stamp : stamp * 1000;
  const turnId = activity.turnId || "";
  const key = threadId + "|" + turnId + "|" + stamp;
  if (previous?.key === key) {
    if (!fromCache) previous.checkedAt = now;
    return;
  }
  state.receipt = { key, threadId, turnId, checkedAt: fromCache ? 0 : now,
    at: time > 0 && time <= now ? time : now };
}

function receiptLabel(threadId, now = Date.now()) {
  const item = state.receipt;
  if (item?.threadId !== threadId) return "已收到指令";
  const pending = state.pendingUserMessages?.get(threadId)?.at(-1);
  const accepted = pending?.steerAcceptedAt &&
    (!item.turnId || !pending.turnId || item.turnId === pending.turnId);
  // Once the optimistic message has been reconciled (or the chat reopened),
  // two user inputs in this same live turn also prove an append.
  const turn = state.activeThread?.id === threadId ? state.activeThread.turns?.at(-1) : null;
  const appended = accepted || (turn?.status === "inProgress" && (!item.turnId || turn.id === item.turnId)
    && turn.items?.at(-1)?.type === "userMessage"
    && turn.items.some((msg, index) => index < turn.items.length - 1 && msg?.type === "userMessage"));
  if (!item.checkedAt || now - item.checkedAt > 12_000) {
    return appended ? "已追加，正在核对连接" : "已送达，正在重新确认连接";
  }
  const age = now - Math.max(item.at, accepted ? pending.steerAcceptedAt : 0);
  if (age >= 60_000) return appended ? "电脑在线，追加后暂无进度" : "电脑在线，暂无新进度";
  if (appended) return "已追加，等待本轮更新";
  if (age >= 25_000) return "电脑在线，等待首条进度";
  if (age >= 8_000) return "已送达，等待首条进度";
  return "已收到指令";
}

function updateWorkingElapsedDom() {
  const t = state.activeThread;
  const box = $("liveTurnBox");
  if (!t || !box || box.hidden || !isThreadRunning(t)) return;
  const workEl = box.querySelector(":scope > .live-working-slot");
  if (!workEl) return;
  const elapsedEl = workEl.querySelector(".agent-working-elapsed");
  if (!elapsedEl) return;
  const startedAtMs = ensureLiveStartedAt(t.id);
  const elapsedMs = Math.max(0, Date.now() - startedAtMs);
  const elapsedLabel = formatElapsedCompact(elapsedMs);
  if (workEl.dataset.received && state.livePhaseByThread.get(t.id) === "已收到指令") {
    const label = workEl.querySelector(".agent-working-text");
    const text = receiptLabel(t.id);
    if (label) setPhase(label,text);
  }
  if (elapsedEl.textContent !== elapsedLabel) elapsedEl.textContent = elapsedLabel;
  elapsedEl.hidden = !elapsedLabel;
}

function renderAgentWorkingIndicator(phaseText, elapsedLabel = "") {
  const clean = formatLivePhaseLabel(phaseText, state.activeThread?.provider);
  const elapsed = String(elapsedLabel || "").trim();
  return `
    <button type="button" class="live-phase-row cc-working" aria-label="思考动效与外观" title="思考动效与外观">
      <canvas class="agent-cube-canvas" width="44" height="44" aria-hidden="true"></canvas>
      <span class="cc-engine">${escapeHtml(providerName(state.activeThread?.provider))}</span>
      <span class="cantor-phase-slot"><span class="agent-working-text cc-phase-value" role="status" aria-atomic="true">${escapeHtml(shortPhase(clean,state.activeThread?.provider))}</span></span>
      <span class="live-phase-elapsed agent-working-elapsed"${elapsed ? "" : " hidden"}>${escapeHtml(elapsed)}</span>
    </button>
  `;
}

function showToast(message, durationMs = 2400) {
  const el = $("toast");
  if (!el) return;
  el.textContent = String(message || "");
  const dock = $("launchWarning")?.offsetHeight ? $("launchWarning") : $("queuedStrip");
  const top = dock && !dock.hidden ? dock.getBoundingClientRect().top : 0;
  el.style.bottom = top > 64 ? (window.innerHeight - top + 8) + "px" : "";
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, durationMs);
}

function syncNativeTheme() {
  const bridge = window.HarmonyBridge;
  if (!bridge) return;
  const root = document.documentElement;
  const dark = root.dataset.theme === "dark";
  if (typeof bridge.syncPalette === "function") {
    const colors = ["bg", "surface", "surface-subtle", "border", "accent", "accent-text"]
      .map(key => root.style.getPropertyValue("--" + key).trim());
    if (colors.every(value => /^#[0-9a-f]{6}$/i.test(value))) {
      try { bridge.syncPalette(dark, colors.join(",")); return; } catch {}
    }
  }
  try { bridge.syncTheme?.(dark); } catch {}
}

function hexToRgb(hex) {
  const clean = String(hex || "").replace(/^#/, "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  if (!/^[0-9a-f]{6}$/i.test(full)) return { r: 217, g: 119, b: 87 };
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  };
}

function rgbaStr(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function loadSavedSkin() {
  try {
    const raw = localStorage.getItem(SKIN_STORAGE_KEY);
    if (raw) {
      return { ...DEFAULT_SKIN, ...JSON.parse(raw) };
    }
    const legacy = localStorage.getItem("ar-theme");
    if (legacy === "light" || legacy === "dark") {
      return { ...DEFAULT_SKIN, mode: legacy };
    }
  } catch {}
  return { ...DEFAULT_SKIN };
}

function saveSkin() {
  try {
    localStorage.setItem(SKIN_STORAGE_KEY, JSON.stringify(state.skin));
    localStorage.setItem("ar-theme", state.skin.mode || "system");
  } catch {
    showToast("本地存储空间不足，背景图过大未能保存");
  }
}

function applySkin() {
  const sk = state.skin || DEFAULT_SKIN;
  const pref = sk.mode === "light" || sk.mode === "dark" ? sk.mode : "system";
  const prefersLight = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
  const resolved = pref === "system" ? (prefersLight ? "light" : "dark") : pref;
  const isDark = resolved === "dark";
  const root = document.documentElement;
  const themeChanged = root.dataset.theme && root.dataset.theme !== resolved;
  root.dataset.theme = resolved;
  if (themeChanged) hydrateRichContent(document);
  root.style.colorScheme = resolved;

  // 1. 界面画布色
  const surfSpec = SKIN_SURFACE_PRESETS[sk.surface] || SKIN_SURFACE_PRESETS.graphite;
  const pal = isDark ? surfSpec.dark : surfSpec.light;
  root.dataset.surface=sk.surface;
  root.dataset.bubble=sk.bubbleStyle;
  root.style.setProperty("--bg", pal.bg);
  root.style.setProperty("--surface", pal.surface);
  root.style.setProperty("--surface-subtle", pal.subtle);
  root.style.setProperty("--surface-pill", pal.pill);
  root.style.setProperty("--border", pal.border);
  root.style.setProperty("--code-bg", pal.code);

  // 2. 强调色
  const {fill:accentHex,text:accentText}=applyAccent(root,sk,isDark,pal.bg,pal.surface);

  // 3. 顶栏与筛选区色调
  if (sk.headerStyle === "tinted") {
    root.style.setProperty("--header-bg", `color-mix(in srgb, ${pal.bg} 90%, ${accentHex} 10%)`);
  } else if (sk.headerStyle === "card") {
    root.style.setProperty("--header-bg", pal.surface);
  } else {
    root.style.setProperty("--header-bg", pal.bg);
  }

  // 4. 用户消息气泡色
  if (sk.bubbleStyle === "accent-soft") {
    root.style.setProperty("--user-bubble", rgbaStr(accentHex, isDark ? 0.22 : 0.14));
    root.style.setProperty("--user-bubble-text", isDark ? "#ECEAE4" : "#1F1E1C");
  } else if (sk.bubbleStyle === "accent-solid") {
    root.style.setProperty("--user-bubble", accentHex);
    root.style.setProperty("--user-bubble-text", accentText);
  } else {
    root.style.setProperty("--user-bubble", pal.bubble);
    root.style.setProperty("--user-bubble-text", isDark ? "#ECEAE4" : "#1F1E1C");
  }

  // 5. 会话背景（预设纹理或自定义图片）
  const scroller = $("chatScroll");
  root.style.setProperty("--chat-bg", pal.bg);
  if (scroller) scroller.classList.remove("is-photo-bg");
  if (sk.chatBg === "custom" && sk.customBgDataUrl) {
    const maskAlpha = Math.max(0.35, Math.min(0.92, Number(sk.bgMask || 72) / 100));
    const mask = rgbaStr(pal.bg, maskAlpha);
    root.style.setProperty("--chat-bg-image", `linear-gradient(${mask}, ${mask}), url("${sk.customBgDataUrl}")`);
    root.style.setProperty("--chat-bg-size", "cover");
    if (scroller) scroller.classList.add("is-photo-bg");
  } else if (sk.chatBg === "dots") {
    const dotColor = isDark ? "rgba(255,255,255,0.065)" : "rgba(31,30,28,0.075)";
    root.style.setProperty("--chat-bg-image", `radial-gradient(${dotColor} 1px, transparent 1px)`);
    root.style.setProperty("--chat-bg-size", "18px 18px");
  } else if (sk.chatBg === "aurora") {
    const glow = rgbaStr(accentHex, isDark ? 0.14 : 0.11);
    const glow2 = rgbaStr(accentHex, isDark ? 0.06 : 0.05);
    root.style.setProperty("--chat-bg-image", `radial-gradient(ellipse 85% 42% at 50% 0%, ${glow}, transparent 72%), radial-gradient(ellipse 70% 36% at 85% 100%, ${glow2}, transparent 70%)`);
    root.style.setProperty("--chat-bg-size", "100% 100%");
  } else if (sk.chatBg === "paper") {
    const lineCol = isDark ? "rgba(255,255,255,0.025)" : "rgba(31,30,28,0.032)";
    root.style.setProperty("--chat-bg-image", `repeating-linear-gradient(0deg, transparent, transparent 27px, ${lineCol} 27px, ${lineCol} 28px)`);
    root.style.setProperty("--chat-bg-size", "100% 28px");
  } else {
    root.style.setProperty("--chat-bg-image", "none");
    root.style.setProperty("--chat-bg-size", "auto");
  }

  syncNativeTheme();
  appearance?.refresh();
}

function renderSkinSheet() {
  const sk = state.skin;
  $("skinModeSeg")?.querySelectorAll("[data-skin-mode]").forEach((el) => {
    el.classList.toggle("is-active", el.dataset.skinMode === sk.mode);
    el.setAttribute("aria-pressed", String(el.dataset.skinMode === sk.mode));
  });

  appearance?.refresh();

  const surfRoot = $("skinSurfaceRow");
  if (surfRoot) {
    surfRoot.innerHTML = Object.entries(SKIN_SURFACE_PRESETS).map(([id, s]) => (
      `<button type="button" class="dir-chip ${sk.surface === id ? "is-active" : ""}" data-skin-surface="${id}">${escapeHtml(s.label)}</button>`
    )).join("");
  }

  const headRoot = $("skinHeaderRow");
  if (headRoot) {
    headRoot.innerHTML = SKIN_HEADER_STYLES.map((h) => (
      `<button type="button" class="dir-chip ${sk.headerStyle === h.id ? "is-active" : ""}" data-skin-header="${h.id}">${escapeHtml(h.label)}</button>`
    )).join("");
  }

  const bubRoot = $("skinBubbleRow");
  if (bubRoot) {
    bubRoot.innerHTML = SKIN_BUBBLE_STYLES.map((b) => (
      `<button type="button" class="dir-chip ${sk.bubbleStyle === b.id ? "is-active" : ""}" data-skin-bubble="${b.id}">${escapeHtml(b.label)}</button>`
    )).join("");
  }

  const bgRoot = $("skinChatBgRow");
  if (bgRoot) {
    const opts = [...SKIN_CHAT_BGS];
    if (sk.customBgDataUrl) opts.push({ id: "custom", label: "已选相册图" });
    bgRoot.innerHTML = opts.map((b) => (
      `<button type="button" class="dir-chip ${sk.chatBg === b.id ? "is-active" : ""}" data-skin-chatbg="${b.id}">${escapeHtml(b.label)}</button>`
    )).join("");
  }

  const customCtrl = $("skinCustomBgCtrl");
  if (customCtrl) {
    customCtrl.hidden = !sk.customBgDataUrl;
    const range = $("skinBgMaskRange");
    if (range) range.value = String(sk.bgMask || 72);
  }
}

function openSkinSheet() {
  renderSkinSheet();
  $("skinSheetBackdrop").hidden = false;
}

function closeSkinSheet() {
  $("skinSheetBackdrop").hidden = true;
}

function handleSkinBgUpload(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 960;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, w, h);
      state.skin.customBgDataUrl = canvas.toDataURL("image/jpeg", 0.72);
      state.skin.chatBg = "custom";
      applySkin();
      saveSkin();
      renderSkinSheet();
      showToast("已设为会话背景");
    };
    img.src = String(reader.result || "");
  };
  reader.readAsDataURL(file);
}

function initTheme() {
  state.skin = loadSavedSkin();
  applySkin();
  const mark=document.querySelector(".cc-preview-icon");
  if(mark)mark.innerHTML=graphiteLogo;
  appearance=createStylePanel({
    indicator:liveIndicator,
    getSkin:()=>state.skin,
    setAccent(accent,customAccent) {
      state.skin.accent=accent;
      if(customAccent)state.skin.customAccent=customAccent;
      applySkin();
      saveSkin();
    },
    onStoreError:()=>showToast("本机没有保存外观设置"),
    onExternalAccent(values) {
      state.skin.accent=values.accent||defaultAccent;
      state.skin.customAccent=values.customAccent||DEFAULT_SKIN.customAccent;
      applySkin();
    },
  });
  $("liveTurnBox").addEventListener("click",e=>{
    if(e.target.closest(".cc-working")){openSkinSheet();appearance.openShapes()}
  });
  titleHint=bindTitleHint($("newPromptInput"),$("ccNewTitle"),()=>namingEnabled);
  new MutationObserver(ensureMobiusLoaderLoop).observe(document.documentElement, {
    attributes: true, attributeFilter: ["data-motion", "data-theme"],
  });

  window.matchMedia?.("(prefers-color-scheme: light)")?.addEventListener?.("change", () => {
    if (state.skin.mode === "system") {
      applySkin();
      if (!$("skinSheetBackdrop").hidden) renderSkinSheet();
    }
  });
  $("themeBtn")?.addEventListener("click", openSkinSheet);
}

function apiGet(path) {
  return mobileApi.get(path);
}

function apiPost(path, body = {}, onProgress) {
  return mobileApi.post(path, body, onProgress);
}

function recoverPendingCommands() {
  return mobileApi.recover((receipt, id) => {
    if (unconfirmedLaunch?.id === id) {
      const previous = unconfirmedLaunch;
      unconfirmedLaunch = null;
      $("launchWarning").hidden = true;
      const threadId = receipt.result?.thread?.id || receipt.result?.threadId || receipt.result?.id;
      if (receipt.state === "accepted" && threadId && !newLaunch && previous.matches()) {
        const stillOpen = previous.current();
        if (previous.note && previous.note === $("openingNote").value) {
          saveOpeningNote(threadId, previous);
          $("openingNote").value = "";
          savedOpeningNote = null;
          $("openingNoteBox").hidden = true;
        }
        if (stillOpen) {
          const prompt = previous.text || (previous.prepared.images.length ? "请查看我上传的图片。" : "请查看我上传的附件。");
          addPendingUserMessage(threadId, prompt, [], {
            displayText: previous.text,
            media: openingMedia(threadId, previous.prepared),
          });
        }
        clearSubmittedDraft();
        if (stillOpen) {
          closeNewSheet();
          scheduleRefreshThreads(50);
          void openThread(threadId, { seedThread: { ...previous.seed, id: threadId, name: previous.title, turns: [] } });
          return;
        }
      }
    }
    if (receipt.state === "accepted") {
      showToast("已确认电脑收到先前的指令");
      scheduleRefreshThreads(100);
      if (state.activeThreadId === receipt.result?.threadId) scheduleActiveThreadReload(100, { force: true });
    } else {
      showToast("先前的指令未被接受，请核对会话后重新发送");
    }
  });
}

/* 模型与额度加载 */
const MODELS_CACHE_TTL_MS = 60_000;

async function ensureModelsLoaded(provider, { force = false, profileId = activeProfile(provider) } = {}) {
  if (!provider || !ALLOWED_PROVIDERS.has(provider)) return [];
  const key = provider + ":" + profileId;
  const cached = state.modelsByProvider.get(key) || [];
  const fetchedAt = state.modelsFetchedAt.get(key) || 0;
  if (!force && cached.length && Date.now() - fetchedAt < MODELS_CACHE_TTL_MS) return cached;
  return profileReads.run("models:" + key, force, async (current) => {
    try {
      const query = new URLSearchParams({ provider });
      if (profileId) query.set("profileId", profileId);
      if (force) query.set("refresh", "1");
      const res = await apiGet("/api/models?" + query);
      const list = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
      if (current() && (list.length || !cached.length)) {
        state.modelsByProvider.set(key, list);
        state.modelsFetchedAt.set(key, Date.now());
      }
    } catch {}
    return state.modelsByProvider.get(key) || [];
  });
}

function findModelEntry(provider, modelId, profileId = activeProfile(provider)) {
  const list = state.modelsByProvider.get(provider + ":" + profileId) || [];
  if (!list.length) return null;
  if (modelId) {
    const exact = list.find((m) => m.id === modelId || m.model === modelId || m.baseModel === modelId);
    if (exact) return exact;
    if (modelId !== "auto" && modelId !== "default") return null;
  }
  return list.find((m) => m.isDefault) || list[0] || null;
}

function shortModelDisplay(provider, modelId, profileId) {
  const hit = findModelEntry(provider, modelId, profileId);
  if (hit?.displayName) return hit.displayName;
  if (!modelId || modelId === "default" || modelId === "auto") return "默认模型";
  try {
    const arr = JSON.parse(modelId);
    if (Array.isArray(arr) && arr.length >= 2) return String(arr[1]);
  } catch {}
  return String(modelId);
}

function displayQuotaSnapshot(data) {
  const id = data.instanceId || "";
  if (quotaInstance !== id) {
    quotaInstance = id;
    state.quotas = [];
    state.lastBalanceReadAt = 0;
  }
  state.quotas = data.quotas
    .filter(q => ALLOWED_PROVIDERS.has(q?.provider))
    .map(q => {
      const next = retainQuota(state.quotas, mobileBalance.merge(q));
      return isOldBalance(next) ? { ...next, stale: true } : next;
    });
  state.quotasUpdatedAt = Number(data?.updatedAt || Math.floor(Date.now() / 1000));
  renderQuotaTrigger();
  if (data.quotaAlertMode !== "episode") checkClientQuotaLowAlerts(state.quotas);
  if (!$("quotaSheetBackdrop").hidden) renderQuotaSheet();
}

async function refreshLinkedBalance() {
  const key = mobileBalance.key;
  const handle = { linked: true };
  balanceQuery = handle;
  if (!$("quotaSheetBackdrop").hidden) renderQuotaSheet();
  try {
    // The compatibility host reads other providers independently. Keep the
    // refresh control available as soon as this requested balance completes.
    const query = mobileBalance.read(true);
    void refreshQuotas();
    const fresh = await query;
    if (balanceQuery !== handle || mobileBalance.key !== key) return;
    state.quotas = state.quotas.map(q => mobileBalance.merge(q));
    renderQuotaTrigger();
    const ds = quotaFor(state.quotas, "deepseek", activeProfile("deepseek"));
    return fresh && ds?.balanceRefreshed && !ds.stale ? "DeepSeek 余额已更新" : "未取得新的 DeepSeek 余额";
  } finally {
    if (balanceQuery === handle) {
      balanceQuery = null;
      if (!$("quotaSheetBackdrop").hidden) renderQuotaSheet();
    }
  }
}

async function refreshQuotas({ force = false } = {}) {
  if (force && mobileBalance.active) return refreshLinkedBalance().catch(() => "余额刷新失败，请重试");
  return profileReads.run("quota", force, async (current) => {
    const showing = () => !document.hidden && (!$("quotaSheetBackdrop").hidden ||
      state.activeThread?.provider === "deepseek" || state.activeThreadId?.startsWith("deepseek:"));
    const hadBalance = state.quotas.some(q => q.provider === "deepseek" && q.credits);
    const handle = {};
    if (force) {
      state.lastBalanceReadAt = Date.now();
      balanceQuery = handle;
      if (!$("quotaSheetBackdrop").hidden) renderQuotaSheet();
    }
    try {
      const data = await readQuotaSnapshot({ get: apiGet, post: apiPost, force, readOnlyRefresh });
      if (!current() || !Array.isArray(data?.quotas)) return;
      readOnlyRefresh = data.quotaRefreshMode === "read-only";
      mobileBalance.bind(data);
      if (mobileBalance.active && (force || showing())) {
        const job = mobileBalance.read(force);
        if (job) {
          if (!balanceQuery?.linked) balanceQuery = handle;
          displayQuotaSnapshot(data);
          await job;
          if (!current()) return;
        }
      }
      if (balanceQuery === handle) balanceQuery = null;
      displayQuotaSnapshot(data);
      const ds = quotaFor(state.quotas, "deepseek", activeProfile("deepseek"));
      if (!force && showing() && balanceDue(ds, readOnlyRefresh) && Date.now() - state.lastBalanceReadAt > 60_000) {
        return refreshQuotas({ force: true });
      }
      if (force && ds?.source === "dsh-snapshot" && ds.canRefreshBalance === undefined) {
        return "未取得新的 DeepSeek 余额，请稍后重试";
      }
      if ((!ds && (hadBalance || state.quotas.some(q => q.provider === "deepseek"))) ||
          (ds && (!ds.credits || ds.stale || (force && ds.balanceRefreshed !== true)))) {
        return "未取得新的 DeepSeek 余额";
      }
      if (force && !readOnlyRefresh) {
        return ds?.balanceRefreshed ? "DeepSeek 余额已更新" : "已读取最近的额度记录";
      }
      return "额度已更新";
    } finally {
      if (balanceQuery === handle) {
        balanceQuery = null;
        if (!$("quotaSheetBackdrop").hidden) renderQuotaSheet();
      }
    }
  }).catch(() => "额度刷新失败，请重试");
}

function renderQuotaTrigger() {
  const btn = $("quotaBtn");
  const dot = $("quotaAlertDot");
  const percents = [];
  let hasLowBalance = false;
  for (const q of state.quotas) {
    const rem = q?.primary?.remainingPercent;
    if (typeof rem === "number" && Number.isFinite(rem)) percents.push(rem);
    if (q?.statusTone === "exhausted") percents.push(0);
    if (q?.provider === "deepseek" && !isOldBalance(q) && q?.statusTone === "low") hasLowBalance = true;
  }
  if (btn && dot) {
    btn.classList.remove("is-warn", "is-low");
    const minPct = percents.length ? Math.min(...percents) : 100;
    if (minPct <= 15 || hasLowBalance) {
      btn.classList.add("is-low");
      dot.hidden = false;
    } else if (minPct <= 35) {
      btn.classList.add("is-warn");
      dot.hidden = false;
    } else {
      dot.hidden = true;
    }
  }

  // 同步更新对话页顶栏额度胶囊（优先展示当前会话所属引擎的实时剩余额度/余额）
  const chatBtn = $("chatQuotaBtn");
  const chatLabel = $("chatQuotaLabel");
  const chatDot = $("chatQuotaAlertDot");
  if (chatBtn && chatLabel && chatDot) {
    const activeProv = state.activeThread?.provider || (showingOpening() ? newLaunch.provider : "");
    const curQ = quotaFor(state.quotas, activeProv, activeProfile(activeProv));
    let labelText = "额度";
    let tone = "";
    if (isOldBalance(curQ)) {
      labelText = "余额待更新";
    } else if (curQ?.credits?.formatted) {
      labelText = String(curQ.credits.formatted).trim().replace(/^¥-/, "−¥");
      if (curQ.statusTone === "low" || curQ.statusTone === "exhausted") tone = "is-low";
      else if (curQ.statusTone === "warn") tone = "is-warn";
    } else if (curQ?.usageRestricted) {
      labelText = "受限";
      tone = "is-warn";
    } else if (curQ?.statusTone === "exhausted") {
      const rem = typeof curQ?.primary?.remainingPercent === "number" && Number.isFinite(curQ.primary.remainingPercent)
        ? Math.round(curQ.primary.remainingPercent)
        : null;
      labelText = rem === 0 ? "0%" : "耗尽";
      tone = "is-low";
    } else if (typeof curQ?.primary?.remainingPercent === "number" && Number.isFinite(curQ.primary.remainingPercent)) {
      const rem = Math.round(curQ.primary.remainingPercent);
      labelText = `${rem}%`;
      if (rem <= 15) tone = "is-low";
      else if (rem <= 35) tone = "is-warn";
    }
    chatLabel.textContent = isOldBalance(curQ) ? "待刷新" : curQ?.stale ? labelText + " · 旧" : labelText;
    const remaining = curQ?.primary?.remainingPercent;
    chatBtn.style.setProperty("--quota-pct", Number.isFinite(remaining) ? Math.min(100, Math.max(0, remaining)) + "%" : "0%");
    chatBtn.classList.toggle("is-meter", Number.isFinite(remaining) && !curQ?.credits);
    chatBtn.setAttribute("aria-label", "额度与余额 · " + chatLabel.textContent);
    chatBtn.classList.remove("is-warn", "is-low");
    if (tone) {
      chatBtn.classList.add(tone);
      chatDot.hidden = false;
    } else {
      chatDot.hidden = true;
    }
  }
}

function providerQuotaSummaryLine(provider, profileId) {
  const q = quotaFor(state.quotas, provider, profileId);
  if (!q) return "";
  if (q.credits?.formatted) {
    return `DeepSeek ${isOldBalance(q) ? "上次余额" : "账户可用余额"}：${q.credits.formatted}`;
  }
  const buckets = Array.isArray(q.buckets) ? q.buckets : [];
  const pieces = [];
  for (const b of buckets.slice(0, 2)) {
    if (typeof b.remainingPercent !== "number") continue;
    const resetStr = b.resetsAt ? `（${formatResetCountdown(b.resetsAt)}）` : "";
    pieces.push(`${b.label} 余 ${b.remainingPercent}%${resetStr}`);
  }
  return pieces.join(" · ");
}

function renderQuotaSheet() {
  const root = $("quotaCardsRoot");
  if (!root) return;
  const synced = Number(state.quotasUpdatedAt || 0);
  $("quotaSyncTime").textContent = synced ? "列表更新 · " + new Date(synced < 1e12 ? synced * 1000 : synced).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : "等待同步";
  if (!$("balanceBackdrop").hidden) renderBalanceDetail();
  const orderedProviders = ["codex", "antigravity", "deepseek"];
  const cards = orderedProviders.map((prov) => {
    const profileId = activeProfile(prov);
    const q = quotaFor(state.quotas, prov, profileId);
    const topUp = prov === "deepseek" ? `<div class="quota-top-up">
      <button type="button" data-balance="qr">${icon("dotsqr", 17)} API 充值二维码 ${icon("right", 12)}</button>
      <button type="button" data-balance="detail">余额详情 ${icon("right", 12)}</button></div>` : "";
    const hasCardData = Boolean(
      q && (q.buckets?.length || q.credits || q.statusTone === "exhausted" || q.statusDetail),
    );
    if (!hasCardData) {
      const prof = state.profiles.find((p) => p.provider === prov && (!profileId || p.id === profileId));
      const wsShort = q?.workspaceId ? String(q.workspaceId).trim().slice(0, 6) : "";
      const fallbackBadge = [q?.planLabel || (prof?.online ? "在线" : "就绪"), wsShort ? `WS ${wsShort}` : ""].filter(Boolean).join(" · ");
      const statusText = prov === "deepseek" && balanceQuery ? "正在查询 DeepSeek 余额…"
        : prof?.online ? "本机 CLI 已接入（暂无余额快照）" : "未检测到额度信息";
      return `
        <div class="quota-card">
          <div class="quota-card-head">
            <span class="quota-provider"><span class="brand-badge">${brandIconHtml(prov, "is-lg")}</span><span>${escapeHtml(providerName(prov))}</span></span>
            <span class="quota-plan">${escapeHtml(fallbackBadge)}</span>
          </div>
          <div class="quota-reset-line">${escapeHtml(statusText)}</div>
          ${topUp}
        </div>
      `;
    }
    let buckets = Array.isArray(q.buckets) && q.buckets.length ? q.buckets : (q.primary ? [q.primary] : []);
    if (prov === "deepseek" && q.credits?.formatted && !buckets.some(b => b.windowKind === "balance" || b.amountText)) {
      buckets = [{ windowKind: "balance", amountText: q.credits.formatted }, ...buckets];
    }
    const bucketHtml = buckets.map((b) => {
      if (b.windowKind === "balance" || b.amountText) {
        const amtCls = q.stale ? "" : q.statusTone === "low" ? "is-low" : (q.statusTone === "warn" ? "is-warn" : "");
        const at = Number(q.credits?.updatedAt ?? q.updatedAt);
        const legacy = q.source === "dsh-snapshot" && q.canRefreshBalance === undefined;
        const pending = q.provider === "deepseek" && balanceQuery;
        const veryOld = q.provider === "deepseek" && isOldBalance(q) &&
          (!at || Date.now() - (at < 1e12 ? at * 1000 : at) >= 86400000);
        const syncNote = pending ? "正在查询 DeepSeek 余额…"
          : legacy || isOldBalance(q) ? `上次成功同步 · ${balanceTime(at)}` : `最近同步 · ${balanceTime(at)}`;
        return `
          <div class="quota-bucket">
            <div class="quota-amount-row">
              <span class="quota-bucket-label">${escapeHtml(veryOld ? (pending ? "查询中" : "余额待刷新") : isOldBalance(q) || legacy ? "上次余额" : b.label || "账户余额")}</span>
              <span class="quota-amount-val ${amtCls}">${veryOld ? "—" : escapeHtml(String(q.credits?.formatted || b.amountText || b.detail || "—").replace(/^¥-/, "−¥"))}</span>
            </div>
            <div class="quota-reset-line">${escapeHtml(syncNote)}</div>
          </div>
        `;
      }
      const pct = typeof b.remainingPercent === "number" ? Math.max(0, Math.min(100, Math.round(b.remainingPercent))) : null;
      const barCls = pct === null ? "" : (pct <= 15 ? "is-low" : (pct <= 40 ? "is-warn" : ""));
      const resetFull = b.resetsAt ? formatResetCountdown(b.resetsAt) : "";
      const resetText = resetFull.includes(" · ") ? resetFull.split(" · ").pop() + " 重置" : resetFull;
      return `
        <div class="quota-bucket">
          <div class="quota-bucket-row">
            <span class="quota-bucket-label">${escapeHtml(b.label || "额度")}</span>
              <span class="quota-reset-inline" title="${escapeHtml(resetFull)}" aria-label="${escapeHtml(resetFull)}">${escapeHtml(resetText)}</span>
            <span class="quota-bucket-val ${barCls}">${pct !== null ? `<span class="visually-hidden">剩余 </span>${pct}%` : escapeHtml(b.detail || "暂无数据")}</span>
          </div>
          ${pct !== null ? `<div class="quota-bar-track"><div class="quota-bar-fill ${barCls}" style="width:${pct}%"></div></div>` : ""}

        </div>
      `;
    }).join("");
    const wsShort = q.workspaceId ? String(q.workspaceId).trim().slice(0, 6) : "";
    const planBadgeText = [q.stale && prov !== "deepseek" ? "上次同步" : "", q.planLabel, wsShort ? `WS ${wsShort}` : ""].filter(Boolean).join(" · ");
    const depletedBannerHtml = (q.usageRestricted || q.statusTone === "exhausted") && (q.statusDetail || !buckets.length)
      ? `<div class="quota-reset-line is-low">${escapeHtml(q.statusDetail || "当前工作空间额度已耗尽")}</div>`
      : "";
    return `
      <div class="quota-card">
        <div class="quota-card-head">
          <span class="quota-provider"><span class="brand-badge">${brandIconHtml(prov, "is-lg")}</span><span>${escapeHtml(providerName(prov))}</span></span>
          ${planBadgeText ? `<span class="quota-plan">${escapeHtml(planBadgeText)}</span>` : ""}
        </div>
        ${bucketHtml || (!depletedBannerHtml ? `<div class="quota-reset-line">${escapeHtml(q.statusDetail || q.summaryText || "暂无额度读数")}</div>` : "")}
        ${depletedBannerHtml}
        ${topUp}
      </div>
    `;
  });
  root.innerHTML = cards.join("");
}

/* 全格式附件与媒体 URL 构造、分类、提取与卡片渲染（图片/视频/音频/PDF/Office/HTML/MD/代码/压缩包等全格式） */
function splitLocalFileAnchor(raw) {
  let working = String(raw || "").trim();
  let lineAnchor = null;
  const hashMatch = working.match(/#L(\d+)(?:-L?(\d+))?$/i);
  if (hashMatch) {
    lineAnchor = Number(hashMatch[1]) || null;
    working = working.slice(0, hashMatch.index);
  } else if (!/^[A-Za-z]:[\\/]?$/.test(working)) {
    const colonMatch = working.match(/:(\d+)(?::\d+)?$/);
    if (colonMatch && colonMatch.index > 2) {
      lineAnchor = Number(colonMatch[1]) || null;
      working = working.slice(0, colonMatch.index);
    }
  }
  return { cleanTarget: working, lineAnchor };
}

function getFileTypeMeta(filePath = "") {
  const clean = String(filePath || "").split(/[?#]/)[0].trim();
  const base = shortenLocalPathLabel(clean);
  const dotIdx = base.lastIndexOf(".");
  const ext = dotIdx > 0 && dotIdx < base.length - 1 ? base.slice(dotIdx + 1).toLowerCase() : "";
  const extUpper = ext ? ext.toUpperCase().slice(0, 5) : "FILE";

  if (IMAGE_EXT_RE.test(clean)) return { kind: "image", ext, badge: extUpper, label: "图片", tone: "rose" };
  if (VIDEO_EXT_RE.test(clean)) return { kind: "video", ext, badge: extUpper, label: "视频", tone: "violet" };
  if (AUDIO_EXT_RE.test(clean)) return { kind: "audio", ext, badge: extUpper, label: "音频", tone: "teal" };
  if (ext === "pdf") return { kind: "file", ext, badge: "PDF", label: "PDF 文档", tone: "red", glyph: "pdf" };
  if (/^(?:ppt[xm]?|key|odp|dps)$/.test(ext)) return { kind: "file", ext, badge: extUpper, label: "演示文稿", tone: "orange", glyph: ext.startsWith("ppt") ? "powerpoint" : "slides" };
  if (/^(?:doc[xm]?|pages|odt|wps|rtf)$/.test(ext)) return { kind: "file", ext, badge: extUpper, label: "Word 文档", tone: "blue", glyph: ext.startsWith("doc") ? "word" : "text" };
  if (/^(?:xls[xm]?|numbers|ods|et)$/.test(ext)) return { kind: "file", ext, badge: extUpper, label: "电子表格", tone: "green", glyph: ext.startsWith("xls") ? "excel" : "table" };
  if (/^(?:csv|tsv)$/.test(ext)) return { kind: "file", ext, badge: extUpper, label: "数据表", tone: "green", glyph: "table" };
  if (/^html?$/.test(ext)) return { kind: "file", ext, badge: "HTML", label: "交互网页", tone: "orange", glyph: "code" };
  if (/^mdx?$/.test(ext)) return { kind: "file", ext, badge: "MD", label: "Markdown 文档", tone: "slate", glyph: "markdown" };
  if (ext === "epub") return { kind: "file", ext, badge: "EPUB", label: "电子书", tone: "amber", glyph: "book" };
  if (/^(?:zip|rar|7z|tar|gz|tgz|bz2|xz)$/.test(ext)) return { kind: "file", ext, badge: extUpper, label: "压缩包", tone: "amber", glyph: "archive" };
  if (ext === "hap") return { kind: "file", ext, badge: "HAP", label: "鸿蒙安装包", tone: "teal", glyph: "package" };
  if (ext === "apk") return { kind: "file", ext, badge: "APK", label: "Android 安装包", tone: "green", glyph: "package" };
  if (/^(?:ipa|exe|msi|dmg|deb|rpm)$/.test(ext)) return { kind: "file", ext, badge: extUpper, label: "安装包", tone: "teal", glyph: "package" };
  if (/^(?:json|jsonl|ya?ml|toml|xml|ini|conf|cfg|properties)$/.test(ext)) return { kind: "file", ext, badge: extUpper, label: "配置 / 数据", tone: "indigo", glyph: "code" };
  if (/^(?:txt|log)$/.test(ext)) return { kind: "file", ext, badge: extUpper, label: "文本文档", tone: "slate" };
  if (/^(?:js|mjs|cjs|ts|tsx|jsx|py|sh|bash|zsh|ps1|bat|cmd|sql|go|rs|java|kt|kts|swift|vue|svelte|css|scss|less|c|cpp|cc|h|hpp|cs|rb|php|dart|ets|r|tex)$/.test(ext)) {
    return { kind: "file", ext, badge: extUpper, label: "源码文件", tone: "indigo", glyph: "code" };
  }
  if (/^(?:plecs|slx|mdl|kicad_pcb|kicad_sch|epro|dwg|dxf|step|stp|stl|obj|glb|gltf|psd|ai|sketch|fig|xd)$/.test(ext)) {
    return { kind: "file", ext, badge: extUpper, label: "工程 / 设计", tone: "violet", glyph: "design" };
  }
  return { kind: "file", ext, badge: extUpper, label: ext ? `${extUpper} 附件` : "附件文件", tone: "slate" };
}

const MD_LINK_RE = /(!?)\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|((?:\([^()\n]*\)|(?!\]\()[^()\n])+?))(?:\s+"[^"\n]*")?\s*\)/g;
const BARE_FILE_URI_WITH_EXT_RE = /\bfile:\/\/\/[^\r\n"'<>|*?)）\]】，。；！？、]+?\.(?:7z|[A-Za-z][A-Za-z0-9_-]{0,11})(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)?(?=$|[\s)）\]】"'>，。；！？、,;])/gi;
const BARE_FILE_URI_RE = /\bfile:\/\/\/[^\s)）\]】"'>]+/gi;

function isPlausibleMdLinkTarget(target, { fromAngle = false } = {}) {
  const s = String(target || "").trim();
  if (!s) return false;
  if (fromAngle) return true;
  if (/^(?:https?:\/\/|mailto:|tel:)/i.test(s)) return !/\s/.test(s);
  if (/^(?:file:\/\/|data:|javascript:|vbscript:)/i.test(s)) return true;
  if (/^(?:\\\\\?\\|\\\\|[A-Za-z]:[\\/]|\/(?:Users|home|tmp|var|opt|etc)\/|\.{1,2}[\\/])/.test(s)) return true;
  if (/\s/.test(s)) {
    if (/[。；！？]/.test(s)) return false;
    return isLikelyLocalFileRef(s);
  }
  return /[\\/.:#]/.test(s);
}

const SOURCE_HTML_DIR_RE = /(?:^|[\\/])(?:src|public|tests?|__tests__|spec|scripts|lib|components|pages|views|templates|layouts|entry|app|android-app|harmony-app|pc-server|node_modules|\.github)[\\/]/i;
const SOURCE_HTML_NAME_RE = /^(?:index|mobile|desktop|app|main|404|500|error|loaders-showcase|template|layout|popup|options|background|devtools)\.html?$/i;
const EXPLICIT_ATTACHMENT_LABEL_RE = /^(?:下载|附件|导出|获取|点击下载|保存|download\b|attachment\b)/i;

function isLikelyLocalFileRef(rawTarget) {
  const { cleanTarget } = splitLocalFileAnchor(rawTarget);
  if (!cleanTarget) return false;
  if (/^(?:https?:|mailto:|tel:|data:|javascript:|#)/i.test(cleanTarget)) return false;
  if (/[\\/]$/.test(cleanTarget)) return false;
  const localPath = normalizeLocalMediaPath(cleanTarget);
  if (!localPath || BLOCKED_LOCAL_FILE_RE.test(localPath)) return false;
  const base = shortenLocalPathLabel(localPath);
  if (!base || base.startsWith(".")) return false;
  return /\.[a-zA-Z0-9][a-zA-Z0-9_-]{0,11}$/.test(base);
}

function isGenericBareName(name) {
  const stem = name.replace(/\.[^.]+$/, "").normalize("NFKC").trim();
  return stem.length < 4 || /^(?:\d+|(?:p(?:age)?|slide|image|picture|img|file|thumb(?:nail)?|preview|screenshot|output|sample|test|result|final|cover|index|download|export|demo|预览图?|截图|水印|封面|第?\d+页|样例|图片|总览|成品|文件|未命名)[\s._-]*(?:v?\d+)?)$/i.test(stem);
}

function shouldAutoPromoteFileCard(rawTarget, { label = "", explicit = false } = {}) {
  if (explicit) return true;
  const { cleanTarget, lineAnchor } = splitLocalFileAnchor(rawTarget);
  if (!cleanTarget || lineAnchor) return false;
  if (/^(?:https?:|mailto:|tel:|data:|javascript:|#)/i.test(cleanTarget)) return false;
  if (/[\\/]$/.test(cleanTarget)) return false;
  const localPath = normalizeLocalMediaPath(cleanTarget);
  if (!localPath || BLOCKED_LOCAL_FILE_RE.test(localPath)) return false;
  if (!/[\\/]/.test(localPath) && isGenericBareName(localPath)) return false;
  if (/\.(?:apk|hap|ipa|exe|msi|dmg|deb|rpm|dll|bat|cmd|ps1|sys)$/i.test(localPath)) {
    return EXPLICIT_ATTACHMENT_LABEL_RE.test(String(label).trim()) && isLikelyLocalFileRef(cleanTarget);
  }
  if (MEDIA_EXT_RE.test(localPath)) {
    if (/\.ico$/i.test(localPath)) return false;
    if (/\.svg$/i.test(localPath) && SOURCE_HTML_DIR_RE.test(localPath)) return false;
    return true;
  }
  const cleanLabel = String(label || "").trim();
  if (cleanLabel && EXPLICIT_ATTACHMENT_LABEL_RE.test(cleanLabel)) {
    return isLikelyLocalFileRef(cleanTarget);
  }
  if (!DELIVERABLE_BARE_EXT_RE.test(localPath)) return false;
  if (/\.html?$/i.test(localPath)) {
    const base = shortenLocalPathLabel(localPath);
    if (SOURCE_HTML_NAME_RE.test(base) || SOURCE_HTML_DIR_RE.test(localPath)) {
      return false;
    }
  }
  return true;
}

function buildPromotedMediaPathSet(mediaItems) {
  const set = new Set();
  if (!Array.isArray(mediaItems) || !mediaItems.length) return set;
  for (const item of mediaItems) {
    if (!item || item.verifyRequired) continue;
    const fp = String(item.filePath || "").trim();
    if (!fp) continue;
    set.add(fp.replace(/\\/g, "/").toLowerCase());
  }
  return set;
}

function buildMediaUrls(rawTarget, threadId, opts = {}) {
  const rawStr = String(rawTarget || "").trim();
  if (!rawStr) return null;
  if (/^data:image\//i.test(rawStr)) {
    return { kind: "image", previewUrl: rawStr, downloadUrl: rawStr, name: opts.name || "image.png", badge: "IMG", label: "图片", tone: "rose" };
  }
  if (/^https?:\/\//i.test(rawStr)) {
    const cleanUrl = rawStr.split(/[?#]/)[0];
    if (VIDEO_EXT_RE.test(cleanUrl)) {
      return { kind: "video", previewUrl: rawStr, downloadUrl: rawStr, name: opts.name || shortenLocalPathLabel(cleanUrl) || "video.mp4" };
    }
    if (IMAGE_EXT_RE.test(cleanUrl)) {
      return { kind: "image", previewUrl: rawStr, downloadUrl: rawStr, name: opts.name || shortenLocalPathLabel(cleanUrl) || "image.png" };
    }
    if (AUDIO_EXT_RE.test(cleanUrl)) {
      const meta = getFileTypeMeta(cleanUrl);
      return { kind: "audio", previewUrl: rawStr, downloadUrl: rawStr, name: opts.name || shortenLocalPathLabel(cleanUrl) || "audio.mp3", ...meta };
    }
    return null;
  }
  if (!threadId) return null;
  const { cleanTarget, lineAnchor } = splitLocalFileAnchor(rawStr);
  if (!cleanTarget || /^(?:mailto:|tel:|data:|javascript:|#)/i.test(cleanTarget)) return null;
  if (/[\\/]$/.test(cleanTarget)) return null;

  const localPath = normalizeLocalMediaPath(cleanTarget);
  if (!localPath || BLOCKED_LOCAL_FILE_RE.test(localPath)) return null;
  const meta = getFileTypeMeta(localPath);
  if (meta.kind === "file" && !meta.ext) return null;

  const name = String(opts.name || "").trim() || shortenLocalPathLabel(localPath) || "download";
  const qThread = encodeURIComponent(threadId);
  const qPath = encodeURIComponent(localPath);
  const rawUrl = `${connectionBase}/api/thread/file?threadId=${qThread}&path=${qPath}&mode=raw`;
  const downloadUrl = `${rawUrl}&download=1`;
  const isRasterThumb = meta.kind === "image" && /\.(?:png|jpe?g|webp|gif)$/i.test(localPath);
  const previewUrl = isRasterThumb
    ? `${connectionBase}/api/thread/image?threadId=${qThread}&path=${qPath}&pv=2&w=1280`
    : rawUrl;
  const normKeyPath = localPath.replace(/\\/g, "/").toLowerCase();
  return {
    ...meta,
    filePath: localPath,
    lineAnchor: lineAnchor || null,
    previewUrl,
    downloadUrl,
    probeUrl: rawUrl,
    name,
    sizeLabel: String(opts.sizeLabel || "").trim(),
    verifyRequired: Boolean(opts.verifyRequired),
    key: `${meta.kind}:${normKeyPath}`,
  };
}

// Resolve structured file references before bare-path detection can stop at a
// space. Only prose is eligible. Examples in code must remain literal.
function rewriteCodexFiles(raw, replace, streaming = false) {
  if (!raw.includes(":codex") && !(streaming && /:c(?:o(?:d(?:e)?)?)?$/.test(raw))) return raw;
  const token = ":codex-file-citation";
  const rows = raw.split("\n");
  let fence = "";
  return rows.map((row, index) => {
    const marker = row.trimStart().match(/^(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !row.trim().slice(marker[1].length)) fence = "";
      return row;
    }
    if (fence || !row.includes(":")) return row;
    const last = streaming && index === rows.length - 1;
    const tail = row.lastIndexOf(":");
    if (last && tail < row.length - 1 && token.startsWith(row.slice(tail))) row = row.slice(0, tail);
    if (!row.includes(token)) return row;
    return row.replace(/`[^`\n]*`|::?codex-file-citation\{((?:[^"'}\n]|"[^"\n]*"|'[^'\n]*')*)\}|::?codex-file-citation\{.*$/g,
      (full, attrs) => {
        if (full.startsWith("`")) return full;
        if (attrs == null) return last ? "" : "（文件引用不完整）";
        const fields = new Map();
        for (const m of attrs.matchAll(/(?:^|\s)([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
          fields.set(m[1], m[2] ?? m[3]);
        }
        let path = (fields.get("path") || "").trim();
        if (/^[a-z]:\\\\/i.test(path)) path = path.replace(/\\\\/g, "\\");
        const local = !/^[a-z][\w+.-]*:/i.test(path) || /^(?:[a-z]:[\\/]|file:\/\/\/)/i.test(path);
        if (!local || /^[\\/]{2}/.test(path) || /[<>"`|\x00-\x1f]/.test(path) || !isLikelyLocalFileRef(path)) {
          return "（文件不可预览）";
        }
        return replace(path, (fields.get("purpose") || "output") === "output");
      });
  }).join("\n");
}

function renderAgentReply(text, media, isStreaming = false) {
  const promotedPaths = buildPromotedMediaPathSet(media);
  const placed = new Set();
  const md = renderMarkdown(text, { isStreaming, promotedPaths, media, placed });
  return { md, rest: placed.size ? media.filter(item => !placed.has(item)) : media };
}

function extractMediaFromText(rawText, threadId) {
  const text = String(rawText || "");
  if (!text || !threadId) return [];
  const found = [];
  const seen = new Set();
  const seenByName = new Set();
  let fileCardCount = 0;
  const MAX_FILE_CARDS = 12;

  const push = (target, opts = {}) => {
    const built = buildMediaUrls(target, threadId, opts);
    if (!built) return;
    const key = built.key || built.previewUrl;
    if (seen.has(key)) return;
    if (opts.verifyRequired && seenByName.has(built.name.toLowerCase())) return;
    if (built.kind === "file") {
      if (fileCardCount >= MAX_FILE_CARDS) return;
      fileCardCount += 1;
    }
    seen.add(key);
    seenByName.add(built.name.toLowerCase());
    const cleanLabel = String(opts.label || "").trim();
    if (
      cleanLabel
      && !/^[A-Za-z]:[\\/]|^file:\/\//i.test(cleanLabel)
      && !/^(?:打开|查看|定位|进入|下载).*(?:目录|文件夹|路径|本地|位置)$/.test(cleanLabel)
      && cleanLabel.length <= 48
    ) {
      built.caption = cleanLabel;
    }
    found.push(built);
  };

  // 0. 用户上传的附件记录：[附件文件] 需求.docx (1.2 MB) -> C:\...\需求.docx
  const nonUploadLines = [];
  let fence = "";
  for (const line of text.split(/\r?\n/)) {
    const marker = line.trimStart().match(/^(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence)) fence = "";
      continue;
    }
    if (fence) continue;
    const um = line.trim().match(UPLOAD_NOTE_LINE_RE);
    if (um) {
      push(um[3].trim(), { name: um[1].trim(), sizeLabel: um[2].trim() });
    } else {
      nonUploadLines.push(line);
    }
  }
  let prose = rewriteCodexFiles(nonUploadLines.join("\n"), (path, output) => {
    if (output && !splitLocalFileAnchor(path).lineAnchor) push(path);
    return " ";
  }, true);

  // 1. Markdown 图片、媒体或本地可交付文件链接 ![alt](target) / [label](target)（源码/配置引用保留行内胶囊，不刷屏弹出底部附件卡）
  prose = prose.replace(MD_LINK_RE, (full, _bang = "", label = "", angleTarget = "", plainTarget = "") => {
    const target = markdownFileTarget(angleTarget || plainTarget);
    if (!isPlausibleMdLinkTarget(target, { fromAngle: Boolean(angleTarget) })) {
      return full;
    }
    const cleanLabel = String(label || "").trim().replace(/^`([^`]+)`$/, "$1");
    const cleanNoQuery = target.split(/[?#]/)[0];
    const isImgSyntax = _bang === "!";
    const isRemoteMedia = /^https?:\/\/|^data:image\//i.test(target) && (MEDIA_EXT_RE.test(cleanNoQuery) || /^data:image\//i.test(target));
    if (isImgSyntax || isRemoteMedia) {
      push(target, { label: cleanLabel });
      return " ";
    }
    if (/^(?:打开|查看|定位|进入|浏览).*(?:目录|文件夹|路径|本地|资源管理器)$/.test(cleanLabel)) {
      return " ";
    }
    if (shouldAutoPromoteFileCard(target, { label: cleanLabel })) {
      push(target, { label: cleanLabel });
    }
    return " ";
  });

  // 2. 裸露 file:///... 本地可交付文件/媒体链接（优先支持含空格文件名，再兜底无空格 URI）
  const handleBareFileUri = (rawUri) => {
    if (shouldAutoPromoteFileCard(rawUri)) {
      push(rawUri);
    }
    return " ";
  };
  prose = prose.replace(BARE_FILE_URI_WITH_EXT_RE, handleBareFileUri);
  prose = prose.replace(BARE_FILE_URI_RE, handleBareFileUri);

  // 3. 反引号内的本地绝对路径（支持含空格文件名）、工作区相对路径或可交付文件名（仅交付类格式自动出卡）
  const codeRefRe = /`([^`\n]{2,360})`/g;
  prose = prose.replace(codeRefRe, (_, rawInner = "") => {
    const inner = String(rawInner).trim();
    if (!inner || /[;&|><$]/.test(inner)) return " ";
    const { cleanTarget, lineAnchor } = splitLocalFileAnchor(inner);
    if (lineAnchor || !shouldAutoPromoteFileCard(cleanTarget)) return " ";
    const isAbs = /^(?:\\\\\?\\)?(?:[A-Za-z]:[\\/]|\/(?:Users|home|tmp|var)\/)/.test(cleanTarget);
    if (isAbs) {
      push(cleanTarget);
      return " ";
    }
    if (!/\s/.test(cleanTarget) && (cleanTarget.includes("/") || cleanTarget.includes("\\"))) {
      push(cleanTarget, { verifyRequired: true });
      return " ";
    }
    if (!/\s/.test(cleanTarget)) {
      push(cleanTarget, { verifyRequired: true });
    }
    return " ";
  });

  // 4. 正文中的裸露本地绝对路径（仅可交付文件与媒体，不含空格避免跨句误吞，排除 #L 行号锚点）
  const absLocalRe = /(?<![A-Za-z])(?:[A-Za-z]:[\\/]|\/(?:Users|home|tmp|var)\/)[^\s`"'<>|*?)）\]】，。；！？、,;]+?\.[A-Za-z0-9][A-Za-z0-9_-]{0,11}(?![A-Za-z0-9_-]|#L\d|:\d)/gi;
  let m;
  while ((m = absLocalRe.exec(prose)) !== null) {
    const cand = m[0].trim();
    if (shouldAutoPromoteFileCard(cand)) {
      push(cand);
    }
  }
  return found;
}

function renderUserMediaGridHtml(mediaItems) {
  if (!Array.isArray(mediaItems) || !mediaItems.length) return "";
  const imageOnly = mediaItems.every((it) => it.kind === "image");
  const isSingle = imageOnly && mediaItems.length === 1;
  const tiles = mediaItems.map((item) => {
    const title = item.caption || item.name || (item.kind === "video" ? "视频" : item.kind === "image" ? "图片" : "附件");
    const safeName = escapeHtml(item.name || "download");
    const safeTitle = escapeHtml(title);
    const safePrev = escapeHtml(item.previewUrl || "");
    const safeDl = escapeHtml(item.downloadUrl || item.previewUrl || "");
    if (item.kind === "video") {
      return `
        <div class="user-media-video-tile">
          <video class="user-media-video" controls playsinline webkit-playsinline preload="metadata" src="${safePrev}"></video>
        </div>
      `;
    }
    if (item.kind === "image") {
      const isLocalThumb = Boolean(item.filePath && item.previewUrl?.startsWith(connectionBase + "/api/thread/image?"));
      const thumbUrl = isLocalThumb
        ? item.previewUrl.replace(/&w=1280$/, isSingle ? "&w=768" : "&w=560")
        : (item.previewUrl || "");
      const safeThumb = escapeHtml(thumbUrl);
      return `
        <button type="button" class="user-media-thumb-btn ${isSingle ? "is-single" : ""}" data-lightbox-src="${safePrev}" data-lightbox-dl="${safeDl}" data-lightbox-name="${safeName}" title="${safeTitle}" aria-label="查看图片 ${safeTitle}">
          <img class="user-media-thumb" loading="lazy" decoding="async" src="${safeThumb}" alt="${safeTitle}" />
        </button>
      `;
    }
    const meta = getFileTypeMeta(item.name || item.filePath || "");
    const badge = escapeHtml(item.badge || meta.badge);
    const tone = escapeHtml(item.tone || meta.tone);
    const subText = [item.label || meta.label, item.sizeLabel].filter(Boolean).join(" · ");
    const safePath = escapeHtml(item.filePath || "");
    const safeProbe = escapeHtml(item.probeUrl || "");
    return `
      <button type="button" class="user-file-tile" ${safePath ? `data-file-preview-path="${safePath}"` : `data-dl-url="${safeDl}"`} data-file-preview-name="${safeName}" data-dl-name="${safeName}" ${safeProbe ? `data-probe-url="${safeProbe}"` : ""} data-file-label="${escapeHtml(item.label || meta.label)}" title="${safeTitle}">
        <span class="file-badge is-sm tone-${tone}">${badge}</span>
        <span class="user-file-tile-meta">
          <span class="user-file-tile-name">${safeTitle}</span>
          <span class="user-file-tile-sub">${escapeHtml(subText || "点击查看")}</span>
        </span>
      </button>
    `;
  });
  return `<div class="user-media-grid ${isSingle ? "is-single" : ""}">${tiles.join("")}</div>`;
}

// Preserve provider order and keep videos between their original image runs.
function renderVisualStacks(items, variant, batchId = "") {
  const trace = Boolean(variant);
  const cls = trace ? " is-trace-" + variant : "";
  const blocks = [];
  for (let i = 0; i < items.length;) {
    const start = i++;
    const video = items[start].kind === "video";
    if (!video) while (items[i]?.kind === "image") i++;
    const run = items.slice(start, i);
    const grid = run.length > 1;
    const cards = run.map((item, n) => {
      const title = escapeHtml(item.caption || item.name || (video ? "视频" : "图片"));
      const name = escapeHtml(item.name || (video ? "video" : "image"));
      const src = escapeHtml(item.previewUrl || "");
      const dl = escapeHtml(item.downloadUrl || item.previewUrl || "");
      const footer = trace || grid ? "" : `<div class="media-footer">
        <span class="media-name">${title}</span>
        <button type="button" class="media-dl-btn" data-dl-url="${dl}" data-dl-name="${name}">${video ? "下载视频" : "下载"}</button>
      </div>`;
      if (video) return `<div class="media-card${trace ? " is-trace-card is-video" : ""}">
        <video class="media-video" controls playsinline webkit-playsinline preload="metadata" src="${src}"></video>${footer}</div>`;

      // Resize local thumbnails only. Preserve signed links and raw downloads.
      const isLocalImg = Boolean(item.filePath && item.previewUrl?.startsWith(connectionBase + "/api/thread/image?"));
      const thumb = isLocalImg
        ? escapeHtml(item.previewUrl.replace(/&w=1280$/, grid ? "&w=640" : "&w=960")) : src;
      const badge = grid ? `<span class="gallery-number" aria-hidden="true">${String(n + 1).padStart(2, "0")}</span>` : "";
      return `<div class="media-card${trace ? " is-trace-card is-image" : ""}${grid ? " is-compact" : ""}">
        <button type="button" class="media-img-btn" data-lightbox-src="${src}" data-lightbox-dl="${dl}" data-lightbox-name="${name}">
          <img class="media-img" loading="lazy" decoding="async" ${grid ? "data-thumb" : "src"}="${thumb}" alt="${title}" />${badge}
        </button>${footer}
      </div>`;
    });
    if (!grid) {
      blocks.push(`<div class="media-stack${cls}">${cards[0]}</div>`);
      continue;
    }
    const pages = [];
    for (let k = 0; k < cards.length; k += 4) {
      const group = cards.slice(k, k + 4);
      const content = group.length === 4
        ? `<div class="gallery-pair">${group[0]}${group[1]}</div><div class="gallery-pair">${group[2]}${group[3]}</div>`
        : group.join("");
      pages.push(`<div class="gallery-page" data-size="${group.length}">${content}</div>`);
    }
    const tools = pages.length > 1 ? buildGalleryToolsHtml() : "";
    blocks.push(`<div class="media-stack${cls} is-grid gallery" data-batch="${escapeHtml(batchId)}">
      <div class="gallery-rail" role="group" aria-label="共 ${run.length} 张图片">${pages.join("")}</div>${tools}</div>`);
  }
  return blocks.join("");
}

function buildGalleryToolsHtml() {
  return `<div class="gallery-tools">
      <span class="gallery-range" aria-live="polite"></span><div class="gallery-dots"></div>
      <div class="gallery-actions"><button type="button" data-gallery-new hidden>有新图 ›</button>
        <button type="button" data-gallery-all aria-label="全部图片"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><path d="M1 1h5v5H1zM10 1h5v5h-5zM1 10h5v5H1zM10 10h5v5h-5z"/></svg>全部</button>
      </div></div>`;
}

// Portrait-heavy batches (>=4 images) leave wide dead space in a 2×2 page and
// shrink each tile to half height. Render them as a single N-column scrollable row.
function shouldUsePortraitStrip(ratios) {
  if (!Array.isArray(ratios) || ratios.length < 4) return false;
  const sample = ratios.slice(0, 4);
  const portraitCount = sample.filter((r) => r > 0 && r < 0.95).length;
  const top = sample[0] + sample[1];
  const bottom = sample[2] + sample[3];
  if (top <= 0 || bottom <= 0) return false;
  const gridRatio = 1 / (1 / top + 1 / bottom);
  return portraitCount >= 3 || (portraitCount >= 2 && gridRatio < 0.92);
}

function computeStripMetrics(ratios) {
  const sample = ratios.slice(0, 4).filter((r) => Number.isFinite(r) && r > 0);
  const sorted = [...sample].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 0.72;
  const r0 = sample[0] || median;
  const r1 = sample[1] || median;
  const r2 = sample[2] || median;
  const r3 = sample[3] || median;
  const ultraTall = (r0 + r1 + r2) <= 1.55;
  const denom = ultraTall
    ? (r0 + r1 + r2 + 0.45 * r3)
    : (r0 + r1 + 0.5 * r2);
  const gaps = ultraTall ? 3 : 2;
  const maxR = Math.min(Math.max(...sample, 0.5), 1.85);
  return {
    median,
    heightExpr: `min(var(--page-limit), (100cqw - var(--gap) * ${gaps}) / ${denom.toFixed(4)}, 100cqw / ${maxR.toFixed(4)})`,
  };
}

const galleryPositions = new Map();

function updateGalleryStrip(gallery) {
  const album = gallery._album;
  if (!album?.position?.strip) return;
  const { rail, count, position } = album;
  const cards = album.stripCards || Array.from(rail.children);
  const viewWidth = rail.clientWidth;
  if (!viewWidth) {
    for (let i = 0; i < Math.min(cards.length, 6); i++) {
      const img = cards[i].querySelector("img[data-thumb]:not([src])");
      if (img) img.src = img.dataset.thumb;
    }
    const tools = gallery.querySelector(".gallery-tools");
    if (tools) {
      tools.hidden = false;
      const endNum = Math.min(count, 3);
      const rangeEl = tools.querySelector(".gallery-range");
      if (rangeEl) rangeEl.textContent = `1–${endNum} / ${count}`;
      const freshBtn = tools.querySelector("[data-gallery-new]");
      if (freshBtn) freshBtn.hidden = !position.fresh;
    }
    return;
  }

  const viewLeft = rail.scrollLeft;
  const maxScroll = Math.max(0, rail.scrollWidth - viewWidth);
  const loadStart = viewLeft - viewWidth;
  const loadEnd = viewLeft + viewWidth * 2.2;
  let firstVisible = -1;
  let lastVisible = -1;

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    const left = card.offsetLeft;
    const width = card.offsetWidth;
    const right = left + width;
    if (right >= loadStart && left <= loadEnd) {
      const img = card.querySelector("img[data-thumb]:not([src])");
      if (img) img.src = img.dataset.thumb;
    }
    if (width > 0) {
      const overlap = Math.min(right, viewLeft + viewWidth) - Math.max(left, viewLeft);
      if (overlap >= Math.min(width * 0.35, 36)) {
        if (firstVisible < 0) firstVisible = i;
        lastVisible = i;
      }
    }
  }
  if (firstVisible < 0) {
    firstVisible = 0;
    lastVisible = Math.min(count - 1, 2);
  }
  const scrollable = maxScroll > 4;
  if (!scrollable || viewLeft >= maxScroll - 4) {
    lastVisible = count - 1;
    position.fresh = false;
  } else if (lastVisible === count - 1) {
    position.fresh = false;
  }

  const tools = gallery.querySelector(".gallery-tools");
  if (!tools) return;
  tools.hidden = !scrollable && count <= 4;

  const firstNum = firstVisible + 1;
  const endNum = Math.max(firstNum, lastVisible + 1);
  const rangeText = firstNum === endNum ? `${firstNum} / ${count}` : `${firstNum}–${endNum} / ${count}`;
  const rangeEl = tools.querySelector(".gallery-range");
  if (rangeEl && rangeEl.textContent !== rangeText) rangeEl.textContent = rangeText;

  const freshBtn = tools.querySelector("[data-gallery-new]");
  if (freshBtn) freshBtn.hidden = !position.fresh;

  const dots = tools.querySelector(".gallery-dots");
  if (!dots) return;
  if (!scrollable) {
    album.stripStops = 1;
    if (album.lastStripDotsKey !== "none") {
      album.lastStripDotsKey = "none";
      dots.innerHTML = "";
    }
    return;
  }
  const stops = Math.max(2, Math.ceil((rail.scrollWidth - 8) / Math.max(1, viewWidth)));
  const activeStop = Math.min(stops - 1, Math.round((viewLeft / maxScroll) * (stops - 1)));
  album.stripStops = stops;
  const dotsKey = `${stops}:${activeStop}`;
  if (album.lastStripDotsKey !== dotsKey) {
    album.lastStripDotsKey = dotsKey;
    const start = Math.max(0, Math.min(activeStop - 2, stops - 5));
    dots.innerHTML = Array.from({ length: Math.min(5, stops) }, (_, i) =>
      `<button type="button" data-gallery-page="${start + i}" aria-current="${start + i === activeStop}" aria-label="第 ${start + i + 1} 屏"></button>`
    ).join("");
  }
}

function enableGalleryStrip(gallery, ratios, { restoreScroll = false } = {}) {
  const album = gallery._album;
  if (!album || album.stripReady) return;
  const { rail, position } = album;
  const cards = Array.from(rail.querySelectorAll(".media-card"));
  if (cards.length < 4) return;

  const { median, heightExpr } = computeStripMetrics(ratios);
  position.strip = true;
  position.stripRatios = ratios.slice(0, 4);
  album.stripReady = true;
  album.stripCards = cards;

  gallery.style.setProperty("--strip-ratio", median.toFixed(4));
  if (CSS.supports("width", "1cqw")) gallery.style.setProperty("--strip-h", heightExpr);

  const onImgSized = (img) => {
    if (!img.naturalWidth || !img.naturalHeight) return;
    img.style.setProperty("--item-ratio", (img.naturalWidth / img.naturalHeight).toFixed(4));
    img.dataset.sized = "1";
    updateGalleryStrip(gallery);
  };

  for (const card of cards) {
    const img = card.querySelector("img");
    if (!img) continue;
    img.style.removeProperty("--fit-width");
    if (img.naturalWidth && img.naturalHeight) {
      img.style.setProperty("--item-ratio", (img.naturalWidth / img.naturalHeight).toFixed(4));
      img.dataset.sized = "1";
    } else {
      img.addEventListener("load", () => onImgSized(img), { once: true });
    }
  }

  rail.style.removeProperty("height");
  rail.replaceChildren(...cards);
  gallery.classList.add("is-strip");

  if (!gallery.querySelector(".gallery-tools")) {
    gallery.insertAdjacentHTML("beforeend", buildGalleryToolsHtml());
  }

  if (restoreScroll && position.scrollLeft > 0) {
    rail.scrollLeft = position.scrollLeft;
  } else if (!restoreScroll && position.page > 0) {
    const targetCard = cards[Math.min(cards.length - 1, position.page * 4)];
    if (targetCard) rail.scrollLeft = targetCard.offsetLeft;
    position.scrollLeft = rail.scrollLeft;
  }

  updateGalleryStrip(gallery);
}

function syncGalleryRailHeight(gallery) {
  const album = gallery?._album;
  if (!album || album.position?.strip) return;
  const { rail, position } = album;
  if (rail.children.length < 2) {
    rail.style.removeProperty("height");
    return;
  }
  const pageEl = rail.children[position.page];
  if (!pageEl) return;
  const imgs = Array.from(pageEl.querySelectorAll("img"));
  if (!imgs.length || !imgs.every((img) => img.naturalWidth > 0 && img.naturalHeight > 0)) return;
  const h = Math.ceil(pageEl.getBoundingClientRect().height);
  if (h > 24) rail.style.height = `${h}px`;
}

function showGalleryPage(gallery, page) {
  const { rail, count, position } = gallery._album;
  const last = rail.children.length - 1;
  position.page = page;
  if (page === last) position.fresh = false;
  for (let n = Math.max(0, page - 1); n <= Math.min(last, page + 1); n++) {
    for (const img of rail.children[n].querySelectorAll("img[data-thumb]:not([src])")) img.src = img.dataset.thumb;
  }
  if (!last) return;
  const first = page * 4 + 1;
  const end = Math.min(count, first + 3);
  gallery.querySelector(".gallery-range").textContent = first === end ? `${first} / ${count}` : `${first}–${end} / ${count}`;
  gallery.querySelector("[data-gallery-new]").hidden = !position.fresh;
  const dots = gallery.querySelector(".gallery-dots");
  const start = Math.max(0, Math.min(page - 2, last - 4));
  dots.innerHTML = Array.from({ length: Math.min(5, last + 1) }, (_, i) =>
    `<button type="button" data-gallery-page="${start + i}" aria-current="${start + i === page}" aria-label="第 ${start + i + 1} 页"></button>`
  ).join("");
  syncGalleryRailHeight(gallery);
}

// The width of a row is height × sum(aspect ratios) + its internal gaps.
// Solve for one shared outer edge before sizing the tiles. Container units
// keep the result responsive even when a hidden timeline opens or rotates.
function fitGalleryPage(page, images) {
  if (images.some(img => !img.naturalWidth || !img.naturalHeight)) return;
  const ratios = images.map(img => img.naturalWidth / img.naturalHeight);
  const [a, b, c, d] = ratios;
  const three = ratios.length === 3;
  const portraits = three && ratios.every(r => r < 1);
  const wide = three && a > 1;
  page.classList.toggle("wide-first", wide);
  page.classList.toggle("portrait-row", portraits);
  if (!CSS.supports("width", "1cqw")) return;

  const style = page.style;
  const size = (i, expr) => images[i].style.setProperty("--fit-width", expr);
  if (ratios.length === 2 || portraits) {
    const sum = ratios.reduce((x, y) => x + y, 0);
    style.setProperty("--row-h", `min(var(--page-limit), (100cqw - var(--gap) * ${ratios.length - 1}) / ${sum})`);
    ratios.forEach((r, i) => size(i, `calc(var(--row-h) * ${r})`));
  } else if (three && !wide) {
    // A portrait on the left and two images stacked on the right.
    const right = 1 / (1 / b + 1 / c);
    style.setProperty("--column-h", `min(var(--page-limit), (100cqw - var(--gap) + var(--gap) * ${right}) / ${a + right})`);
    size(0, `calc(var(--column-h) * ${a})`);
    const w = `calc((var(--column-h) - var(--gap)) * ${right})`;
    size(1, w);
    size(2, w);
  } else {
    // Two rows. Only rows containing two images need a horizontal gap.
    const top = wide ? a : a + b;
    const bottom = wide ? b + c : c + d;
    const gapOffset = (wide ? 0 : 1 / top) + 1 / bottom;
    style.setProperty("--block-w", `min(100cqw, (var(--page-limit) - var(--gap) + var(--gap) * ${gapOffset}) / ${1 / top + 1 / bottom})`);
    ratios.forEach((r, i) => {
      const row = i < (wide ? 1 : 2) ? top : bottom;
      size(i, wide && i === 0 ? "var(--block-w)" : `calc((var(--block-w) - var(--gap)) * ${r / row})`);
    });
  }
  page.classList.add("is-fitted");
}

function hydrateGallery(gallery) {
  if (gallery._album) return;
  const rail = gallery.firstElementChild;
  const buttons = Array.from(rail.querySelectorAll("[data-lightbox-src]"));
  const count = buttons.length;
  const firstSrc = buttons[0].dataset.lightboxSrc;
  const key = JSON.stringify([gallery.dataset.batch, gallery.className, firstSrc.startsWith("data:") ? firstSrc.slice(-128) : firstSrc]);
  const old = galleryPositions.get(key);
  const position = {
    count,
    page: Math.min(old?.page || 0, rail.children.length - 1),
    fresh: Boolean(old && (old.fresh || count > old.count)),
    strip: Boolean(old?.strip),
    stripRatios: old?.stripRatios || null,
    scrollLeft: old?.scrollLeft || 0,
  };
  // A long conversation can unload older turns. Do not retain every URL.
  if (galleryPositions.size >= 256 && !old) galleryPositions.delete(galleryPositions.keys().next().value);
  galleryPositions.set(key, position);
  gallery._album = { rail, buttons, count, position };
  rail.addEventListener("scroll", () => {
    if (!rail.clientWidth) return;
    if (position.strip) {
      position.scrollLeft = rail.scrollLeft;
      updateGalleryStrip(gallery);
      return;
    }
    const page = Math.max(0, Math.min(rail.children.length - 1, Math.round(rail.scrollLeft / rail.clientWidth)));
    if (page !== position.page) showGalleryPage(gallery, page);
  }, { passive: true });
  if (position.strip && position.stripRatios) {
    enableGalleryStrip(gallery, position.stripRatios, { restoreScroll: true });
    return;
  }
  const pages = Array.from(rail.children);
  const arrangePage = (page, pageIndex, images) => {
    if (position.strip) return;
    if (pageIndex === 0 && count >= 4 && images.length === 4 && images.every((img) => img.naturalWidth > 0 && img.naturalHeight > 0)) {
      const ratios = images.map((img) => img.naturalWidth / img.naturalHeight);
      if (shouldUsePortraitStrip(ratios)) {
        enableGalleryStrip(gallery, ratios);
        return;
      }
    }
    if (page.dataset.size !== "1") fitGalleryPage(page, images);
    if (pageIndex === position.page) syncGalleryRailHeight(gallery);
  };
  pages.forEach((page, pageIndex) => {
    const images = Array.from(page.querySelectorAll("img"));
    const arrange = () => arrangePage(page, pageIndex, images);
    for (const img of images) img.addEventListener("load", arrange, { once: true });
  });
  showGalleryPage(gallery, position.page);
  if (position.page) rail.scrollLeft = position.page * rail.clientWidth;
  pages.forEach((page, pageIndex) => {
    if (position.strip) return;
    const images = Array.from(page.querySelectorAll("img"));
    if (images.every((img) => img.complete && img.naturalWidth > 0 && img.naturalHeight > 0)) {
      arrangePage(page, pageIndex, images);
    }
  });
}

// Only the upper part of the sheet is visible. Keep each mark inside that
// area even when the filename fits on a single line. No system fonts needed.
const FILE_CARD_MARKS = {
  word: "M10 22h5l3.4 14L22 22h4l3.6 14L33 22h5l-5.8 20h-5L24 29l-3.2 13h-5Z",
  pdf: "M9 26h5a4.2 4.2 0 0 1 0 8.4h-2.2V38H9Zm2.8 2.4V32h2a1.8 1.8 0 0 0 0-3.6ZM20 26h4.4c7.5 0 7.5 12 0 12H20Zm2.8 2.4v7.2h1.4c4 0 4-7.2 0-7.2ZM32 26h8v2.5h-5.2V31h4.6v2.5h-4.6V38H32Z",
  powerpoint: "M17 22h8.1c10.2 0 10.2 13.6 0 13.6h-3.5V42H17Zm4.6 3.8v6h3.2c4.4 0 4.4-6 0-6Z",
  slides: "M11 22h26v16H25.5v3H30v2H18v-2h4.5v-3H11Zm10 3v10l8-5Z",
  excel: "M14.5 22h5.6l4 6.7 4-6.7h5.4l-6.6 9.8 6.9 10.2h-5.7L24 35l-4.2 7h-5.6l6.9-10.2Z",
  table: "M12 23h24v18H12Zm2.5 5v4H21v-4Zm9 0v4h10v-4Zm-9 6v4.5H21V34Zm9 0v4.5h10V34Z",
  archive: "M20 0h4v4h-4Zm4 4h4v4h-4Zm-4 4h4v4h-4Zm4 4h4v4h-4Zm-4 4h4v4h-4Zm4 4h4v4h-4Zm-4 4h8l2 13a3 3 0 0 1-3 3h-6a3 3 0 0 1-3-3Zm1.4 9-.4 4h6l-.4-4Z",
  markdown: "M9 39V25h3.6l4.1 6.3 4.1-6.3H24v14h-3.4v-8.3l-4 6-4.2-6V39Zm22-14h3.5v7h4.6l-6.4 7-6.4-7H31Z",
  code: "m16 25 2 2-5 5 5 5-2 2-7-7Zm16 0 7 7-7 7-2-2 5-5-5-5Zm-7-3h3l-5 20h-3Z",
  package: "M12 22h24v20H12Zm10.5 3v7l-3-3-2 2L24 38l6.5-7-2-2-3 3v-7Z",
  book: "M11 23q6-2 12 1v18q-6-3-12-1Zm26 0q-6-2-12 1v18q6-3 12-1Z",
  design: "m24 20 12 6-12 6-12-6Zm-12 9 11 5.5V45l-11-5.5Zm24 0-11 5.5V45l11-5.5Z",
  text: "M12 23h24v3H12Zm0 7h24v3H12Zm0 7h16v3H12Z",
};

function renderFileCardGlyph(item) {
  const meta = item.ext && item.tone ? item : getFileTypeMeta(item.filePath || item.name);
  const mark = Object.hasOwn(FILE_CARD_MARKS, meta.glyph) ? FILE_CARD_MARKS[meta.glyph] : FILE_CARD_MARKS.text;
  return `<span class="doc-glyph tone-${escapeHtml(meta.tone)}" aria-hidden="true">
    <svg viewBox="0 0 48 88" fill="currentColor">
      <path d="M6 0h26q2 0 3.5 1.5l11 11Q48 14 48 16v72H0V6a6 6 0 0 1 6-6Z"/>
      <path fill="#000" opacity=".1" d="M34 2l14 14v13L35 16q-1-1-1-4Z"/>
      <path fill="#fff" opacity=".52" d="M33 .1q1.3.2 2.5 1.4l11 11q1.2 1.2 1.4 2.5H38a5 5 0 0 1-5-5Z"/>
      <path fill="#fff" fill-rule="evenodd" d="${mark}"/>
    </svg>
  </span>`;
}

function renderMediaCardsHtml(mediaItems, batchId = "") {
  if (!Array.isArray(mediaItems) || !mediaItems.length) return "";
  const visualItems = mediaItems.filter((it) => it.kind === "image" || it.kind === "video");
  const audioItems = mediaItems.filter((it) => it.kind === "audio");
  const fileItems = mediaItems.filter((it) => it.kind !== "image" && it.kind !== "video" && it.kind !== "audio");
  const sections = [];

  if (visualItems.length) sections.push(renderVisualStacks(visualItems, "", batchId));

  if (audioItems.length) {
    const cards = audioItems.map((item) => {
      const probeUrl = item.probeUrl || "";
      const cached = probeUrl ? cachedFileProbe(probeUrl) : null;
      if (cached && !cached.ok && item.verifyRequired) return "";
      const title = item.caption || item.name || "音频";
      const safeName = escapeHtml(item.name || "audio");
      const safeTitle = escapeHtml(title);
      const safePrev = escapeHtml(item.previewUrl || "");
      const safeDl = escapeHtml(item.downloadUrl || item.previewUrl || "");
      const safeProbe = escapeHtml(probeUrl);
      const badge = escapeHtml(item.badge || "AUDIO");
      const label = item.label || "音频";
      const sizePart = cached
        ? (cached.ok ? (Number.isFinite(cached.size) && cached.size >= 0 ? formatAttachBytes(cached.size) : (item.sizeLabel || "")) : "电脑端暂不可访问")
        : (item.sizeLabel || "");
      const subText = [label, sizePart].filter(Boolean).join(" · ");
      const unavailCls = cached && !cached.ok ? " is-unavailable" : "";
      const probedAttr = cached ? ` data-probed="1"` : "";
      return `
        <div class="media-card is-audio${unavailCls}" ${safeProbe ? `data-probe-url="${safeProbe}"` : ""} data-file-label="${escapeHtml(label)}" data-verify-required="${item.verifyRequired ? "1" : "0"}"${probedAttr}>
          <div class="media-audio-head">
            <span class="file-badge is-sm tone-teal">${badge}</span>
            <div class="media-audio-info">
              <span class="media-audio-title">${safeTitle}</span>
              <span class="media-audio-sub">${escapeHtml(subText)}</span>
            </div>
            <button type="button" class="media-dl-btn" data-dl-url="${safeDl}" data-dl-name="${safeName}">下载</button>
          </div>
          <audio class="media-audio" controls preload="metadata" src="${safePrev}"></audio>
        </div>
      `;
    }).filter(Boolean);
    if (cards.length) sections.push(`<div class="media-stack">${cards.join("")}</div>`);
  }

  if (fileItems.length) {
    const cards = fileItems.map((item) => {
      const probeUrl = item.probeUrl || "";
      const cached = probeUrl ? cachedFileProbe(probeUrl) : null;
      if (cached && !cached.ok && item.verifyRequired) return "";
      const title = item.name || item.caption || "附件";
      const safeName = escapeHtml(item.name || "download");
      const safeTitle = escapeHtml(title);
      const safePath = escapeHtml(item.filePath || "");
      const safeDl = escapeHtml(item.downloadUrl || "");
      const safeProbe = escapeHtml(probeUrl);
      const label = item.badge && item.badge !== "FILE" ? item.badge : item.label || "附件文件";
      const sizePart = cached
        ? (cached.ok ? (Number.isFinite(cached.size) && cached.size >= 0 ? formatAttachBytes(cached.size) : (item.sizeLabel || "")) : "电脑端暂不可访问")
        : (item.sizeLabel || "");
      const subText = [label, sizePart].filter(Boolean).join(" · ");
      const unavailCls = cached && !cached.ok ? " is-unavailable" : "";
      const probedAttr = cached ? ` data-probed="1"` : "";
      return `
        <div class="file-card${unavailCls}" ${safeProbe ? `data-probe-url="${safeProbe}"` : ""} data-file-label="${escapeHtml(label)}" data-verify-required="${item.verifyRequired ? "1" : "0"}"${probedAttr}>
          <button type="button" class="file-card-main" data-file-preview-path="${safePath}" data-file-preview-name="${safeName}" ${item.lineAnchor ? `data-file-preview-line="${item.lineAnchor}"` : ""} title="预览 ${safeTitle}" aria-label="预览 ${safeTitle}">
            ${renderFileCardGlyph(item)}
            <span class="file-card-info">
              <span class="file-card-name">${safeTitle}</span>
              <span class="file-card-meta">${escapeHtml(subText)}</span>
            </span>
          </button>
          <div class="file-card-actions">
            <button type="button" class="media-dl-btn" data-dl-url="${safeDl}" data-dl-name="${safeName}" aria-label="下载 ${safeName}" title="下载">${icon("save",20)}</button>
          </div>
        </div>
      `;
    }).filter(Boolean);
    if (cards.length) sections.push(`<div class="file-stack">${cards.join("")}</div>`);
  }

  return sections.join("");
}

let downloadToPhone;

function triggerMediaDownload(url, fileName) {
  if (!url) return;
  const cleanName = String(fileName || "download").trim() || "download";
  const absUrl = new URL(url, window.location.origin).href;
  downloadToPhone ||= createDownloadPanel({
    root: $("downloadNotice"), base: connectionBase, toast: showToast, makeId: createId,
    read: readFileAsDataUrl, hold: holdLineFor,
  });
  if (downloadToPhone(absUrl, cleanName)) return;
  try {
    if (window.HarmonyBridge && typeof window.HarmonyBridge.downloadFile === "function") {
      window.HarmonyBridge.downloadFile(absUrl, cleanName);
      showToast(`正在准备保存：${cleanName}`);
      return;
    }
  } catch {}
  const a = document.createElement("a");
  a.href = absUrl;
  a.download = cleanName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  showToast(`开始下载：${cleanName}`);
}

function cachedFileProbe(url) {
  const cached = state.fileProbeCache.get(url);
  return cached && cached.expiresAt > Date.now() ? cached.result : null;
}

// Repainting a live turn must not poll a missing file every 15 seconds or
// expand a gateway error into dozens of HEAD requests. A transient failure is
// unknown, never evidence that the file was deleted. Manual saves bypass this.
function rememberFileProbe(url, result) {
  const cache = state.fileProbeCache;
  const previous = cache.get(url);
  const failures = result?.ok ? 0 : Math.min(6, (previous?.failures || 0) + 1);
  const ttl = result?.ok ? 120000 : result
    ? Math.min(300000, 15000 * 2 ** (failures - 1))
    : Math.min(30000, 2000 * 2 ** (failures - 1));
  cache.delete(url);
  if (cache.size >= 200) cache.delete(cache.keys().next().value);
  cache.set(url, { result, failures, expiresAt: Date.now() + ttl });
  return result;
}

// Keep a backlog of preview checks from starving the active turn and SSE.
const probeWaiters = [];
let probeCount = 0;
async function withProbeSlot(read) {
  if (probeCount >= 3) await new Promise(resolve => probeWaiters.push(resolve));
  else probeCount++;
  try {
    return await read();
  } finally {
    const next = probeWaiters.shift();
    if (next) next();
    else probeCount--;
  }
}

// Rendered messages are separate roots. Group their file lookups during
// this one synchronous paint, keyed by thread, in server-sized batches.
const openProbeBatches = new Map();
function cardProbe(url) {
  if (!state.batchFileProbeSupported || state.fileProbeInFlight.has(url) ||
      state.fileProbeCache.get(url)?.expiresAt > Date.now()) return probeFile(url);
  let u;
  try { u = new URL(url, window.location.origin); } catch { return probeFile(url); }
  const threadId = u.searchParams.get("threadId");
  const path = u.searchParams.get("path");
  if (!threadId || !path || !u.pathname.endsWith("/api/thread/file")) return probeFile(url);
  let batch = openProbeBatches.get(threadId);
  if (!batch || (batch.paths.size >= 32 && !batch.paths.has(path))) {
    batch = { paths: new Set() };
    openProbeBatches.set(threadId, batch);
    batch.read = Promise.resolve().then(() => {
      if (openProbeBatches.get(threadId) === batch) openProbeBatches.delete(threadId);
      if (batch.paths.size === 1) return undefined;
      return withProbeSlot(async () => {
        if (!state.batchFileProbeSupported) return undefined;
        try {
          const resp = await apiPost("/api/thread/files/probe", { threadId, paths: [...batch.paths] });
          return Array.isArray(resp?.results) ? new Map(resp.results.map(row => [row?.path, row])) : null;
        } catch (err) {
          if (err?.status !== 404 && err?.status !== 405) return null;
          state.batchFileProbeSupported = false;
          return undefined;
        }
      });
    });
  }
  batch.paths.add(path);
  return probeFile(url, batch.read, path);
}

function probeFile(url, batch, path) {
  const previous = state.fileProbeCache.get(url);
  if (previous?.expiresAt > Date.now()) return Promise.resolve(previous.result);
  const existing = state.fileProbeInFlight.get(url);
  if (existing) return existing;
  const job = (async () => {
    if (batch) {
      const rows = await batch;
      // undefined means a singleton or a legacy host. Missing rows in a
      // modern response must not trigger a burst of fallback requests.
      if (rows !== undefined) {
        const row = rows?.get(path);
        if (typeof row?.ok !== "boolean") return rememberFileProbe(url, null);
        if (!row.ok && row.status && ![403, 404, 410].includes(row.status)) return rememberFileProbe(url, null);
        return rememberFileProbe(url, { ok: Boolean(row.ok), size: Number(row.size ?? NaN) });
      }
    }
    return withProbeSlot(async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const resp = await fetch(url, {
          method: "HEAD", credentials: "same-origin", redirect: "manual", priority: "low", signal: controller.signal,
        });
        if (!resp.ok && ![403, 404, 410].includes(resp.status)) return rememberFileProbe(url, null);
        return rememberFileProbe(url, { ok: resp.ok, size: Number(resp.headers.get("content-length") || NaN) });
      } catch {
        return rememberFileProbe(url, null);
      } finally {
        clearTimeout(timer);
      }
    });
  })().finally(() => state.fileProbeInFlight.delete(url));
  state.fileProbeInFlight.set(url, job);
  return job;
}

function hydrateRichContent(root) {
  if (!root?.querySelector?.("[data-math], [data-mermaid-block]")) return;
  void import("./mobile-rich.js?v=0feee6ac099d")
    .then(m => m.hydrateRichContent(root, scrollChatToBottomIfAuto))
    .catch(() => {
      for (const el of root.querySelectorAll("[data-math]")) el.dataset.mathState = "error";
      for (const el of root.querySelectorAll("[data-mermaid-block]")) {
        el.querySelector("[data-mermaid-stage]").hidden = true;
        el.querySelector("pre").hidden = false;
      }
    });
}

function hydrateAttachmentCards(root) {
  hydrateRichContent(root);
  if (!root || typeof fetch !== "function") return;
  for (const gallery of root.querySelectorAll(".gallery")) hydrateGallery(gallery);
  const nodes = Array.from(root.querySelectorAll("[data-probe-url]"));
  if (!nodes.length) return;

  const applyProbeResult = (el, res) => {
    el.dataset.probed = "1";
    const metaEl = el.querySelector(".file-card-meta, .media-audio-sub, .user-file-tile-sub");
    const baseLabel = el.dataset.fileLabel || "";
    if (!res.ok) {
      if (el.dataset.verifyRequired === "1") {
        const stack = el.parentElement;
        el.remove();
        if (stack && (stack.classList.contains("file-stack") || stack.classList.contains("media-stack")) && !stack.children.length) {
          stack.remove();
        }
        return;
      }
      el.classList.add("is-unavailable");
      if (metaEl) metaEl.textContent = [baseLabel, "电脑端暂不可访问"].filter(Boolean).join(" · ");
      return;
    }
    if (metaEl && Number.isFinite(res.size) && res.size >= 0) {
      metaEl.textContent = [baseLabel, formatAttachBytes(res.size)].filter(Boolean).join(" · ");
    }
  };

  for (const el of nodes) {
    if (el.dataset.probed === "1" || !el.dataset.probeUrl) continue;
    const url = el.dataset.probeUrl;
    const cached = cachedFileProbe(url);
    if (cached) applyProbeResult(el, cached);
    else void cardProbe(url).then(res => { if (res && el.isConnected) applyProbeResult(el, res); });
  }
}

let viewingAlbum = null;
let viewingIndex = -1;

const albumNumber = n => String(n + 1).padStart(2, "0");
function albumLabel(item, n) {
  const raw = item.title || item.lightboxName || "";
  const label = raw.split(/[\\/]/).pop().replace(/\.[a-z0-9]{2,5}$/i, "").trim();
  return [albumNumber(n), label].filter(Boolean).join(" · ");
}

function openAlbum(gallery, index) {
  const { buttons } = gallery._album;
  const items = buttons.map(button => ({
    ...button.dataset, thumb: button.querySelector("img").dataset.thumb,
    title: button.querySelector("img").alt,
  }));
  viewingAlbum = items;
  viewingIndex = Math.max(0, index);
  if (index < 0) return showAllImages();
  showAlbumImage(items, index);
}

function albumMode(mode) {
  const single = mode === "single";
  const all = mode === "all";
  const box = $("mediaLightbox");
  box.dataset.mode = mode;
  box.hidden = false;
  $("lightboxStage").hidden = !single;
  $("lightboxStage").classList.remove("is-zoomed");
  $("lightboxNav").hidden = !single || !viewingAlbum;
  $("albumTabs").hidden = !viewingAlbum;
  $("albumTabs").querySelectorAll("button").forEach(btn => btn.setAttribute("aria-pressed", String(btn.dataset.album === mode)));
  $("lightboxDownloadBtn").disabled = all;
  $("albumZoom").hidden = all;
  $("albumZoom").lastElementChild.textContent = "放大查看";
  $("lightboxGrid").hidden = !all;
  if (!all) $("lightboxGrid").replaceChildren();
  if (all) $("lightboxImg").removeAttribute("src");
}

function showAllImages() {
  if (!viewingAlbum) return;
  albumMode("all");
  const grid = $("lightboxGrid");
  grid.innerHTML = viewingAlbum.map((item, n) =>
    `<div class="album-entry">
      <button type="button" data-view-index="${n}" aria-label="第 ${n + 1} 张">
        <img loading="lazy" decoding="async" alt="${escapeHtml(item.title || "")}" src="${escapeHtml(item.thumb)}" />
      </button>
      <span>${escapeHtml(albumLabel(item,n))}</span>
    </div>`
  ).join("");
  grid.scrollTop = 0;
  $("lightboxTitle").textContent = `全部图片 · ${viewingAlbum.length}`;
}

function bindImageReview() {
  $("albumTabs").onclick = e => {
    const mode = e.target.closest("[data-album]")?.dataset.album;
    if (!viewingAlbum || mode === $("mediaLightbox").dataset.mode) return;
    if (mode === "single") showAlbumImage(viewingAlbum, viewingIndex);
    if (mode === "all") showAllImages();
  };
  $("albumZoom").onclick = () => {
    const zoom = $("lightboxStage").classList.toggle("is-zoomed");
    $("albumZoom").lastElementChild.textContent = zoom ? "适应屏幕" : "放大查看";
  };
  $("lightboxImg").onclick = () => $("albumZoom").click();
}

const prefetchedLightboxSrcs = new Set();
function prefetchImageUrl(url) {
  if (!url || prefetchedLightboxSrcs.has(url) || url.startsWith("data:")) return;
  if (prefetchedLightboxSrcs.size >= 64) {
    prefetchedLightboxSrcs.delete(prefetchedLightboxSrcs.keys().next().value);
  }
  prefetchedLightboxSrcs.add(url);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
  } catch {}
}

function showAlbumImage(items, index) {
  const item = items?.[index];
  if (!item) return;
  openLightbox(item.lightboxSrc, item.lightboxDl, item.lightboxName);
  viewingAlbum = items;
  viewingIndex = index;
  albumMode("single");
  $("lightboxNav").hidden = false;
  $("lightboxCounter").textContent = `${index + 1} / ${items.length}`;
  $("lightboxPrev").disabled = index === 0;
  $("lightboxNext").disabled = index === items.length - 1;
  // Silently pre-warm neighbor slides so swiping left/right feels instantaneous.
  if (items[index + 1]?.lightboxSrc) prefetchImageUrl(items[index + 1].lightboxSrc);
  if (items[index - 1]?.lightboxSrc) prefetchImageUrl(items[index - 1].lightboxSrc);
}

function bindAlbumNavigation() {
  bindImageReview();
  const step = delta => showAlbumImage(viewingAlbum, viewingIndex + delta);
  $("lightboxPrev").addEventListener("click", () => step(-1));
  $("lightboxNext").addEventListener("click", () => step(1));
  $("lightboxGrid").addEventListener("click", e => {
    const button = e.target.closest("[data-view-index]");
    if (button) showAlbumImage(viewingAlbum, Number(button.dataset.viewIndex));
  });
  $("lightboxImg").addEventListener("error", () => {
    if (viewingIndex >= 0) $("lightboxImg").alt = "预览失败，可尝试下载原图";
  });
  document.addEventListener("keydown", e => {
    if (viewingIndex < 0 || $("lightboxStage").hidden || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    step(e.key === "ArrowLeft" ? -1 : 1);
  });
  const stage = $("lightboxStage");
  let start;
  stage.addEventListener("touchstart", e => {
    start = viewingIndex >= 0 && !stage.classList.contains("is-zoomed") && e.touches.length === 1 ? e.touches[0] : null;
  }, { passive: true });
  stage.addEventListener("touchcancel", () => { start = null; });
  stage.addEventListener("touchend", e => {
    if (!start || viewingIndex < 0 || window.visualViewport?.scale > 1.01) return;
    const dx = e.changedTouches[0].clientX - start.clientX;
    const dy = e.changedTouches[0].clientY - start.clientY;
    start = null;
    if (Math.abs(dx) > Math.max(36, Math.abs(dy) * 1.3)) step(dx < 0 ? 1 : -1);
  }, { passive: true });
}

function openLightbox(src, downloadUrl, fileName) {
  const box = $("mediaLightbox");
  const img = $("lightboxImg");
  if (!box || !img || !src) return;
  viewingAlbum = null;
  viewingIndex = -1;
  albumMode("single");
  $("lightboxGrid").hidden = $("lightboxNav").hidden = true;
  $("lightboxGrid").replaceChildren();
  $("lightboxDownloadBtn").hidden = $("lightboxStage").hidden = false;
  img.alt = "预览图片";
  state.lightboxDownloadUrl = downloadUrl || src;
  state.lightboxFileName = fileName || "image.png";
  $("lightboxTitle").textContent = state.lightboxFileName;
  img.src = src;
  box.hidden = false;
}

function closeLightbox() {
  const box = $("mediaLightbox");
  if (!box) return;
  box.hidden = true;
  viewingAlbum = null;
  viewingIndex = -1;
  $("lightboxGrid")?.replaceChildren();
  $("lightboxImg")?.removeAttribute("src");
}

function parseDelimitedTableRows(rawText, delimiter = ",", maxRows = 300) {
  const text = String(rawText || "").replace(/\r\n?/g, "\n");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (rows.length >= maxRows + 1) break;
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => String(c || "").trim() !== ""));
}

function renderFileCodeLinesHtml(content, { startLine = null, endLine = null } = {}) {
  const lines = String(content ?? "").replace(/\r\n?/g, "\n").split("\n");
  const sLine = Number(startLine) || 0;
  const eLine = Number(endLine) || sLine;
  const rows = lines.map((line, idx) => {
    const ln = idx + 1;
    const hit = sLine > 0 && ln >= sLine && ln <= eLine;
    return `<div class="file-code-line${hit ? " is-highlight" : ""}" data-line-no="${ln}"><span class="file-code-ln">${ln}</span><span class="file-code-txt">${escapeHtml(line || " ")}</span></div>`;
  });
  return `<div class="file-viewer-code-wrap">${rows.join("")}</div>`;
}

function renderCsvPreviewHtml(content, ext) {
  const delimiter = ext === "tsv" ? "\t" : ",";
  const rows = parseDelimitedTableRows(content, delimiter, 260);
  if (!rows.length) return `<div class="file-viewer-state">表格内容为空</div>`;
  const headers = rows[0];
  const bodyRows = rows.slice(1);
  const colCount = Math.max(headers.length, ...bodyRows.map((r) => r.length));
  const paddedHeaders = Array.from({ length: colCount }, (_, i) => headers[i] || `列 ${i + 1}`);
  const thead = `<thead><tr>${paddedHeaders.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>`;
  const tbody = `<tbody>${bodyRows.map((r) => `<tr>${Array.from({ length: colCount }, (_, i) => `<td data-label="${escapeHtml(paddedHeaders[i])}">${escapeHtml(r[i] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody>`;
  return `
    <div class="file-viewer-csv-wrap">
      <div class="md-table-card">
        <div class="md-table-bar">
          <span class="md-table-meta">${colCount} 列 · ${bodyRows.length} 行</span>
          <div class="md-table-actions">
            <button type="button" class="md-table-btn" data-copy-table="1">${MD_COPY_ICON_SVG}<span>复制</span></button>
          </div>
        </div>
        <div class="md-table-scroll"><table class="md-table">${thead}${tbody}</table></div>
      </div>
    </div>
  `;
}

function renderFilePreviewBody() {
  const pv = state.filePreview;
  const bodyEl = $("filePreviewBody");
  const toggleBtn = $("filePreviewToggleBtn");
  const copyBtn = $("filePreviewCopyBtn");
  const dlBtn = $("filePreviewDownloadBtn");
  if (!pv || !bodyEl) return;

  const meta = pv.meta;
  if (!meta) return;

  const fileMeta = getFileTypeMeta(meta.name || pv.path);
  const isDir = meta.kind === "directory" || meta.isDirectory;
  const isHtml = /^html?$/i.test(fileMeta.ext) && meta.kind !== "binary";
  const isCsv = /^(?:csv|tsv)$/i.test(fileMeta.ext) && meta.kind !== "binary";
  const isMd = meta.kind === "markdown";

  if (dlBtn) dlBtn.hidden = isDir;
  if (copyBtn) {
    copyBtn.hidden = isDir || !meta.content;
    copyBtn.textContent = "复制";
  }
  if (toggleBtn) {
    if (isMd) {
      toggleBtn.hidden = false;
      toggleBtn.textContent = pv.mode === "raw" ? "排版" : "源码";
    } else if (isHtml) {
      toggleBtn.hidden = false;
      toggleBtn.textContent = pv.mode === "raw" ? "网页" : "源码";
    } else if (isCsv) {
      toggleBtn.hidden = false;
      toggleBtn.textContent = pv.mode === "raw" ? "表格" : "源码";
    } else {
      toggleBtn.hidden = true;
    }
  }

  if (isDir) {
    const entries = Array.isArray(meta.entries) ? meta.entries : [];
    if (!entries.length) {
      bodyEl.innerHTML = `<div class="file-viewer-state">该文件夹为空</div>`;
      return;
    }
    const truncNote = meta.truncated
      ? `<div class="file-viewer-banner"><span>目录内容较多，仅显示前 ${entries.length} 项（共 ${Number(meta.entryCount) || entries.length} 项）</span></div>`
      : "";
    bodyEl.innerHTML = `${truncNote}<div class="file-viewer-dir-list">${entries.map((entry) => {
      const subDir = entry?.kind === "directory";
      const subMeta = subDir ? { badge: "DIR", tone: "amber" } : getFileTypeMeta(entry?.name || "");
      const sizeStr = subDir ? "文件夹" : formatAttachBytes(entry?.size || 0);
      return `
        <button type="button" class="file-viewer-dir-item" data-file-preview-path="${escapeHtml(entry?.path || "")}" data-file-preview-name="${escapeHtml(entry?.name || "")}">
          <span class="file-badge is-sm tone-${escapeHtml(subMeta.tone)}">${escapeHtml(subMeta.badge)}</span>
          <span class="file-viewer-dir-name">${escapeHtml(entry?.name || "")}${subDir ? "/" : ""}</span>
          <span class="file-viewer-dir-meta">${escapeHtml(sizeStr)}</span>
        </button>
      `;
    }).join("")}</div>`;
    return;
  }

  if (meta.kind === "video") {
    bodyEl.innerHTML = `
      <div class="file-viewer-media-stage">
        <video class="file-viewer-video" controls playsinline webkit-playsinline preload="metadata" src="${escapeHtml(pv.rawUrl)}"></video>
      </div>
    `;
    return;
  }

  if (meta.kind === "audio") {
    bodyEl.innerHTML = `
      <div class="file-viewer-media-stage">
        <div class="file-viewer-audio-card">
          <span class="file-badge is-lg tone-teal">${escapeHtml(fileMeta.badge)}</span>
          <div class="file-viewer-binary-name">${escapeHtml(meta.name || pv.name)}</div>
          <div class="file-viewer-binary-meta">${escapeHtml(fileMeta.label)} · ${escapeHtml(formatAttachBytes(meta.size || 0))}</div>
          <audio controls preload="metadata" src="${escapeHtml(pv.rawUrl)}"></audio>
        </div>
      </div>
    `;
    return;
  }

  if (meta.kind === "pdf") {
    bodyEl.innerHTML = `
      <div class="file-viewer-iframe-wrap">
        <div class="file-viewer-banner">
          <span>若内置浏览器无法直接渲染 PDF，请点右上角「下载」用本机文档应用打开</span>
          <a class="file-viewer-banner-link" href="${escapeHtml(pv.rawUrl)}" target="_blank" rel="noopener noreferrer">新窗口打开</a>
        </div>
        <iframe class="file-viewer-iframe" src="${escapeHtml(pv.rawUrl)}" title="${escapeHtml(meta.name || "PDF 预览")}"></iframe>
      </div>
    `;
    return;
  }

  if (isHtml && pv.mode !== "raw") {
    const htmlSource = pv.htmlFullContent || meta.content || "";
    const truncBanner = meta.truncated && !pv.htmlFullContent
      ? `<div class="file-viewer-banner"><span>HTML 体积较大（${escapeHtml(formatAttachBytes(meta.size || 0))}），当前仅载入头部</span><button type="button" class="file-act-btn" data-load-full-html="1">加载完整网页</button></div>`
      : `<div class="file-viewer-banner"><span>沙箱安全预览（如需最佳体验可点右上角「下载」本地打开）</span></div>`;
    bodyEl.innerHTML = `
      <div class="file-viewer-iframe-wrap">
        ${truncBanner}
        <iframe class="file-viewer-iframe" sandbox="allow-scripts" title="${escapeHtml(meta.name || "网页预览")}"></iframe>
      </div>
    `;
    const iframe = bodyEl.querySelector("iframe.file-viewer-iframe");
    if (iframe) iframe.srcdoc = htmlSource;
    return;
  }

  if (isMd && pv.mode !== "raw") {
    const truncBanner = meta.truncated
      ? `<div class="file-viewer-banner"><span>文件较大，仅展示前 ${escapeHtml(formatAttachBytes(256 * 1024))}（完整内容请点右上角「下载」）</span></div>`
      : "";
    bodyEl.innerHTML = `${truncBanner}<div class="file-viewer-md msg-agent">${renderMarkdown(meta.content || "", { isStreaming: false })}</div>`;
    hydrateRichContent(bodyEl);
    return;
  }

  if (isCsv && pv.mode !== "raw") {
    const truncBanner = meta.truncated
      ? `<div class="file-viewer-banner"><span>表格较大，仅预览前 ${escapeHtml(formatAttachBytes(256 * 1024))}（完整文件请点右上角「下载」）</span></div>`
      : "";
    bodyEl.innerHTML = `${truncBanner}${renderCsvPreviewHtml(meta.content || "", fileMeta.ext)}`;
    return;
  }

  if (meta.kind === "binary") {
    bodyEl.innerHTML = `
      <div class="file-viewer-binary">
        <span class="file-badge is-lg tone-${escapeHtml(fileMeta.tone)}">${escapeHtml(fileMeta.badge)}</span>
        <div class="file-viewer-binary-name">${escapeHtml(meta.name || pv.name)}</div>
        <div class="file-viewer-binary-meta">${escapeHtml(fileMeta.label)} · ${escapeHtml(formatAttachBytes(meta.size || 0))}</div>
        ${meta.displayPath ? `<div class="file-viewer-binary-path">${escapeHtml(meta.displayPath)}</div>` : ""}
        <div class="file-viewer-binary-hint">此类文件（如 PPT / Word / Excel / 压缩包 / 安装包）需保存到手机后使用 WPS、系统文档查看器或对应应用打开。</div>
        <button type="button" class="primary-full-btn" data-dl-url="${escapeHtml(pv.downloadUrl)}" data-dl-name="${escapeHtml(meta.name || pv.name)}">下载到手机（${escapeHtml(formatAttachBytes(meta.size || 0))}）</button>
      </div>
    `;
    return;
  }

  const truncBanner = meta.truncated
    ? `<div class="file-viewer-banner"><span>文件较大，仅展示前 ${escapeHtml(formatAttachBytes(256 * 1024))}（完整文件请点右上角「下载」）</span></div>`
    : "";
  bodyEl.innerHTML = `${truncBanner}${renderFileCodeLinesHtml(meta.content || "", { startLine: meta.startLine, endLine: meta.endLine })}`;
  const targetLine = Number(meta.startLine || pv.lineAnchor || 0);
  if (targetLine > 0) {
    const row = bodyEl.querySelector(`[data-line-no="${targetLine}"]`);
    row?.scrollIntoView?.({ block: "center" });
  }
}

async function openFilePreviewModal(rawPath, { name = "", lineAnchor = null, threadId = "" } = {}) {
  const cleanThreadId = String(threadId || state.activeThreadId || state.activeThread?.id || "").trim();
  const { cleanTarget, lineAnchor: parsedAnchor } = splitLocalFileAnchor(rawPath);
  const localPath = normalizeLocalMediaPath(cleanTarget);
  const finalLine = Number(lineAnchor || parsedAnchor || 0) || null;
  if (!cleanThreadId || !localPath) return;

  const metaGuess = getFileTypeMeta(localPath);
  const qThread = encodeURIComponent(cleanThreadId);
  const qPath = encodeURIComponent(localPath);
  const rawUrl = `${connectionBase}/api/thread/file?threadId=${qThread}&path=${qPath}&mode=raw`;
  const downloadUrl = `${rawUrl}&download=1`;
  const displayName = String(name || "").trim() || shortenLocalPathLabel(localPath) || "附件";

  if (metaGuess.kind === "image") {
    const isRaster = /\.(?:png|jpe?g|webp|gif)$/i.test(localPath);
    const prevUrl = isRaster ? `${connectionBase}/api/thread/image?threadId=${qThread}&path=${qPath}&pv=2&w=1280` : rawUrl;
    openLightbox(prevUrl, downloadUrl, displayName);
    return;
  }

  const modal = $("filePreviewModal");
  const titleEl = $("filePreviewTitle");
  const subEl = $("filePreviewSub");
  const bodyEl = $("filePreviewBody");
  const toggleBtn = $("filePreviewToggleBtn");
  const copyBtn = $("filePreviewCopyBtn");
  const dlBtn = $("filePreviewDownloadBtn");
  if (!modal || !bodyEl) return;

  if (titleEl) titleEl.textContent = displayName;
  if (subEl) subEl.textContent = metaGuess.label;
  if (toggleBtn) toggleBtn.hidden = true;
  if (copyBtn) copyBtn.hidden = true;
  if (dlBtn) dlBtn.hidden = false;
  releaseMediaElements(bodyEl);
  bodyEl.innerHTML = `<div class="file-viewer-state">正在加载附件信息…</div>`;

  const reqToken = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const wasHidden = modal.hidden;
  state.filePreview = {
    reqToken,
    threadId: cleanThreadId,
    path: localPath,
    name: displayName,
    lineAnchor: finalLine,
    rawUrl,
    downloadUrl,
    meta: null,
    mode: "preview",
    htmlFullContent: "",
  };
  modal.hidden = false;
  if (wasHidden && (history.state?.view === "chat" || (focusDesk?.enabled() && history.state?.view === "home")) && history.state?.modal !== "filePreview") {
    sheetNavigation.visit({ ...history.state, modal: "filePreview" }, window.location.href);
  }

  const refWithLine = finalLine ? `${localPath}#L${finalLine}` : localPath;
  const metaCacheKey = `${cleanThreadId}|${refWithLine}`;
  const cachedMetaEntry = state.fileMetaCache.get(metaCacheKey);
  const applyPreviewMeta = (res) => {
    const meta = {
      ...res,
      startLine: Number(res?.startLine) || finalLine || null,
      endLine: Number(res?.endLine) || finalLine || null,
    };
    state.filePreview.meta = meta;
    state.filePreview.name = meta.name || displayName;
    if (titleEl) titleEl.textContent = state.filePreview.name;
    if (subEl) {
      if (meta.kind === "directory" || meta.isDirectory) {
        subEl.textContent = `文件夹 · 共 ${Number(meta.entryCount) || 0} 项`;
      } else {
        const parts = [
          getFileTypeMeta(meta.name || localPath).label,
          formatAttachBytes(meta.size || 0),
          meta.lineCount ? `${meta.lineCount} 行` : "",
        ].filter(Boolean);
        subEl.textContent = parts.join(" · ");
      }
    }
    renderFilePreviewBody();
  };
  if (cachedMetaEntry && (Date.now() - cachedMetaEntry.at) < 30_000) {
    applyPreviewMeta(cachedMetaEntry.res);
  }

  try {
    const res = await apiGet(`/api/thread/file?threadId=${qThread}&path=${encodeURIComponent(refWithLine)}`);
    if (!state.filePreview || state.filePreview.reqToken !== reqToken) return;
    if (state.fileMetaCache.size >= 16) state.fileMetaCache.delete(state.fileMetaCache.keys().next().value);
    state.fileMetaCache.set(metaCacheKey, { res, at: Date.now() });
    const unchanged = cachedMetaEntry
      && cachedMetaEntry.res?.mtimeMs === res?.mtimeMs
      && cachedMetaEntry.res?.size === res?.size
      && cachedMetaEntry.res?.entryCount === res?.entryCount;
    if (!unchanged) {
      applyPreviewMeta(res);
    }
  } catch (err) {
    if (!state.filePreview || state.filePreview.reqToken !== reqToken) return;
    if (cachedMetaEntry) return;
    if (dlBtn) dlBtn.hidden = true;
    bodyEl.innerHTML = `
      <div class="file-viewer-state">
        <div>无法读取该附件</div>
        <div style="font-size:12.5px;opacity:0.8;max-width:300px">${escapeHtml(err?.message || "文件不存在或不在当前会话可访问范围内")}</div>
      </div>
    `;
  }
}

function exitAnyFullscreen() {
  try {
    if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
      document.exitFullscreen().catch(() => {});
    } else if (document.webkitFullscreenElement && typeof document.webkitExitFullscreen === "function") {
      document.webkitExitFullscreen();
    }
  } catch {}
}

function pauseMediaElements(root = document) {
  if (!root?.querySelectorAll) return;
  for (const media of root.querySelectorAll("video, audio")) {
    try {
      if (!media.paused) media.pause();
    } catch {}
  }
}

function releaseMediaElements(root) {
  if (!root?.querySelectorAll) return;
  for (const media of root.querySelectorAll("video, audio")) {
    try {
      if (document.fullscreenElement === media || document.fullscreenElement?.contains?.(media)) {
        document.exitFullscreen?.().catch?.(() => {});
      }
      if (typeof media.webkitExitFullscreen === "function") {
        media.webkitExitFullscreen();
      }
    } catch {}
    try { media.pause(); } catch {}
    try {
      media.removeAttribute("src");
      for (const srcEl of media.querySelectorAll("source")) srcEl.remove();
      media.load();
    } catch {}
  }
}

function closeFilePreviewModal({ syncHistory = true } = {}) {
  const modal = $("filePreviewModal");
  const bodyEl = $("filePreviewBody");
  const hadModalHistory = syncHistory && history.state?.modal === "filePreview";
  releaseMediaElements(bodyEl);
  if (modal) modal.hidden = true;
  if (bodyEl) bodyEl.innerHTML = "";
  state.filePreview = null;
  if (hadModalHistory) {
    history.back();
  }
}

/* 判断一行文本是否属于已被下方卡片替代的纯图片或纯附件链接行 */
function isMobileUnpreviewableLine(line, promotedPaths = null) {
  const t = String(line || "").trim();
  if (!t) return false;
  const withoutBullet = t.replace(/^(?:[-*+•]|\d+[.)])\s+/, "").trim();
  const unwrapped = withoutBullet
    .replace(/^(?:\*\*|__)(.+)(?:\*\*|__)$/, "$1")
    .trim()
    .replace(/[\s（(]+\d+(?:\.\d+)?\s*(?:B|KB|MB|GB)[\s）)]*$/i, "")
    .trim();

  // 1. 整行是纯 Markdown 图片标签（下方媒体卡片已直接预览，无需再留一行文字占位）
  const imgMatch = unwrapped.match(/^!\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|((?:\([^()\n]*\)|(?!\]\()[^()\n])+?))(?:\s+"[^"\n]*")?\s*\)$/);
  if (imgMatch && isPlausibleMdLinkTarget(imgMatch[1] || imgMatch[2] || "", { fromAngle: Boolean(imgMatch[1]) })) {
    return true;
  }

  if (!promotedPaths || promotedPaths.size === 0) return false;

  const isPromotedTarget = (rawTarget) => {
    const { cleanTarget, lineAnchor } = splitLocalFileAnchor(rawTarget);
    if (!cleanTarget || lineAnchor) return false;
    const localPath = normalizeLocalMediaPath(cleanTarget);
    if (!localPath) return false;
    return promotedPaths.has(localPath.replace(/\\/g, "/").toLowerCase());
  };

  // 2. 整行是纯 Markdown 本地文件链接，且下方已有对应附件卡片（避免正文与底部附件卡双重重复）
  const linkMatch = unwrapped.match(/^\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|((?:\([^()\n]*\)|(?!\]\()[^()\n])+?))(?:\s+"[^"\n]*")?\s*\)$/);
  if (linkMatch) {
    const target = markdownFileTarget(linkMatch[1] || linkMatch[2]);
    if (isPlausibleMdLinkTarget(target, { fromAngle: Boolean(linkMatch[1]) }) && isPromotedTarget(target)) {
      return true;
    }
  }

  // 3. 整行是纯 file:///... 或纯本地绝对路径（可带反引号），且下方已有对应附件卡片
  const bareTarget = unwrapped.replace(/^`([^`\n]+)`$/, "$1").trim();
  if (/^(?:file:\/\/\/|(?:\\\\\?\\)?[A-Za-z]:[\\/]|\/(?:Users|home|tmp|var)\/)/i.test(bareTarget)) {
    if (isPromotedTarget(bareTarget)) return true;
  }

  return false;
}

/* Claude 手机端风格 GFM Markdown 渲染器（表格/卡片双视图、分割线、嵌套列表、任务清单、引用、Alerts、代码块折叠、安全过滤本地路径） */
const MD_FILE_CHIP_SVG = `<svg class="md-file-chip-icon" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2H4.5A1.5 1.5 0 0 0 3 3.5v9A1.5 1.5 0 0 0 4.5 14h7a1.5 1.5 0 0 0 1.5-1.5V5.5L9.5 2Z"/><path d="M9.5 2v3.5H13"/></svg>`;
const MD_FOLDER_CHIP_SVG = `<svg class="md-file-chip-icon" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4.2A1.2 1.2 0 0 1 3.2 3h2.9l1.4 1.5h5.3A1.2 1.2 0 0 1 14 5.7v6.1a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.8Z"/></svg>`;
const MD_COPY_ICON_SVG = `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6"/><path d="M10.5 5.5V3.9A1.4 1.4 0 0 0 9.1 2.5H3.9A1.4 1.4 0 0 0 2.5 3.9v5.2a1.4 1.4 0 0 0 1.4 1.4h1.6"/></svg>`;
const MD_CHECK_ICON_SVG = `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3.5 8.5 6.6 11.5 12.5 4.5"/></svg>`;
const MD_CARD_ICON_SVG = `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.2" y="2.5" width="11.6" height="4.4" rx="1.3"/><rect x="2.2" y="9.1" width="11.6" height="4.4" rx="1.3"/></svg>`;
const MD_TABLE_ICON_SVG = `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.5"/><line x1="2.2" y1="6.3" x2="13.8" y2="6.3"/><line x1="6.4" y1="6.3" x2="6.4" y2="13.2"/></svg>`;

const MD_LIST_START_RE = /^(\s*)(?:([-*+•])|(\d+)[.)])\s+(.*)$/;
const MD_HR_RE = /^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;
const MD_HEADING_RE = /^\s*(#{1,6})\s+(.+?)(?:\s+#+\s*)?$/;
const MD_FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})([^\n]*)$/;

const MD_ALERT_META = {
  note: { label: "说明", cls: "is-note" },
  tip: { label: "建议", cls: "is-tip" },
  important: { label: "重要", cls: "is-important" },
  warning: { label: "注意", cls: "is-warning" },
  caution: { label: "警告", cls: "is-caution" },
};

const WBR_SENTINEL = "\u0001WBR\u0001";

function insertCodeSoftBreakSentinels(rawText) {
  let out = String(rawText ?? "");
  if (!out || out.length < 4) return out;
  // 1. 协议分隔符 :// 后允许断行（不拆开 : 与 //）
  out = out.replace(/:\/\//g, `://${WBR_SENTINEL}`);
  // 2. 路径/URL/参数分隔符后允许断行（排除 // 与 \\）
  out = out.replace(/(^|[^:])\/(?!\/)/g, `$1/${WBR_SENTINEL}`);
  out = out.replace(/(^|[^\\])\\(?!\\)/g, `$1\\${WBR_SENTINEL}`);
  out = out.replace(/([=?&;+|])(?=\S)/g, `$1${WBR_SENTINEL}`);
  out = out.replace(/([^\s:]):(?=[^\s/:])/g, `$1:${WBR_SENTINEL}`);
  // 3. 扩展名与域名点号前允许断行（如 mobile.js、litter.catbox.moe；跳过省略号 ... 与小数点 26.24）
  out = out.replace(/([A-Za-z0-9_\-\u4e00-\u9fff])\.(?=[A-Za-z])/g, `$1${WBR_SENTINEL}.`);
  // 4. 仅在较长 ASCII/数字标识符的 _ 与 - 后插入断行点（不拆短中文字段如 内部底稿_无水印）
  out = out.replace(/[A-Za-z0-9][A-Za-z0-9_.\-]{9,}/g, (seg) => (
    seg.replace(/([A-Za-z0-9])([_-])(?=[A-Za-z0-9])/g, `$1$2${WBR_SENTINEL}`)
  ));
  // 5. 较长驼峰标识符（>= 12 字符）在大小写边界插入软断点
  out = out.replace(/[A-Za-z][A-Za-z0-9]{11,}/g, (ident) => (
    ident
      .replace(/([a-z0-9])([A-Z])/g, `$1${WBR_SENTINEL}$2`)
      .replace(/([A-Z]+)([A-Z][a-z])/g, `$1${WBR_SENTINEL}$2`)
  ));
  out = out.replace(/(?:\u0001WBR\u0001){2,}/g, WBR_SENTINEL);
  out = out.replace(/^\u0001WBR\u0001|\u0001WBR\u0001$/g, "");
  return out;
}

function hasLongUnbrokenToken(rawText, minLen = 14) {
  const s = String(rawText ?? "");
  if (s.length < minLen) return false;
  const marked = insertCodeSoftBreakSentinels(s);
  return marked
    .split(WBR_SENTINEL)
    .some((seg) => seg.split(/\s+/).some((part) => /^[A-Za-z0-9]+$/.test(part) && part.length >= minLen));
}

function formatBreakableCodeHtml(rawText) {
  const marked = insertCodeSoftBreakSentinels(rawText);
  return escapeHtml(marked).replace(/\u0001WBR\u0001/g, "<wbr>");
}

function insertProseSoftBreaks(htmlChunk) {
  const src = String(htmlChunk ?? "");
  if (!src) return src;
  return src
    .split(/(<[^>]+>|\u0000MDT\d+\u0000)/g)
    .map((part) => {
      if (!part || part.startsWith("<") || part.startsWith("\u0000MDT")) return part;
      let next = part.replace(/([A-Za-z0-9\u4e00-\u9fff])\/(?=[A-Za-z0-9.\u4e00-\u9fff])/g, "$1/<wbr>");
      next = next.replace(/[A-Za-z0-9][A-Za-z0-9_.\-]{13,}/g, (tok) => (
        tok
          .replace(/([A-Za-z0-9])([_-])(?=[A-Za-z0-9])/g, "$1$2<wbr>")
          .replace(/([A-Za-z0-9_-])\.(?=[A-Za-z])/g, "$1<wbr>.")
      ));
      return next;
    })
    .join("");
}

function renderMdFileChip(label, rawTarget = "", { isDir = false, promotedPaths = null } = {}) {
  const text = String(label || "").trim();
  if (!text) return "";
  const { cleanTarget, lineAnchor } = splitLocalFileAnchor(rawTarget);
  const localPath = cleanTarget && !/^(?:https?:|mailto:|tel:|data:|javascript:|#)/i.test(cleanTarget)
    ? normalizeLocalMediaPath(cleanTarget)
    : "";
  const dirMode = Boolean(isDir || (localPath && (/[\\/]$/.test(cleanTarget) || !isLikelyLocalFileRef(cleanTarget))));
  const isCardRef = Boolean(
    !dirMode
    && !lineAnchor
    && localPath
    && promotedPaths
    && promotedPaths.has(localPath.replace(/\\/g, "/").toLowerCase()),
  );
  const iconSvg = dirMode ? MD_FOLDER_CHIP_SVG : MD_FILE_CHIP_SVG;
  const extraCls = `${dirMode ? " is-dir" : ""}${isCardRef ? " is-card-ref" : ""}`;
  const labelHtml = formatBreakableCodeHtml(text);
  if (localPath && !BLOCKED_LOCAL_FILE_RE.test(localPath)) {
    const fileName = shortenLocalPathLabel(localPath) || text;
    const hint = dirMode ? `浏览文件夹 ${fileName}` : `预览或下载 ${fileName}`;
    return `<span role="button" tabindex="0" class="md-file-chip is-clickable${extraCls}" data-file-preview-path="${escapeHtml(localPath)}" data-file-preview-name="${escapeHtml(fileName)}"${lineAnchor ? ` data-file-preview-line="${lineAnchor}"` : ""} title="${escapeHtml(hint)}">${iconSvg}<span>${labelHtml}</span></span>`;
  }
  return `<span class="md-file-chip${extraCls}">${iconSvg}<span>${labelHtml}</span></span>`;
}

function applyInlineEmphasis(escaped) {
  let out = String(escaped || "");
  out = out.replace(/~~([^~\n]+?)~~/g, "<del>$1</del>");
  out = out.replace(/\*\*\*([^*\n]+?)\*\*\*/g, "<strong><em>$1</em></strong>");
  out = out.replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^\w])__([^_\n]+?)__(?=[^\w]|$)/g, "$1<strong>$2</strong>");
  out = out.replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, (full, inner) => {
    if (!inner || /^\s|\s$/.test(inner)) return full;
    return `<em>${inner}</em>`;
  });
  out = out.replace(/(^|[^\w])_([^_\n]+?)_(?=[^\w]|$)/g, (full, pre, inner) => {
    if (!inner || /^\s|\s$/.test(inner)) return full;
    return `${pre}<em>${inner}</em>`;
  });
  return out;
}

function renderInlineMarkdown(text, opts = {}) {
  const promotedPaths = opts && opts.promotedPaths instanceof Set ? opts.promotedPaths : null;
  let raw = String(text ?? "");
  if (!raw) return "";
  const tokens = [];
  const stash = (html) => {
    const idx = tokens.length;
    tokens.push(html);
    return `\u0000MDT${idx}\u0000`;
  };

  // 1. 先保护行内代码 `...`，防止内部链接/星号/下划线被误解析，并注入语义软断点
  raw = raw.replace(/`([^`\n]+)`/g, (_, code) => {
    const trimmed = code.trim();
    const isLongWinPath = /^(?:\\\\\?\\)?[A-Za-z]:[\\/][^\r\n]+/.test(trimmed) && !/\s--?[A-Za-z]/.test(trimmed) && trimmed.length > 28;
    const isLongUnixPath = /^\/(?:Users|home|opt|var|etc)\/[^\r\n]+/.test(trimmed) && !/\s--?[A-Za-z]/.test(trimmed) && trimmed.length > 28;
    const display = (isLongWinPath || isLongUnixPath) ? shortenLocalPathLabel(trimmed) : code;
    const breakCls = hasLongUnbrokenToken(display, 14) ? ' class="is-breakable"' : "";
    return stash(`<code${breakCls}>${formatBreakableCodeHtml(display)}</code>`);
  });

  // Preserve TeX before underscores, links and emphasis get parsed. Do not
  // match escaped dollar signs or join separate prices into one expression.
  if (raw.includes("\\(") || raw.includes("$") || raw.includes("\\[")) {
    raw = raw.replace(/(?<!\\)\\\((.+?)\\\)|(?<!\\)\\\[(.+?)\\\]|(?<![\\$])\$\$(.+?)\$\$(?!\$)|(?<![\\$])\$(?![\s$])((?:\\\$|[^$\n])+?)(?<![\s\\])\$(?![\d$])/g,
      (all, paren, bracket, display, dollar) => {
        const expr = paren ?? bracket ?? display ?? dollar;
        if (!expr || expr.includes("\u0000") || (dollar && /^\d[\d.,]*$/.test(dollar))) return all;
        return stash(mathMarkup(expr));
      });
  }

  // 2 & 3. Markdown 图片与链接：图片移除（下方卡片直接预览）；http(s) 保留外链；本地文件/文件夹转为可点击胶囊（支持含空格与括号路径）
  raw = raw.replace(MD_LINK_RE, (full, bang, label, angleTarget, plainTarget) => {
    const target = markdownFileTarget(angleTarget || plainTarget);
    if (!isPlausibleMdLinkTarget(target, { fromAngle: Boolean(angleTarget) })) {
      return full;
    }
    if (bang === "!") {
      return "";
    }
    const rawLabel = String(label || "").trim();
    if (/^https?:\/\//i.test(target)) {
      const urlLikeLabel = !rawLabel || /^https?:\/\//i.test(rawLabel);
      const labelHtml = urlLikeLabel
        ? formatBreakableCodeHtml(rawLabel || target)
        : applyInlineEmphasis(escapeHtml(rawLabel))
          .replace(/\u0000MDT(\d+)\u0000/g, (__, idx) => tokens[Number(idx)] || "");
      const linkCls = urlLikeLabel && hasLongUnbrokenToken(rawLabel || target, 16) ? "md-link is-breakable" : "md-link";
      return stash(`<a class="${linkCls}" href="${escapeHtml(target)}" target="_blank" rel="noopener noreferrer">${labelHtml}</a>`);
    }
    if (/^(?:javascript|vbscript):/i.test(target)) {
      return rawLabel ? escapeHtml(rawLabel) : "";
    }
    const unwrappedLabel = rawLabel.replace(/\u0000MDT(\d+)\u0000/g, (__, idx) => (
      String(tokens[Number(idx)] || "").replace(/<[^>]+>/g, "")
    )).trim();
    const isDirActionLabel = /^(?:打开|查看|定位|进入|浏览).*(?:目录|文件夹|路径|本地|资源管理器)$/.test(unwrappedLabel);
    const isDirTarget = !isLikelyLocalFileRef(target) && (/^file:\/\//i.test(target) || /^[A-Za-z]:[\\/]|^\/(?:Users|home|var|tmp|opt|etc)\/|^\.{1,2}[\\/]|[\\/]$/.test(target));
    const display = isDirActionLabel
      ? (shortenLocalPathLabel(target) || unwrappedLabel)
      : (/^[A-Za-z]:[\\/]|^\/(?:Users|home|var|tmp)\//i.test(unwrappedLabel)
        ? shortenLocalPathLabel(unwrappedLabel)
        : (unwrappedLabel || shortenLocalPathLabel(target)));
    return display ? stash(renderMdFileChip(display, target, { isDir: isDirActionLabel || isDirTarget, promotedPaths })) : "";
  });

  // 4. 处理裸露的 file:///... 本地链接（图片/视频/音频下方已有卡片，其余文件/目录转为可点击胶囊，支持含空格文件名）
  const replaceBareFileUri = (m) => {
    if (MEDIA_EXT_RE.test(m.split(/[?#]/)[0])) return "";
    return stash(renderMdFileChip(shortenLocalPathLabel(m), m, { promotedPaths }));
  };
  raw = raw.replace(BARE_FILE_URI_WITH_EXT_RE, replaceBareFileUri);
  raw = raw.replace(BARE_FILE_URI_RE, replaceBareFileUri);

  // 5. 自动识别裸露的 https:// / http:// 链接（智能剥离尾部标点）
  raw = raw.replace(/https?:\/\/[^\s<>"{}|\\^`[\]（）【】《》，。；！？、]+/gi, (rawMatch) => {
    let url = rawMatch;
    let suffix = "";
    while (url.length > 8) {
      const last = url[url.length - 1];
      if (/[.,;:!?]/.test(last)) {
        suffix = last + suffix;
        url = url.slice(0, -1);
        continue;
      }
      if (last === ")" && (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length) {
        suffix = ")" + suffix;
        url = url.slice(0, -1);
        continue;
      }
      break;
    }
    if (url.length <= 8) return rawMatch;
    const linkCls = hasLongUnbrokenToken(url, 16) ? "md-link is-breakable" : "md-link";
    return stash(`<a class="${linkCls}" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${formatBreakableCodeHtml(url)}</a>`) + suffix;
  });

  // 6. 缩短正文里残留的冗长 Windows 绝对路径（点击可直接预览/下载）
  raw = raw.replace(/(?<![A-Za-z])(?:[A-Za-z]:(?:\\|\/)[^\s,，。；;：:()（）<>「」"']+)/g, (m) => (
    m.length > 28 ? stash(renderMdFileChip(shortenLocalPathLabel(m), m, { promotedPaths })) : m
  ));

  let out = insertProseSoftBreaks(applyInlineEmphasis(escapeHtml(raw)));
  out = out.replace(/\u0000MDT(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] || "");
  return out.trim();
}

function splitMdTableCells(line) {
  let s = String(line || "").trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells = [];
  let cur = "";
  let inCode = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === "\\" && !inCode && i + 1 < s.length && s[i + 1] === "|") {
      cur += "|";
      i += 1;
      continue;
    }
    if (ch === "`") {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (ch === "|" && !inCode) {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function isFullMdPipeRow(line) {
  return /^\s*\|.+\|\s*$/.test(String(line || ""));
}

function parseMdTableAlignments(line) {
  const trimmed = String(line || "").trim();
  if (!trimmed.includes("|")) return null;
  const cells = splitMdTableCells(trimmed);
  const minCells = isFullMdPipeRow(trimmed) ? 1 : 2;
  if (cells.length < minCells) return null;
  const alignments = [];
  for (const cell of cells) {
    if (!/^:?-{2,}:?$/.test(cell)) return null;
    if (cell.startsWith(":") && cell.endsWith(":")) alignments.push("center");
    else if (cell.endsWith(":")) alignments.push("right");
    else if (cell.startsWith(":")) alignments.push("left");
    else alignments.push("");
  }
  return alignments;
}

function stripMdForWidth(raw) {
  return String(raw || "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .trim();
}

function visualTextUnits(text) {
  let units = 0;
  for (const ch of String(text || "")) {
    units += ch.charCodeAt(0) > 255 ? 2 : 1;
  }
  return units;
}

function classifyTableColumnClasses(headerCells, bodyRows, colCount) {
  const classes = [];
  for (let c = 0; c < colCount; c += 1) {
    let maxUnits = visualTextUnits(stripMdForWidth(headerCells?.[c] || ""));
    for (const row of bodyRows) {
      const u = visualTextUnits(stripMdForWidth(row?.[c] || ""));
      if (u > maxUnits) maxUnits = u;
    }
    if (colCount <= 2) {
      classes.push(c === 0 && maxUnits <= 20 ? "col-compact" : "col-auto");
    } else if (maxUnits <= 16) {
      classes.push("col-compact");
    } else if (maxUnits <= 34) {
      classes.push("col-medium");
    } else {
      classes.push("col-wide");
    }
  }
  return classes;
}

function renderMdTableHtml({ headerCells = null, bodyRows = [], alignments = [], promotedPaths = null }) {
  const colCount = Math.max(
    headerCells ? headerCells.length : 0,
    alignments.length,
    ...bodyRows.map((r) => r.length),
  );
  if (colCount <= 0) return "";
  const colClasses = classifyTableColumnClasses(headerCells, bodyRows, colCount);
  const plainHeaders = Array.from({ length: colCount }, (_, idx) => (
    stripMdForWidth(headerCells?.[idx] || `列 ${idx + 1}`) || `列 ${idx + 1}`
  ));
  const maxRowUnits = bodyRows.reduce((best, row) => {
    const sum = Array.from({ length: colCount }, (_, c) => visualTextUnits(stripMdForWidth(row?.[c] || ""))).reduce((a, b) => a + b, 0);
    return Math.max(best, sum);
  }, 0);
  const isWideTable = colCount >= 3;
  const hasCardSwitch = Boolean(headerCells && colCount >= 3 && bodyRows.length > 0);
  // 窄屏手机上，>=4 列长文对比表或超宽 3 列表默认用竖排对照卡首屏展示，零左右拖拉，一键可切回传统表格
  const defaultCardView = Boolean(
    hasCardSwitch && ((colCount >= 4 && maxRowUnits > 72) || (colCount >= 3 && maxRowUnits > 108)),
  );

  const thead = headerCells
    ? `<thead><tr>${Array.from({ length: colCount }, (_, c) => {
      const align = alignments[c] || "";
      const styleAttr = align ? ` style="text-align:${align}"` : "";
      const cls = colClasses[c] || "";
      return `<th class="${cls}"${styleAttr}>${renderInlineMarkdown(headerCells[c] || "", { promotedPaths })}</th>`;
    }).join("")}</tr></thead>`
    : "";

  const tbody = bodyRows.length
    ? `<tbody>${bodyRows.map((cells) => (
      `<tr>${Array.from({ length: colCount }, (_, c) => {
        const align = alignments[c] || "";
        const styleAttr = align ? ` style="text-align:${align}"` : "";
        const cls = colClasses[c] || "";
        const labelAttr = ` data-label="${escapeHtml(plainHeaders[c])}"`;
        return `<td class="${cls}"${labelAttr}${styleAttr}>${renderInlineMarkdown(cells[c] || "", { promotedPaths })}</td>`;
      }).join("")}</tr>`
    )).join("")}</tbody>`
    : "";

  const metaText = defaultCardView
    ? `${colCount} 项对照 · ${bodyRows.length} 条`
    : [
      `${colCount} 列`,
      bodyRows.length ? `${bodyRows.length} 行` : "",
      isWideTable ? "可左右滑动" : "",
    ].filter(Boolean).join(" · ");

  const toggleBtnHtml = hasCardSwitch
    ? `<button type="button" class="md-table-btn${defaultCardView ? " is-active" : ""}" data-toggle-table-view="1" aria-pressed="${defaultCardView ? "true" : "false"}" title="切换表格与卡片视图">${defaultCardView ? MD_TABLE_ICON_SVG : MD_CARD_ICON_SVG}<span>${defaultCardView ? "表格" : "卡片"}</span></button>`
    : "";

  const toolbarHtml = `
    <div class="md-table-bar">
      <span class="md-table-meta" data-cols="${colCount}" data-rows="${bodyRows.length}" data-wide="${isWideTable ? "1" : "0"}">${escapeHtml(metaText)}</span>
      <div class="md-table-actions">
        ${toggleBtnHtml}
        <button type="button" class="md-table-btn" data-copy-table="1" title="复制表格">${MD_COPY_ICON_SVG}<span>复制</span></button>
      </div>
    </div>`;

  const tableCls = `md-table${headerCells ? "" : " is-headless"}${isWideTable ? " is-wide" : " is-compact"}`;
  const cardCls = `md-table-card${isWideTable ? " is-wide" : ""}${defaultCardView ? " is-card-view" : ""}`;
  return `<div class="${cardCls}">${toolbarHtml}<div class="md-table-scroll"><table class="${tableCls}">${thead}${tbody}</table></div></div>`;
}

function renderMdListItemsHtml(items, promotedPaths = null) {
  if (!items.length) return "";
  const html = [];
  const stack = [];

  const openListTag = (ordered, start, isTaskList) => {
    if (ordered) return `<ol${start > 1 ? ` start="${start}"` : ""}>`;
    return isTaskList ? `<ul class="md-task-list">` : "<ul>";
  };

  for (const item of items) {
    const tag = item.ordered ? "ol" : "ul";
    const isTask = item.taskChecked !== null;
    while (stack.length > 0 && item.indent < stack[stack.length - 1].baseIndent - 1) {
      const popped = stack.pop();
      if (popped.liOpen) html.push("</li>");
      html.push(`</${popped.tag}>`);
    }

    if (stack.length === 0 || item.indent > stack[stack.length - 1].baseIndent + 1) {
      stack.push({ baseIndent: item.indent, tag, isTask, liOpen: false });
      html.push(openListTag(item.ordered, item.start, isTask));
    } else {
      const top = stack[stack.length - 1];
      if (top.liOpen) {
        html.push("</li>");
        top.liOpen = false;
      }
      if (top.tag !== tag || top.isTask !== isTask) {
        stack.pop();
        html.push(`</${top.tag}>`);
        stack.push({ baseIndent: item.indent, tag, isTask, liOpen: false });
        html.push(openListTag(item.ordered, item.start, isTask));
      }
    }

    const bodyHtml = item.lines.map((ln) => renderInlineMarkdown(ln, { promotedPaths })).filter(Boolean).join("<br />");
    if (isTask) {
      const checkedCls = item.taskChecked ? " is-checked" : "";
      html.push(
        `<li class="md-task-item${checkedCls}"><span class="md-checkbox${checkedCls}" aria-hidden="true">${item.taskChecked ? MD_CHECK_ICON_SVG : ""}</span><span class="md-task-body">${bodyHtml}</span>`,
      );
    } else {
      html.push(`<li>${bodyHtml}`);
    }
    stack[stack.length - 1].liOpen = true;
  }

  while (stack.length > 0) {
    const popped = stack.pop();
    if (popped.liOpen) html.push("</li>");
    html.push(`</${popped.tag}>`);
  }
  return html.join("");
}

function isMdBlockBoundary(lines, index, promotedPaths = null) {
  const line = lines[index] ?? "";
  const trimmed = line.trim();
  if (!trimmed || isMobileUnpreviewableLine(trimmed, promotedPaths)) return true;
  if (MD_FENCE_OPEN_RE.test(line)) return true;
  if (MD_HR_RE.test(line)) return true;
  if (MD_HEADING_RE.test(line)) return true;
  if (/^\s*>/.test(line)) return true;
  if (MD_LIST_START_RE.test(line)) return true;
  if (/^\s*(?:\$\$|\\\[)/.test(line)) return true;
  if (/^\s*<details(?:\s+open)?>\s*$/i.test(line)) return true;
  if (line.includes("|") && parseMdTableAlignments(lines[index + 1])) return true;
  if (
    isFullMdPipeRow(line)
    && splitMdTableCells(line).length >= 2
    && isFullMdPipeRow(lines[index + 1] || "")
    && splitMdTableCells(lines[index + 1] || "").length >= 2
  ) {
    return true;
  }
  return false;
}

function mathMarkup(tex, block = false) {
  const kind = block ? "block" : "inline";
  const tag = block ? "div" : "span";
  return `<${tag} class="md-math-${kind}" data-math="${kind}">${escapeHtml(tex.trim())}</${tag}>`;
}

function mathBlockAt(lines, index, streaming) {
  const line = lines[index].trim();
  const close = line.startsWith("\\[") ? "\\]" : line.startsWith("$$") ? "$$" : "";
  if (!close) return null;
  const body = [];
  for (let i = index; i < lines.length; i++) {
    const row = i === index ? line.slice(2) : lines[i].trimEnd();
    if (i !== index && (MD_FENCE_OPEN_RE.test(row) || MD_HEADING_RE.test(row) || row.trimStart().startsWith("\\["))) return null;
    const end = row.indexOf(close);
    if (end >= 0) {
      if (row.slice(end + 2).trim()) return null;
      body.push(row.slice(0, end));
      const tex = body.join("\n").trim();
      return tex ? { html: mathMarkup(tex, true), next: i + 1 } : null;
    }
    body.push(row);
  }
  return streaming ? { html: '<div data-math-pending>正在接收公式…</div>', next: lines.length } : null;
}

function mermaidMarkup(code) {
  return `<div class="code-block mobile-diagram" data-mermaid-block="1" data-mermaid-view="diagram">
    <div class="code-head">
      <span class="code-lang">图表</span>
      <div class="code-actions">
        <button type="button" class="code-action-btn" data-mermaid-zoom hidden>放大</button>
        <button type="button" class="code-action-btn" data-mermaid-toggle hidden>源码</button>
        <button type="button" class="copy-code-btn" data-copy-code="1">${MD_COPY_ICON_SVG}<span>复制</span></button>
      </div>
    </div>
    <div data-mermaid-stage>正在绘制图表…</div>
    <div data-mermaid-error hidden></div>
    <pre class="md-mermaid-source" hidden><code>${escapeHtml(code)}</code></pre>
  </div>`;
}

function renderMdCodeBlockHtml(langRaw, codeRaw, { isStreaming = false } = {}) {
  const cleanCode = String(codeRaw || "").replace(/\n$/, "");
  const lineCount = cleanCode ? cleanCode.split("\n").length : 0;
  const langLabel = String(langRaw || "").trim() || "code";
  const shouldCollapse = !isStreaming && lineCount > 16;
  const hiddenLines = Math.max(0, lineCount - 8);
  const headMeta = lineCount > 1 ? `${langLabel} · ${lineCount} 行` : langLabel;

  return `<div class="code-block${shouldCollapse ? " is-collapsible is-collapsed" : ""}" data-line-count="${lineCount}">
    <div class="code-head">
      <span class="code-lang">${escapeHtml(headMeta)}</span>
      <div class="code-actions">
        ${shouldCollapse ? `<button type="button" class="code-action-btn" data-toggle-code="1" aria-expanded="false">展开</button>` : ""}
        <button type="button" class="copy-code-btn" data-copy-code="1">${MD_COPY_ICON_SVG}<span>复制</span></button>
      </div>
    </div>
    <div class="code-body">
      <pre><code>${escapeHtml(cleanCode)}</code></pre>
      ${shouldCollapse ? `<button type="button" class="code-expand-bar" data-toggle-code="1">展开全部 ${lineCount} 行${hiddenLines > 0 ? `（另有 ${hiddenLines} 行）` : ""}</button>` : ""}
    </div>
  </div>`;
}

const AGENT_INTERNAL_BLOCK_RE = /<(oai-mem-[a-z0-9_-]+|memory_citation|citation_entries|rollout_ids)\b[^>]*>[\s\S]*?<\/\1>/gi;
const AGENT_INTERNAL_INCOMPLETE_RE = /<(?:oai-mem-[a-z0-9_-]+|memory_citation|citation_entries|rollout_ids)\b[\s\S]*$/i;
const AGENT_INTERNAL_PARTIAL_OPEN_RE = /<(?:oai-mem(?:-[a-z0-9_-]*)?|memory_citation(?:[a-z0-9_-]*)?|citation_entries|rollout_ids)$/i;

function stripAgentInternalMarkup(raw, { allowIncomplete = false } = {}) {
  const normalized = String(raw || "").replace(/\r\n?/g, "\n");
  if (!normalized || !normalized.includes("<")) return normalized;
  const segments = normalized.split(/(```[\s\S]*?```)/g);
  const lastIdx = segments.length - 1;
  let changed = false;
  for (let i = 0; i < segments.length; i += 1) {
    if (i % 2 === 1) continue;
    const orig = segments[i];
    let next = orig.replace(AGENT_INTERNAL_BLOCK_RE, "\n");
    if (allowIncomplete && i === lastIdx) {
      const fenceTicks = next.match(/```/g);
      const insideUnclosedFence = Boolean(fenceTicks && fenceTicks.length % 2 === 1);
      if (!insideUnclosedFence) {
        next = next
          .replace(AGENT_INTERNAL_INCOMPLETE_RE, "\n")
          .replace(AGENT_INTERNAL_PARTIAL_OPEN_RE, "");
      }
    }
    if (next !== orig) {
      segments[i] = next;
      changed = true;
    }
  }
  if (!changed) return normalized;
  return segments.join("").replace(/\n{3,}/g, "\n\n").trim();
}

function renderMarkdown(raw, { isStreaming = false, depth = 0, promotedPaths = null, media = [], placed = null } = {}) {
  const files = new Map();
  const clean = stripAgentInternalMarkup(raw, { allowIncomplete: isStreaming });
  const src = rewriteCodexFiles(clean, (path, output) => {
    const link = `[](<${path}>)`;
    if (output && placed) {
      const key = "file:" + normalizeLocalMediaPath(path).replace(/\\/g, "/").toLowerCase();
      const item = media.find(f => f.key === key);
      if (item) files.set(link, item);
    }
    return link;
  }, isStreaming)
    .replace(/<!--\s*GOAL_COMPLETE\s*-->/g, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!src) return "";

  const lines = src.split("\n");
  const html = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Keep a standalone output under its own heading, even before a long table.
    const card = files.get(trimmed);
    if (card) {
      if (!placed.has(card)) {
        html.push(renderMediaCardsHtml([card]));
        placed.add(card);
      }
      i += 1;
      continue;
    }

    // 1. 空行或已被下方附件卡片替代的纯图片/纯附件链接行
    if (!trimmed || isMobileUnpreviewableLine(trimmed, promotedPaths)) {
      i += 1;
      continue;
    }

    // 2. 围栏代码块（``` 或 ~~~，兼容流式未闭合围栏）
    const fenceMatch = line.match(MD_FENCE_OPEN_RE);
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const fenceChar = fence[0];
      const fenceLen = fence.length;
      const codeLang = String(fenceMatch[2] || "").trim().split(/\s+/)[0] || "";
      const codeLines = [];
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      i += 1;
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(lines[i++]);
      }
      const closed = i < lines.length;
      if (closed) i += 1;
      const code = codeLines.join("\n");
      if (codeLang.toLowerCase() === "mermaid" && (closed || isStreaming)) {
        html.push(closed ? mermaidMarkup(code) : '<div data-math-pending>正在接收图表…</div>');
      } else {
        html.push(renderMdCodeBlockHtml(codeLang, code, { isStreaming }));
      }
      continue;
    }

    const formula = mathBlockAt(lines, i, isStreaming);
    if (formula) {
      html.push(formula.html);
      i = formula.next;
      continue;
    }

    // 4. 安全 <details> 折叠块
    const detailsOpen = line.match(/^\s*<details(\s+open)?>\s*$/i);
    if (detailsOpen && depth < 4) {
      let closeIdx = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (/^\s*<\/details>\s*$/i.test(lines[j])) {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx > i) {
        const innerLines = lines.slice(i + 1, closeIdx);
        let summaryText = "展开详情";
        const firstNonEmpty = innerLines.findIndex((ln) => ln.trim().length > 0);
        if (firstNonEmpty >= 0) {
          const sumMatch = innerLines[firstNonEmpty].match(/^\s*<summary>([\s\S]*?)<\/summary>\s*$/i);
          if (sumMatch) {
            summaryText = sumMatch[1].trim() || "展开详情";
            innerLines.splice(firstNonEmpty, 1);
          }
        }
        const bodyHtml = renderMarkdown(innerLines.join("\n"), { isStreaming, depth: depth + 1, promotedPaths });
        const openAttr = detailsOpen[1] ? " open" : "";
        html.push(`<details class="md-details"${openAttr}><summary>${renderInlineMarkdown(summaryText, { promotedPaths })}</summary><div class="md-details-body">${bodyHtml}</div></details>`);
        i = closeIdx + 1;
        continue;
      }
    }

    // 5. 标准 GFM 表格（表头 + |---|---| 分割行 + 表体）
    const nextAligns = line.includes("|") ? parseMdTableAlignments(lines[i + 1]) : null;
    if (nextAligns) {
      const headerCells = splitMdTableCells(line);
      if (headerCells.length >= 1) {
        const bodyRows = [];
        i += 2;
        while (i < lines.length) {
          const rowLine = lines[i];
          if (!rowLine.trim() || !rowLine.includes("|")) break;
          if (MD_FENCE_OPEN_RE.test(rowLine) || MD_HR_RE.test(rowLine) || MD_HEADING_RE.test(rowLine)) break;
          bodyRows.push(splitMdTableCells(rowLine));
          i += 1;
        }
        html.push(renderMdTableHtml({ headerCells, bodyRows, alignments: nextAligns, promotedPaths }));
        continue;
      }
    }

    // 6. 无表头连续管道表格（2 行以上 | a | b |）
    if (
      isFullMdPipeRow(line)
      && splitMdTableCells(line).length >= 2
      && isFullMdPipeRow(lines[i + 1] || "")
      && splitMdTableCells(lines[i + 1] || "").length >= 2
    ) {
      const rows = [];
      while (i < lines.length && isFullMdPipeRow(lines[i])) {
        const cells = splitMdTableCells(lines[i]);
        if (cells.length < 2) break;
        rows.push(cells);
        i += 1;
      }
      html.push(renderMdTableHtml({ headerCells: null, bodyRows: rows, alignments: [], promotedPaths }));
      continue;
    }

    // 7. 水平分割线（--- / *** / ___）
    if (MD_HR_RE.test(line)) {
      html.push(`<hr class="md-hr" />`);
      i += 1;
      continue;
    }

    // 8. 标题（h1 - h6）
    const headingMatch = line.match(MD_HEADING_RE);
    if (headingMatch) {
      const level = headingMatch[1].length;
      html.push(`<h${level}>${renderInlineMarkdown(headingMatch[2], { promotedPaths })}</h${level}>`);
      i += 1;
      continue;
    }

    // 9. 引用块 & GitHub Alerts（连续 > 行自动合并）
    if (/^\s*>/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      const alertMatch = (quoteLines[0] || "").match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s+(.*))?$/i);
      if (alertMatch && depth < 4) {
        const kind = alertMatch[1].toLowerCase();
        const meta = MD_ALERT_META[kind] || MD_ALERT_META.note;
        const rest = [
          ...(alertMatch[2] ? [alertMatch[2]] : []),
          ...quoteLines.slice(1),
        ].join("\n").trim();
        const bodyHtml = rest ? renderMarkdown(rest, { isStreaming, depth: depth + 1, promotedPaths }) : "";
        html.push(`<div class="md-alert ${meta.cls}"><div class="md-alert-title">${escapeHtml(meta.label)}</div>${bodyHtml ? `<div class="md-alert-body">${bodyHtml}</div>` : ""}</div>`);
      } else {
        const innerHtml = depth < 4
          ? renderMarkdown(quoteLines.join("\n"), { isStreaming, depth: depth + 1, promotedPaths })
          : `<p>${quoteLines.map((ln) => renderInlineMarkdown(ln, { promotedPaths })).filter(Boolean).join("<br />")}</p>`;
        if (innerHtml) html.push(`<blockquote>${innerHtml}</blockquote>`);
      }
      continue;
    }

    // 10. 列表（支持嵌套 ul/ol、起始编号、任务复选框、列表内空行与续行）
    if (MD_LIST_START_RE.test(line)) {
      const listItems = [];
      while (i < lines.length) {
        const cur = lines[i];
        const lm = cur.match(MD_LIST_START_RE);
        if (lm) {
          if (isMobileUnpreviewableLine(cur.trim(), promotedPaths)) {
            i += 1;
            continue;
          }
          const indent = lm[1].replace(/\t/g, "  ").length;
          const ordered = Boolean(lm[3]);
          const start = ordered ? Math.max(1, Number(lm[3]) || 1) : 1;
          let itemText = lm[4];
          let taskChecked = null;
          const taskMatch = itemText.match(/^\[([ xX])\]\s+(.*)$/);
          if (taskMatch) {
            taskChecked = taskMatch[1].toLowerCase() === "x";
            itemText = taskMatch[2];
          }
          listItems.push({ indent, ordered, start, taskChecked, lines: [itemText] });
          i += 1;
          continue;
        }
        if (!cur.trim()) {
          if (i + 1 < lines.length && MD_LIST_START_RE.test(lines[i + 1])) {
            i += 1;
            continue;
          }
          break;
        }
        if (listItems.length > 0 && /^\s{2,}\S/.test(cur) && !isMdBlockBoundary(lines, i, promotedPaths)) {
          listItems[listItems.length - 1].lines.push(cur.trim());
          i += 1;
          continue;
        }
        break;
      }
      if (listItems.length) html.push(renderMdListItemsHtml(listItems, promotedPaths));
      continue;
    }

    // 11. 普通段落（合并连续文本行）
    const paraLines = [];
    while (i < lines.length && !isMdBlockBoundary(lines, i, promotedPaths)) {
      paraLines.push(lines[i]);
      i += 1;
    }
    if (paraLines.length) {
      const rendered = paraLines.map((ln) => renderInlineMarkdown(ln, { promotedPaths })).filter(Boolean);
      if (rendered.length) html.push(`<p>${rendered.join("<br />")}</p>`);
    } else {
      const single = renderInlineMarkdown(lines[i], { promotedPaths });
      if (single) html.push(`<p>${single}</p>`);
      i += 1;
    }
  }

  return html.join("");
}

function extractUserMessageParts(item, threadId) {
  const texts = [];
  const media = [];
  if (!item) return { text: "", media };
  if (typeof item.text === "string" && item.text.trim()) {
    texts.push(item.text.trim());
  }
  const content = item.content;
  if (typeof content === "string" && content.trim()) {
    texts.push(content.trim());
  } else if (Array.isArray(content)) {
    for (const part of content) {
      if (typeof part === "string") {
        texts.push(part);
      } else if (part?.type === "text" && part.text) {
        texts.push(String(part.text));
      } else if (part?.type === "image" || part?.type === "localImage" || part?.type === "input_image") {
        const ref = part.path || part.url || part.image_url?.url || part.image_url || "";
        const built = buildMediaUrls(ref, threadId);
        if (built) media.push(built);
      } else if (part?.type === "localFile" && part.path) {
        const built = buildMediaUrls(part.path, threadId, { name: part.name || "" });
        if (built) media.push(built);
      }
    }
  }
  const rawJoined = texts.join("\n").trim();
  const seen = new Set(media.map((m) => m.key || m.previewUrl));
  const cleanUserLines = [];
  for (const line of rawJoined.split(/\r?\n/)) {
    const um = line.trim().match(UPLOAD_NOTE_LINE_RE);
    if (um) {
      const built = buildMediaUrls(um[3].trim(), threadId, {
        name: um[1].trim(),
        sizeLabel: um[2].trim(),
      });
      if (built) {
        const k = built.key || built.previewUrl;
        if (!seen.has(k)) {
          seen.add(k);
          media.push(built);
        }
        continue;
      }
    }
    cleanUserLines.push(line);
  }
  const joined = cleanUserLines.join("\n").trim();
  const inlineMedia = extractMediaFromText(joined, threadId);
  for (const m of inlineMedia) {
    const k = m.key || m.previewUrl;
    if (!seen.has(k)) {
      seen.add(k);
      media.push(m);
    }
  }
  return { text: joined, media };
}

function summarizeCommand(rawCmd) {
  const single = String(rawCmd || "").replace(/\s+/g, " ").trim();
  if (!single) return "执行命令";
  const stripped = single.replace(/^.*?(?:pwsh|powershell|cmd|bash|sh)(?:\.exe)?\s+(?:-[A-Za-z]+\s+)*/i, "").trim();
  const display = stripped || single;
  return display.length > 42 ? `${display.slice(0, 42)}…` : display;
}

function shortFileTarget(rawPath) {
  let clean = String(rawPath || "").trim();
  if (!clean) return "";
  clean = clean.replace(/^file:\/+/i, "").replace(/^\/+(?=[A-Za-z]:[\\/])/, "").replace(/#L\d+(?:-L?\d+)?$/i, "").replace(/[\\/]+$/, "");
  try {
    clean = decodeURIComponent(clean);
  } catch {}
  const parts = clean.split(/[\\/]/).filter(Boolean);
  if (!parts.length) return "";
  const base = parts[parts.length - 1];
  const parent = parts.length >= 2 ? parts[parts.length - 2] : "";
  if (parent && parent.length <= 16 && (parent.length + base.length) <= 32) {
    return `${parent}/${base}`;
  }
  return base.length > 34 ? `${base.slice(0, 34)}…` : base;
}

function cleanToolDisplayName(rawName) {
  const s = String(rawName || "").trim();
  if (!s) return "Tool";
  if (/^(?:update_steps|todowrite|todo_write|update_plan|task_plan)$/i.test(s)) return "Plan";
  if (/^(?:read|read_file|view_file|view_file_outline|view_code_item|open_file)$/i.test(s)) return "Read";
  if (/^(?:edit|write|edit_file|write_to_file|write_file|replace_file_content|multi_replace_file_content|apply_patch|apply_edits)$/i.test(s)) return "Edit";
  if (/batch_search$|^(?:glob|grep|grep_search|find_by_name|search_web|search|web_search|search_files|list_dir)$|quick_outline$|read_slices$/i.test(s)) return "Search";
  if (/^(?:web_fetch|webfetch|fetch_url|fetch_web|read_url_content)$/i.test(s)) return "Fetch";
  if (/^(?:bash|shell|pwsh|powershell|exec_command|run_command|execute_command|shell_command|run_terminal_command)$|run_checks$/i.test(s)) return "Bash";
  if (/^(?:view_image|image_view|generate_image|image_generation|imagegen)$/i.test(s)) return "Image";
  const stripped = s.replace(/^mcp_[a-z0-9_-]+?_(?:fast_)?/i, "").replace(/_/g, " ").trim();
  return stripped.length > 22 ? `${stripped.slice(0, 22)}…` : (stripped || s);
}

function isPlanToolName(rawName) {
  return /^(?:(?:functions\.)?update_(?:steps|plan)|todowrite|todo_write|task_plan|plan)$/i.test(String(rawName || "").trim());
}

function normalizePlanStatus(raw) {
  const s = String(raw || "pending").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (s === "done" || s === "completed" || s === "complete" || s === "finished" || s === "success") return "done";
  if (s === "in_progress" || s === "inprogress" || s === "running" || s === "active" || s === "working" || s === "doing") return "in_progress";
  if (s === "failed" || s === "error") return "failed";
  if (s === "skipped" || s === "cancelled" || s === "canceled") return "skipped";
  return "pending";
}

function normalizePlanEntries(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (const entry of rawList) {
    if (!entry) continue;
    if (typeof entry === "string") {
      const title = entry.trim();
      if (title) out.push({ title, status: "pending" });
      continue;
    }
    if (typeof entry !== "object") continue;
    const title = String(
      entry.title
      || entry.content
      || entry.step
      || entry.activeForm
      || entry.text
      || entry.label
      || ""
    ).replace(/\s+/g, " ").trim();
    if (!title) continue;
    out.push({
      title,
      status: normalizePlanStatus(entry.status || entry.state),
    });
    if (out.length >= 20) break;
  }
  return out;
}

function extractTruncatedPlanStepsFromText(rawStr) {
  const s = String(rawStr || "");
  if (!s || !/(?:title|content|step|status)/i.test(s)) return [];
  // 还原双重转义的 JSON 字符串（例如 Antigravity transcript 中 args.steps 为字符串再被 compact 截断）
  const unescaped = s.replace(/\\"/g, "\"").replace(/\\\\/g, "\\");
  const out = [];
  const objRe = /\{[^{}]*\}/g;
  let m;
  while ((m = objRe.exec(unescaped)) !== null) {
    const chunk = m[0];
    let parsed = null;
    try {
      parsed = JSON.parse(chunk);
    } catch {
      const tMatch = chunk.match(/"(?:title|content|step|text)"\s*:\s*"([^"]+)"/i);
      const sMatch = chunk.match(/"(?:status|state)"\s*:\s*"([^"]+)"/i);
      if (tMatch) parsed = { title: tMatch[1], status: sMatch ? sMatch[1] : "pending" };
    }
    if (parsed && typeof parsed === "object") {
      const title = String(parsed.title || parsed.content || parsed.step || parsed.text || "").replace(/\s+/g, " ").trim();
      if (title) {
        out.push({
          title,
          status: normalizePlanStatus(parsed.status || parsed.state),
        });
      }
    }
    if (out.length >= 20) break;
  }
  return out;
}

function extractPlanStepsFromPayload(raw, depth = 0) {
  if (!raw || depth > 3) return [];
  if (Array.isArray(raw)) return normalizePlanEntries(raw);
  if (typeof raw === "string") {
    const parsed = parseMaybeJson(raw);
    if (parsed) {
      const res = extractPlanStepsFromPayload(parsed, depth + 1);
      if (res.length) return res;
    }
    return extractTruncatedPlanStepsFromText(raw);
  }
  if (typeof raw === "object") {
    const candidates = [raw.steps, raw.todos, raw.plan, raw.entries, raw.items, raw.update?.entries, raw.arguments, raw.input];
    for (const c of candidates) {
      if (!c) continue;
      const res = extractPlanStepsFromPayload(c, depth + 1);
      if (res.length) return res;
    }
  }
  return [];
}

function summarizePlanSteps(steps) {
  const list = Array.isArray(steps) ? steps : [];
  const total = list.length;
  const done = list.filter((s) => s.status === "done").length;
  const skipped = list.filter((s) => s.status === "skipped").length;
  const failed = list.filter((s) => s.status === "failed").length;
  const current = list.find((s) => s.status === "in_progress") || null;
  const nextPending = list.find((s) => s.status === "pending") || null;
  const allDone = total > 0 && (done + skipped) === total;
  const pct = total > 0 ? Math.round(((done + skipped) / total) * 100) : 0;
  return { total, done, skipped, failed, current, nextPending, allDone, pct };
}

function planStepsSignature(steps) {
  if (!Array.isArray(steps) || !steps.length) return "";
  return steps.map((s) => `${s.status}:${s.title}`).join("|");
}

function extractLatestPlanFromThread(thread) {
  const turns = Array.isArray(thread?.turns) ? thread.turns : [];
  if (!turns.length) return null;
  const lastTurnIdx = turns.length - 1;
  // Codex persists steers inside the same turn. Only synthetic providers can
  // split a single running task across several transcript turns.
  const startIdx = thread.provider === "codex" ? lastTurnIdx : Math.max(0, lastTurnIdx - 2);
  for (let ti = lastTurnIdx; ti >= startIdx; ti -= 1) {
    const turn = turns[ti];
    const stored = extractPlanStepsFromPayload(turn?.plan);
    if (stored.length) return { steps: stored, turnId: turn.id || "", isLatestTurn: ti === lastTurnIdx, source: "history" };
    const items = Array.isArray(turn?.items) ? turn.items : [];
    for (let ii = items.length - 1; ii >= 0; ii -= 1) {
      const it = items[ii];
      if (!it || typeof it !== "object") continue;
      const t = String(it.type || "");
      const toolName = String(it.tool || it.name || it.toolName || "");
      if (t === "plan" || ((t === "mcpToolCall" || t === "toolCall" || t === "toolUse") && isPlanToolName(toolName))) {
        const steps = extractPlanStepsFromPayload(it.arguments ?? it.steps ?? it.entries ?? it.plan ?? it.todos ?? it.input);
        if (steps.length) {
          return {
            steps,
            turnId: turn.id || "",
            isLatestTurn: ti === lastTurnIdx,
            source: "history",
          };
        }
      }
    }
  }
  return null;
}

function updateLivePlanForThread(threadId, rawPayload, turnId = "", source = "live") {
  if (!threadId) return false;
  const steps = extractPlanStepsFromPayload(rawPayload);
  if (!steps.length) return false;
  const previous = state.livePlanByThread.get(threadId);
  if (previous && previous.turnId === turnId) {
    const sameSteps = planStepsSignature(previous.steps) === planStepsSignature(steps);
    if (sameSteps && (source === "snapshot" || previous.source === source)) return false;
    // Do not roll a just-received live update back with an older poll.
    if (source === "snapshot" && previous.source === "live" &&
        summarizePlanSteps(previous.steps).done > summarizePlanSteps(steps).done) return false;
  }
  if (!previous && state.livePlanByThread.size >= 64) {
    state.livePlanByThread.delete(state.livePlanByThread.keys().next().value);
  }
  state.livePlanByThread.set(threadId, {
    steps,
    turnId: turnId || "",
    updatedAt: Date.now(),
    isLatestTurn: true,
    source,
  });
  return true;
}

// A new HTTP request can still observe the previous on-disk turn after the
// live start event. Remember only known predecessors. An unseen ID can be a
// legitimate new turn whose start was missed while the phone was offline.
const codexTurns = new Map();
function previousCodexTurn(threadId, id) {
  return Boolean(id && codexTurns.get(threadId)?.includes(id, 1));
}

function rememberCodexTurn(threadId, id) {
  if (!id || previousCodexTurn(threadId, id)) return;
  const recent = codexTurns.get(threadId) || [];
  if (recent[0] === id) return;
  const active = threadId === state.activeThreadId;
  const ids = new Set([id, active && state.streamingTurnId,
    state.livePlanByThread.get(threadId)?.turnId,
    active && state.activeThread?.turns?.at(-1)?.id, ...recent].filter(Boolean));
  codexTurns.delete(threadId);
  if (codexTurns.size >= 64) codexTurns.delete(codexTurns.keys().next().value);
  codexTurns.set(threadId, [...ids].slice(0, 8));
}

function readSnapshotPlan(threadId, data) {
  const raw = data?.plan ?? data?.activity?.plan;
  if (!raw) return false;
  const turnId = data.activity?.turnId || data.streaming?.turnId || data.thread?.turns?.at(-1)?.id || state.streamingTurnId;
  if (previousCodexTurn(threadId, turnId)) return false;
  return updateLivePlanForThread(threadId, raw, turnId || "", "snapshot");
}

function getActiveThreadPlan() {
  const t = state.activeThread;
  if (!t || !state.activeThreadId) return null;
  const running = isThreadRunning(t);
  const current = t.provider === "codex" && ((running && state.streamingTurnId) || t.turns?.at(-1)?.id);
  const matches = plan => !previousCodexTurn(t.id, plan?.turnId) &&
    (!current || !plan?.turnId || plan.turnId === current);
  const cached = state.livePlanByThread.get(t.id);
  const history = extractLatestPlanFromThread(t);
  const livePlan = matches(cached) ? cached : null;
  const histPlan = matches(history) ? history : null;

  let chosen = null;
  if (livePlan?.steps?.length) {
    if (!running && histPlan?.steps?.length && histPlan.isLatestTurn) {
      // 回合结束后优先信任落盘后的完整历史状态（防止错过最后一次 done 推送）
      const histSum = summarizePlanSteps(histPlan.steps);
      const liveSum = summarizePlanSteps(livePlan.steps);
      chosen = histSum.done >= liveSum.done ? histPlan : livePlan;
    } else {
      chosen = livePlan;
    }
  } else if (histPlan?.steps?.length) {
    chosen = histPlan;
  }

  if (!chosen || !chosen.steps?.length) return null;
  const sum = summarizePlanSteps(chosen.steps);
  // 早期历史轮次的旧任务编排在当前空闲时不再常驻吸底遮挡新对话
  if (!chosen.isLatestTurn && !running) return null;
  return { ...chosen, summary: sum, running };
}

function renderClaudePlanIconHtml(status) {
  if (status === "done") {
    return `<span class="task-plan-icon is-done" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6.5" fill="currentColor"/><path d="M5.2 8.2L7.1 10.1L10.9 6.1" stroke="#fff" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;
  }
  if (status === "in_progress") {
    return `<span class="task-plan-icon is-run" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-opacity="0.22" stroke-width="1.6"/><path class="cc-plan-spinner" d="M8 2.2A5.8 5.8 0 0 1 13.8 8" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg></span>`;
  }
  if (status === "failed") {
    return `<span class="task-plan-icon is-fail" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6.5" fill="currentColor"/><path d="M5.7 5.7L10.3 10.3M10.3 5.7L5.7 10.3" stroke="#fff" stroke-width="1.55" stroke-linecap="round"/></svg></span>`;
  }
  if (status === "skipped") {
    return `<span class="task-plan-icon is-skip" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.4" stroke-dasharray="2.5 2.2"/><path d="M5.5 8H10.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></span>`;
  }
  return `<span class="task-plan-icon is-pending" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.45"/></svg></span>`;
}

function renderTaskPlanChecklistHtml(steps, { compact = false, running = true } = {}) {
  const list = Array.isArray(steps) ? steps : [];
  if (!list.length) return "";
  return `
    <ul class="${compact ? "cc-plan-inline-list" : "task-plan-list"}">
      ${list.map((s) => {
        const rawSt = s.status || "pending";
        const st = (!running && rawSt === "in_progress") ? "pending" : rawSt;
        return `
          <li class="task-plan-row is-${st}">
            ${renderClaudePlanIconHtml(st)}
            <span class="task-plan-text">${escapeHtml(s.title)}</span>
          </li>
        `;
      }).join("")}
    </ul>
  `;
}

function resolveTaskPlanExpanded(summary, running) {
  if (typeof state.planDockExpanded === "boolean") return state.planDockExpanded;
  return Boolean(running && !summary.allDone);
}

function renderTaskPlanDock() {
  const dock = $("taskPlanDock");
  if (!dock) return;
  if (!state.activeThreadId || (state.loadingThreadId && state.loadingThreadId === state.activeThreadId)) {
    dock.hidden = true;
    dock.innerHTML = "";
    return;
  }
  const plan = getActiveThreadPlan();
  if (!plan) {
    dock.hidden = true;
    dock.innerHTML = "";
    return;
  }
  const { steps, summary, running } = plan;
  const sig = `${state.activeThreadId}::${planStepsSignature(steps)}`;
  if (!running && state.planDockDismissedSig === sig) {
    dock.hidden = true;
    dock.innerHTML = "";
    return;
  }

  const expanded = resolveTaskPlanExpanded(summary, running);
  let leadStatus = "pending";
  let headline = "";
  if (summary.allDone) {
    leadStatus = "done";
    headline = expanded ? "任务清单" : `已完成全部 ${summary.total} 项任务`;
  } else if (summary.current) {
    leadStatus = running ? "in_progress" : (summary.failed > 0 ? "failed" : "pending");
    headline = expanded ? "任务清单" : (running ? summary.current.title : `本轮已结束 · ${summary.current.title}`);
  } else if (summary.failed > 0 && !running) {
    leadStatus = "failed";
    headline = expanded ? "任务清单" : `任务受阻（${summary.done}/${summary.total}）`;
  } else if (summary.nextPending) {
    leadStatus = running ? "in_progress" : "pending";
    headline = expanded ? "任务清单" : (running ? summary.nextPending.title : `本轮已结束 · ${summary.nextPending.title}`);
  } else {
    headline = "任务清单";
  }

  dock.hidden = false;
  dock.innerHTML = `
    <div class="task-plan-card ${expanded ? "is-expanded" : ""} ${summary.allDone ? "is-all-done" : ""}" data-plan-sig="${escapeHtml(sig)}">
      <div class="task-plan-bar" data-plan-toggle="1" role="button" tabindex="0" aria-expanded="${expanded ? "true" : "false"}">
        ${renderClaudePlanIconHtml(leadStatus)}
        <span class="task-plan-headline">${escapeHtml(headline)}</span>
        <span class="task-plan-count">${summary.done}/${summary.total}</span>
        ${!running ? `<button type="button" class="task-plan-dismiss" data-plan-dismiss="${escapeHtml(sig)}" aria-label="收起任务清单"><svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3.5 3.5l7 7M10.5 3.5l-7 7"/></svg></button>` : ""}
        <span class="task-plan-chevron" aria-hidden="true"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 9.8L8 6.3L11.5 9.8"/></svg></span>
      </div>
      ${expanded ? `<div class="task-plan-body">${renderTaskPlanChecklistHtml(steps, { running })}</div>` : ""}
    </div>
  `;
}

function formatLivePhaseLabel(rawPhase, provider = "") {
  let text = String(rawPhase || "").replace(/\s+/g, " ").trim();
  if (!text) return provider ? `${providerName(provider)} 正在处理…` : "正在处理…";

  // 去掉前缀引擎名以便统一提取动作（如 "Antigravity · File /C:/.../mobile.js"）
  const stripped = text.replace(/^(?:Antigravity|Codex|DeepSeek)\s*[·:\-]\s*/i, "").trim();

  // 0. 统一纯思考类阶段文案，避免 SSE（"Antigravity 思考中…"）与轮询（"正在思考分析…"）来回跳动
  const thinkingMatch = stripped.match(/^(?:(Antigravity|Codex|DeepSeek)\s*)?(?:正在)?(?:思考中|思考分析|思考下一步|思考与规划|思考|thinking|reasoning)[….\s]*$/i);
  if (thinkingMatch) {
    const labelProvider = provider ? providerName(provider) : (thinkingMatch[1] || "");
    return labelProvider ? `${labelProvider} 思考中…` : "思考中…";
  }

  // Label native calls and equivalent ACP events with the same verbs.
  const phaseVerbs = {
    bash: "运行命令", read: "查看文件", edit: "修改文件", search: "搜索", fetch: "读取网页", image: "图片", plan: "更新计划",
  };
  const called = stripped.match(/^(?:正在调用\s*)?(read|read_file|view_file|view_code_item|view_file_outline|edit|write|write_file|edit_file|write_to_file|replace_file_content|bash|shell|run_command|exec_command|shell_command|pwsh|powershell|generate_image|view_image|glob|grep|grep_search|find_by_name|search_web|web_search|web_fetch|webfetch|fetch_url|fetch_web|read_url_content)(?:(?:\s*[·:\-]\s*|\s+)(.*)|[….\s]*)$/i);
  if (called) {
    const rawTool = called[1].toLowerCase();
    const mapped = cleanToolDisplayName(rawTool).toLowerCase();
    const verb = phaseVerbs[mapped] ? mapped : (
      /^(?:web_fetch|webfetch|fetch_url|fetch_web|read_url_content)$/.test(rawTool) ? "fetch"
        : (/^(?:glob|grep|search_web|web_search|grep_search|find_by_name)$/.test(rawTool) ? "search"
          : (/^(?:bash|shell|pwsh|powershell|run_command|exec_command|shell_command)$/.test(rawTool) ? "bash"
            : (/^(?:edit|write|write_file|edit_file|write_to_file|replace_file_content)$/.test(rawTool) ? "edit"
              : (/^(?:read|read_file|view_file|view_code_item|view_file_outline)$/.test(rawTool) ? "read" : mapped))))
    );
    const label = phaseVerbs[verb];
    const value = String(called[2] || "").replace(/[…]+$/, "").trim();
    if (label) return value ? `${label} · ${verb === "bash" ? summarizeCommand(value) : (verb === "search" ? (value.length > 34 ? `${value.slice(0, 34)}…` : value) : shortFileTarget(value))}` : label + "…";
  }

  // 1. 识别 "File /C:/..." 或 "Read /C:/..." 等 ACP 文件事件
  const fileActMatch = stripped.match(/^(?:File|Read|View|Open|Inspect)\s*[·:\-]?\s*(.+)$/i);
  if (fileActMatch) {
    const rawTarget = fileActMatch[1].replace(/^[·:\-\s]+/, "").trim();
    const f = shortFileTarget(rawTarget);
    return f ? `查看文件 · ${f}` : "查看文件…";
  }
  const editActMatch = stripped.match(/^(?:Edit|Write|Patch|Modify|Update|Save)\s*[·:\-]?\s*(.+)$/i);
  if (editActMatch) {
    const rawTarget = editActMatch[1].replace(/^[·:\-\s]+/, "").trim();
    const f = shortFileTarget(rawTarget);
    return f ? `修改文件 · ${f}` : "修改文件…";
  }
  const bashActMatch = stripped.match(/^(?:Run|Exec|Bash|Shell|Terminal|Command|执行命令)\s*[·:\-]?\s*(.+)$/i);
  if (bashActMatch && !/^[正在]+/.test(bashActMatch[1])) {
    const rawCmd = bashActMatch[1].replace(/^[·:\-\s]+/, "").trim();
    return `运行命令 · ${summarizeCommand(rawCmd)}`;
  }

  // 2. 替换文本中任意裸露的绝对长路径为短文件名，彻底杜绝路径撑爆屏幕
  let compact = stripped.replace(/(?:file:\/\/\/)?(?:\/?[A-Za-z]:[\\/]|\/(?:Users|home|tmp|var|opt|etc)\/)[^\s"'<>|）\]】]+/g, (m) => shortFileTarget(m) || m);
  // 3. 缩短冗长的 mcp_* 工具名
  compact = compact.replace(/\bmcp_[a-z0-9_-]+\b/gi, (m) => cleanToolDisplayName(m));
  compact = compact.replace(/\bread_file\b/gi, "Read")
    .replace(/\bedit_file\b|\bwrite_file\b/gi, "Edit")
    .replace(/\brun_command\b/gi, "Bash")
    .replace(/\b(?:update_steps|todowrite|todo_write|update_plan)\b/gi, "Plan · 更新任务进度")
    .replace(/\s*·\s*(?:·\s*)+/g, " · ")
    .trim();

  if (compact.length > 44) {
    compact = `${compact.slice(0, 44)}…`;
  }
  return compact || `${providerName(provider)} 正在处理…`;
}

function isThinkingPhaseText(phaseText) {
  const s = String(phaseText || "").trim();
  if (!s) return true;
  return /^(?:(?:Antigravity|Codex|DeepSeek)\s*)?(?:正在)?(?:思考|处理|执行|准备|连接|启动)|thinking|reasoning/i.test(s)
    && !/(?:Read|Edit|Bash|Search|命令|修改|查阅|调用|工具|回复)/i.test(s);
}

function parseMaybeJson(val) {
  if (!val) return null;
  if (typeof val === "object") return val;
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function extractReasoningTextFromItem(item) {
  if (!item || typeof item !== "object") return "";
  const summaryText = Array.isArray(item.summary)
    ? item.summary.map((s) => String(s || "").trim()).filter(Boolean).join("\n")
    : (typeof item.summary === "string" ? item.summary.trim() : "");
  if (summaryText) return summaryText;
  const contentText = Array.isArray(item.content)
    ? item.content.map((p) => (typeof p === "string" ? p : String(p?.text || ""))).map((s) => s.trim()).filter(Boolean).join("\n")
    : (typeof item.content === "string" ? item.content.trim() : "");
  if (contentText) return contentText;
  return typeof item.text === "string" ? item.text.trim() : "";
}

function extractVisualMediaFromTraceItem(item, threadId, fallbackText = "") {
  if (!item || typeof item !== "object" || !threadId) return [];
  const out = [];
  const seen = new Set();
  const pushBuilt = (built, fallbackCaption = "") => {
    if (!built || (built.kind !== "image" && built.kind !== "video")) return;
    const key = built.key || built.previewUrl;
    if (!key || seen.has(key)) return;
    seen.add(key);
    if (!built.caption && fallbackCaption) built.caption = fallbackCaption;
    out.push(built);
  };
  const pushTarget = (target, opts = {}) => {
    const built = buildMediaUrls(target, threadId, opts);
    pushBuilt(built, opts.label || "");
  };

  if (Array.isArray(item.media)) {
    for (const m of item.media) {
      if (!m?.path) continue;
      pushTarget(m.path, { name: m.name || "", label: m.caption || "" });
    }
  }
  const type = String(item.type || "");
  if (type === "imageGeneration" || type === "ImageGeneration") {
    const saved = item.savedPath || item.saved_path || "";
    if (saved) pushTarget(saved);
  } else if (type === "imageView" || type === "ImageView") {
    const viewPath = item.path || item.file_path || item.filePath || "";
    if (viewPath) pushTarget(viewPath);
  } else if (item.result && typeof item.result === "object" && Array.isArray(item.result.content)) {
    for (const part of item.result.content) {
      if (!part || typeof part !== "object") continue;
      if ((part.type === "localImage" || part.type === "image" || part.type === "video") && (part.path || part.url)) {
        pushTarget(part.path || part.url, { name: part.name || "", label: part.name || "" });
      }
    }
  }
  if (!out.length && fallbackText && type === "reasoning") {
    for (const m of extractMediaFromText(fallbackText, threadId)) {
      if (m.kind === "image" || m.kind === "video") {
        pushBuilt(m);
      }
    }
  }
  return out;
}

function collectTurnAgentVisualKeys(items, threadId, prepared) {
  const keys = new Set();
  if (!Array.isArray(items) || !items.length || !threadId) return keys;
  for (const item of items) {
    if (item?.type !== "agentMessage") continue;
    const aText = stripAgentInternalMarkup(item.text || "", { allowIncomplete: false }).trim();
    if (!aText) continue;
    const media = extractMediaFromText(aText, threadId);
    prepared?.set(item, { text: aText, media });
    for (const m of media) {
      if (m.kind !== "image" && m.kind !== "video") continue;
      if (m.key) keys.add(m.key);
      if (m.filePath) keys.add(m.filePath.replace(/\\/g, "/").toLowerCase());
    }
  }
  return keys;
}

function collectUniqueTraceVisualMedia(traces, excludeKeys = null) {
  const list = Array.isArray(traces) ? traces : [];
  const out = [];
  const seen = new Set();
  for (const tr of list) {
    if (!Array.isArray(tr?.media) || !tr.media.length) continue;
    for (const m of tr.media) {
      if (!m || (m.kind !== "image" && m.kind !== "video")) continue;
      const key = m.key || m.previewUrl;
      const fpKey = m.filePath ? m.filePath.replace(/\\/g, "/").toLowerCase() : "";
      if (!key || seen.has(key) || (fpKey && seen.has(fpKey))) continue;
      if (excludeKeys && (excludeKeys.has(key) || (fpKey && excludeKeys.has(fpKey)))) continue;
      seen.add(key);
      if (fpKey) seen.add(fpKey);
      out.push(m);
    }
  }
  return out;
}

function renderClaudeTraceMediaBlockHtml(mediaItems, { variant = "surface", batchId = "" } = {}) {
  const visual = (Array.isArray(mediaItems) ? mediaItems : []).filter((m) => m && (m.kind === "image" || m.kind === "video"));
  if (!visual.length) return "";
  const stack = renderVisualStacks(visual, variant, batchId);
  return variant === "inline"
    ? `<div class="cc-trace-inline-media">${stack}</div>`
    : `<div class="cc-thought-media">${stack}</div>`;
}

function buildTraceItem(item, threadId = "") {
  const type = String(item?.type || "");
  if (type === "reasoning") {
    const text = extractReasoningTextFromItem(item);
    const media = extractVisualMediaFromTraceItem(item, threadId, text);
    if (!text && !media.length) return null;
    return {
      kind: "thinking",
      verb: "Thinking",
      target: "",
      meta: "",
      status: "done",
      isFail: false,
      detail: text,
      isProse: true,
      media,
    };
  }
  if (type === "processSummary") {
    const media = extractVisualMediaFromTraceItem(item, threadId);
    const count = Number(item.totalItems) || 0;
    const detail = count > 0 ? `已折叠 ${count} 条早期过程记录` : "早期过程记录";
    if (!media.length && !count) return null;
    return {
      kind: "thinking",
      verb: "Thinking",
      target: "",
      meta: "",
      status: "done",
      isFail: Boolean(item.failedCommandCount),
      detail,
      isProse: true,
      media,
    };
  }
  if (type === "imageGeneration" || type === "ImageGeneration") {
    const saved = String(item.savedPath || item.saved_path || "").trim();
    const prompt = String(item.revisedPrompt || item.revised_prompt || "").trim();
    const rawSt = String(item.status || "").toLowerCase();
    const isFail = rawSt === "failed" || Boolean(item.failure);
    const status = isFail ? "failed" : (rawSt === "inprogress" || rawSt === "running" ? "running" : "done");
    const media = extractVisualMediaFromTraceItem(item, threadId);
    return {
      kind: "image",
      verb: "Image",
      target: shortFileTarget(saved),
      meta: "",
      status,
      isFail,
      detail: prompt || (saved ? `已生成：${saved}` : "已生成图片"),
      isProse: false,
      media,
    };
  }
  if (type === "imageView" || type === "ImageView") {
    const viewPath = String(item.path || item.file_path || item.filePath || "").trim();
    const media = extractVisualMediaFromTraceItem(item, threadId);
    if (!viewPath && !media.length) return null;
    return {
      kind: "image",
      verb: "View",
      target: shortFileTarget(viewPath),
      meta: "",
      status: "done",
      isFail: false,
      detail: viewPath || "查看画面",
      isProse: false,
      media,
    };
  }
  if (type === "commandExecution") {
    const cmd = String(item.command || "").trim();
    const out = String(item.aggregatedOutput || item.output || "").trim();
    const rawSt = String(item.status || "").toLowerCase();
    const failed = rawSt === "failed" || rawSt === "error" || Boolean(item.error) || item.isError ||
      (Number.isFinite(item.exitCode) && item.exitCode !== 0);
    const status = failed ? "failed" : (rawSt === "inprogress" || rawSt === "running" ? "running" : "done");
    const detail = [cmd ? `$ ${cmd}` : "", out].filter(Boolean).join("\n\n");
    const media = extractVisualMediaFromTraceItem(item, threadId);
    return {
      kind: "bash",
      verb: "Bash",
      target: summarizeCommand(cmd),
      meta: "",
      status,
      isFail: status === "failed",
      detail: detail || "无输出",
      isProse: false,
      media,
    };
  }
  if (type === "fileChange" || type === "patch") {
    const changes = Array.isArray(item.changes) ? item.changes : [];
    const paths = changes.map((c) => shortFileTarget(c.path || c.filePath || "")).filter(Boolean);
    const target = paths.length
      ? `${paths.slice(0, 2).join(", ")}${paths.length > 2 ? ` +${paths.length - 2}` : ""}`
      : shortFileTarget(item.path || item.filePath || "代码改动");
    const detail = changes.length
      ? changes.map((c) => `--- ${c.path || c.filePath || ""}\n${c.diff || c.patch || ""}`).join("\n\n")
      : String(item.diff || item.patch || item.text || "").trim();
    const isFail = String(item.status || "").toLowerCase() === "failed";
    const media = extractVisualMediaFromTraceItem(item, threadId);
    return {
      kind: "edit",
      verb: "Edit",
      target,
      meta: "",
      status: isFail ? "failed" : "done",
      isFail,
      detail: detail || "已更新文件",
      isProse: false,
      media,
    };
  }
  if (type === "plan") {
    const planSteps = extractPlanStepsFromPayload(item.steps ?? item.entries ?? item.plan ?? item.todos);
    if (!planSteps.length) return null;
    const sum = summarizePlanSteps(planSteps);
    return {
      kind: "plan",
      verb: "Plan",
      target: sum.allDone
        ? `已完成全部 ${sum.total} 步`
        : (sum.current ? sum.current.title : `规划 ${sum.total} 个步骤`),
      meta: `${sum.done}/${sum.total}`,
      status: sum.allDone ? "done" : (sum.current ? "running" : "done"),
      isFail: sum.failed > 0,
      planSteps,
      detail: "",
      isProse: false,
    };
  }
  if (type === "mcpToolCall" || type === "toolCall" || type === "toolUse") {
    const rawTool = String(item.tool || item.name || item.toolName || "Tool").trim();
    const rawSt = String(item.status || "").toLowerCase();
    const isFail = rawSt === "failed" || rawSt === "error" || Boolean(item.error || item.isError);
    const status = isFail ? "failed" : (/^(in_?progress|running)$/.test(rawSt) ? "running" : "done");
    const argsObj = parseMaybeJson(item.arguments ?? item.input);
    const verb = cleanToolDisplayName(rawTool);
    let kind = "tool";
    let target = "";
    let meta = "";

    if (isPlanToolName(rawTool)) {
      const planSteps = extractPlanStepsFromPayload(item.arguments ?? item.input);
      if (planSteps.length) {
        const sum = summarizePlanSteps(planSteps);
        return {
          kind: "plan",
          verb: "Plan",
          target: sum.allDone
            ? `已完成全部 ${sum.total} 步`
            : (sum.current ? sum.current.title : `规划 ${sum.total} 个步骤`),
          meta: `${sum.done}/${sum.total}`,
          status: isFail ? "failed" : (sum.allDone ? "done" : "done"),
          isFail,
          planSteps,
          detail: "",
          isProse: false,
        };
      }
      kind = "plan";
      target = "更新任务进度";
    } else if (verb === "Read") {
      kind = "read";
      const p = argsObj?.Path || argsObj?.path || argsObj?.filePath || argsObj?.AbsolutePath || "";
      target = shortFileTarget(p) || "";
      if (argsObj?.StartLine && argsObj?.EndLine) {
        meta = `L${argsObj.StartLine}–${argsObj.EndLine}`;
      }
    } else if (verb === "Edit") {
      kind = "edit";
      if (Array.isArray(argsObj?.edits) && argsObj.edits.length) {
        const names = argsObj.edits.map((e) => shortFileTarget(e?.path || "")).filter(Boolean);
        target = names.length ? `${names.slice(0, 2).join(", ")}${names.length > 2 ? ` +${names.length - 2}` : ""}` : `${argsObj.edits.length} files`;
      } else {
        target = shortFileTarget(argsObj?.Path || argsObj?.path || argsObj?.TargetFile || "") || "";
      }
    } else if (verb === "Search") {
      kind = "search";
      if (Array.isArray(argsObj?.queries) && argsObj.queries.length) {
        const firstPat = String(argsObj.queries[0]?.pattern || "").trim();
        target = argsObj.queries.length > 1
          ? `${firstPat.slice(0, 22)}${firstPat.length > 22 ? "…" : ""} (+${argsObj.queries.length - 1})`
          : (firstPat.length > 34 ? `${firstPat.slice(0, 34)}…` : firstPat);
      } else if (Array.isArray(argsObj?.paths) && argsObj.paths.length) {
        target = `${shortFileTarget(argsObj.paths[0])}${argsObj.paths.length > 1 ? ` +${argsObj.paths.length - 1}` : ""}`;
      } else {
        const q = String(argsObj?.Query || argsObj?.query || argsObj?.pattern || argsObj?.toolSummary || "").trim();
        target = q.length > 36 ? `${q.slice(0, 36)}…` : q;
      }
    } else if (verb === "Fetch") {
      kind = "fetch";
      const rawUrl = String(argsObj?.url || argsObj?.uri || argsObj?.href || argsObj?.Url || "").trim();
      if (rawUrl) {
        try {
          const parsed = new URL(rawUrl);
          const shortPath = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname.slice(0, 22) : "";
          target = `${parsed.host}${shortPath}`;
        } catch {
          target = rawUrl.length > 34 ? `${rawUrl.slice(0, 34)}…` : rawUrl;
        }
      }
    } else if (verb === "Bash") {
      kind = "bash";
      const cmd = argsObj?.CommandLine || argsObj?.command || argsObj?.cmd || (Array.isArray(argsObj?.commands) ? argsObj.commands[0]?.command : "") || "";
      target = cmd ? summarizeCommand(cmd) : (argsObj?.toolSummary || "");
    } else {
      if (verb === "Image") kind = "image";
      const hint = argsObj?.toolSummary || argsObj?.path || argsObj?.Path || argsObj?.query || "";
      target = typeof hint === "string" && hint.trim()
        ? (/[\\/]/.test(hint) ? shortFileTarget(hint) : (hint.length > 32 ? `${hint.slice(0, 32)}…` : hint))
        : "";
    }

    const argStr = item.arguments ? (typeof item.arguments === "string" ? item.arguments : JSON.stringify(item.arguments, null, 2)) : "";
    const resStr = item.error
      ? `错误：${typeof item.error === "string" ? item.error : JSON.stringify(item.error)}`
      : (item.result ? (typeof item.result === "string" ? item.result : JSON.stringify(item.result, null, 2)).slice(0, 2000) : "");
    const media = extractVisualMediaFromTraceItem(item, threadId);
    return {
      kind,
      verb,
      target,
      meta,
      status,
      isFail,
      detail: [argStr ? `参数:\n${argStr.slice(0, 800)}` : "", resStr ? `结果:\n${resStr}` : ""].filter(Boolean).join("\n\n") || "已执行",
      isProse: false,
      media,
    };
  }
  return null;
}

function renderClaudeChevronSvg() {
  return `<svg class="cc-chevron-svg" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.2 4.2L10 8l-3.8 3.8"/></svg>`;
}

function renderClaudeStepIconSvg(tr) {
  if (tr.status === "running") {
    return `<svg class="cc-tl-icon is-spin" viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-width="1.5" opacity="0.22"/><path d="M8 2.5A5.5 5.5 0 0 1 13.5 8" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/></svg>`;
  }
  if (tr.isFail) {
    return `<svg class="cc-tl-icon is-fail" viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.4"/><path d="M5.9 5.9l4.2 4.2M10.1 5.9l-4.2 4.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;
  }
  switch (tr.kind) {
    case "read":
      return `<svg class="cc-tl-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.2 2.4h5l2.6 2.6v8.6H4.2z"/><path d="M9.2 2.4v2.6h2.6"/><path d="M6 8h4M6 10.6h2.6"/></svg>`;
    case "edit":
      return `<svg class="cc-tl-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.2 2.8l2 2-7.2 7.2-2.6.6.6-2.6z"/><path d="M9.6 4.4l2 2"/></svg>`;
    case "search":
    case "fetch":
      return `<svg class="cc-tl-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="7.2" cy="7.2" r="4.2"/><path d="M10.5 10.5L13.4 13.4"/></svg>`;
    case "bash":
      return `<svg class="cc-tl-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 5.2L6.4 8 3.2 10.8"/><path d="M8.2 11.2h4.6"/></svg>`;
    case "plan":
      return `<svg class="cc-tl-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.8l1.2 1.2 2.2-2.2M8.2 5h4.8"/><path d="M3 10.8l1.2 1.2 2.2-2.2M8.2 11h4.8"/></svg>`;
    case "image":
      return `<svg class="cc-tl-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.8"/><circle cx="5.8" cy="6.2" r="1.1"/><path d="M2.6 11.2l3.1-3 2.4 2.2 2-1.8 3.3 3"/></svg>`;
    default:
      return `<svg class="cc-tl-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="2.2"/><path d="M8 2.8v1.6M8 11.6v1.6M2.8 8h1.6M11.6 8h1.6"/></svg>`;
  }
}

const stepVerbs = {
  bash: "运行命令", read: "查看文件", edit: "修改文件", search: "搜索", fetch: "读取网页", image: "图片", plan: "更新计划",
};
function renderClaudeStepRowHtml(tr, { inTimeline = false, rowKey = "" } = {}) {
  const inlineMediaHtml = Array.isArray(tr.media) && tr.media.length
    ? renderClaudeTraceMediaBlockHtml(tr.media, { variant: "inline" })
    : "";
  const bodyHtml = tr.kind === "plan" && Array.isArray(tr.planSteps) && tr.planSteps.length
    ? `<div class="cc-step-output is-plan"><span class="cc-elbow" aria-hidden="true">⎿</span>${renderTaskPlanChecklistHtml(tr.planSteps, { compact: true })}</div>`
    : `<div class="cc-step-output"><span class="cc-elbow" aria-hidden="true">⎿</span><pre class="cc-step-pre">${escapeHtml(tr.detail)}</pre></div>${inlineMediaHtml}`;
  const inner = `
    <details class="cc-step-item"${rowKey ? ` data-progress-key="${escapeHtml(rowKey)}"` : ""}>
      <summary>
        ${inTimeline ? "" : `<span class="cc-step-icon-wrap">${renderClaudeStepIconSvg(tr)}</span>`}
        <span class="cc-step-verb">${escapeHtml(stepVerbs[tr.kind] || tr.verb)}</span>
        ${tr.target ? `<span class="cc-step-target">${escapeHtml(tr.target)}</span>` : ""}
        ${tr.meta ? `<span class="cc-step-meta">${escapeHtml(tr.meta)}</span>` : ""}
        ${tr.isFail ? `<span class="cc-step-badge is-fail">失败</span>` : ""}
        ${renderClaudeChevronSvg()}
      </summary>
      ${bodyHtml}
    </details>
  `;
  if (!inTimeline) return inner;
  return `
    <div class="cc-tl-node is-step ${tr.status === "running" ? "is-running" : ""}">
      <div class="cc-tl-rail" aria-hidden="true">${renderClaudeStepIconSvg(tr)}</div>
      <div class="cc-tl-content">${inner}</div>
    </div>
  `;
}

function isDeferredThoughtsOnly(deferred) {
  const dc = deferred?.counts && typeof deferred.counts === "object" ? deferred.counts : null;
  if (!dc) return false;
  const actionTotal = (Number(dc.read) || 0) + (Number(dc.search) || 0) + (Number(dc.edit) || 0)
    + (Number(dc.bash) || 0) + (Number(dc.plan) || 0) + (Number(dc.image) || 0) + (Number(dc.tool) || 0);
  return actionTotal === 0 && (Number(dc.thinking) || 0) > 0;
}

function buildClaudeTraceSummary(traces, excludedMedia = null) {
  const list = Array.isArray(traces) ? traces : [];
  const stepItems = list.filter((x) => x.kind !== "thinking" && x.kind !== "update" && !(x.deferred && isDeferredThoughtsOnly(x.deferred)));
  const uniqueMedia = collectUniqueTraceVisualMedia(list, excludedMedia);
  let mediaImgCount = 0;
  let mediaVidCount = 0;
  for (const m of uniqueMedia) {
    if (m.kind === "video") mediaVidCount += 1;
    else if (m.kind === "image") mediaImgCount += 1;
  }
  if (!stepItems.length) {
    if (mediaImgCount || mediaVidCount) {
      return [mediaImgCount && `生成了 ${mediaImgCount} 张图片`, mediaVidCount && `生成了 ${mediaVidCount} 段视频`].filter(Boolean).join("，");
    }
    return list.some(tr => tr.kind === "update") ? "执行过程" : "思考过程";
  }
  const counts = { read: 0, search: 0, edit: 0, bash: 0, plan: 0, image: 0, tool: 0 };
  for (const s of stepItems) {
    if (s.deferred) {
      const dc = s.deferred.counts && typeof s.deferred.counts === "object" ? s.deferred.counts : null;
      if (dc) {
        for (const k of Object.keys(counts)) counts[k] += Number(dc[k]) || 0;
      } else {
        counts.bash += Number(s.deferred.count) || 0;
      }
    } else if (s.kind in counts) {
      counts[s.kind] += 1;
    } else {
      counts.tool += 1;
    }
  }
  const actionCount = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const clauses = [];
  if (counts.read) clauses.push(counts.read > 1 ? `查看了 ${counts.read} 个文件` : "查看了文件");
  if (counts.search) clauses.push(counts.search > 1 ? `搜索了 ${counts.search} 次` : "搜索了代码");
  if (counts.edit) clauses.push(counts.edit > 1 ? `修改了 ${counts.edit} 个文件` : "修改了文件");
  if (counts.bash) clauses.push(counts.bash > 1 ? `运行了 ${counts.bash} 条命令` : "运行了命令");

  if (!mediaImgCount && counts.image) clauses.push(counts.image > 1 ? `查看了 ${counts.image} 张画面` : "查看了画面");
  if (counts.plan) clauses.push("更新了任务计划");
  if (counts.tool) clauses.push(counts.tool > 1 ? `调用了 ${counts.tool} 个工具` : "调用了工具");
  const results = [];
  if (mediaImgCount) results.push(mediaImgCount > 1 ? `生成了 ${mediaImgCount} 张图片` : "生成了图片");
  if (mediaVidCount) results.push(mediaVidCount > 1 ? `生成了 ${mediaVidCount} 段视频` : "生成了视频");
  if (clauses.length + results.length > 2) {
    return [`执行了 ${actionCount} 项操作`, ...results].join("，");
  }
  return [...clauses, ...results].join("，");
}

function renderClaudeTimelineEntryHtml(tr, { index, rowKey, groupLength = 2 }) {
  if (tr.kind === "thinking" || tr.kind === "update") {
    const text = tr.kind === "update" ? tr.html : `<div class="cc-tl-thought-body">${escapeHtml(tr.detail)}</div>`;
    if (tr.kind === "thinking" && groupLength > 1 && tr.detail && (tr.detail.length > 96 || tr.detail.includes("\n"))) {
      return `<div class="cc-tl-node is-step">
        <div class="cc-tl-rail" aria-hidden="true"><span class="cc-tl-dot"></span></div>
        <div class="cc-tl-content"><details class="cc-step-item" data-progress-key="thought-${escapeHtml(String(rowKey || index))}">
          <summary><span class="cc-step-verb">思考摘要</span>${renderClaudeChevronSvg()}</summary>
          ${text}</details></div></div>`;
    }
    if (!tr.detail && !tr.html) return "";
    return `<div class="cc-tl-node is-thought">
      <div class="cc-tl-rail" aria-hidden="true"><span class="cc-tl-dot"></span></div>
      <div class="cc-tl-content">${text}</div></div>`;
  }
  return renderClaudeStepRowHtml(tr, { inTimeline: true, rowKey });
}

// Lazy trace pages are scoped to a single visit. Changing A → B → A must
// invalidate old promises even when both views have identical turn ids.
const tracePages = new Map();
function renderDeferredCommands(item, turnId, embedded = false, progressKey = "") {
  const count = Number(item.count);
  if (!turnId || !Number.isSafeInteger(count) || count < 3 || !item.key) return "";
  const key = escapeHtml(item.key);
  const data = `data-trace-key="${key}" data-turn-id="${escapeHtml(turnId)}" data-start="${Number(item.start)}" data-count="${count}"`;
  const slot = '<div class="cc-timeline" aria-live="polite"></div>';
  if (embedded) return `<div class="cc-command-page" ${data}>${slot}</div>`;
  const thoughtsOnly = isDeferredThoughtsOnly(item);
  const label = buildClaudeTraceSummary([{ kind: thoughtsOnly ? "thinking" : "deferred", deferred: item }]);
  return `<details class="${thoughtsOnly ? "cc-thinking" : "cc-trace-group"}" data-progress-key="${escapeHtml(progressKey)}" ${data}>
    <summary><span class="cc-trace-summary-text">${escapeHtml(label)}</span>${renderClaudeChevronSvg()}</summary>
    ${slot}</details>`;
}

async function loadTracePage(group, more = false) {
  const owner = group?.closest("details.cc-trace-group, details.cc-thinking");
  if (!owner?.open) return;
  const view = viewVersion;
  const id = state.activeThreadId;
  const { traceKey: key, turnId, start, count } = group.dataset;
  const body = group.querySelector(".cc-timeline");
  if (!id || !key || !body) return;
  let entry = tracePages.get(key);
  if (!entry) {
    entry = { rows: [], pending: null };
    tracePages.set(key, entry);
    if (tracePages.size > 32) tracePages.delete(tracePages.keys().next().value);
  }
  const current = () => view === viewVersion && id === state.activeThreadId && group.isConnected;
  const paint = (message = "") => {
    if (!current()) return;
    const left = Number(count) - entry.rows.length;
    const rows = entry.rows.map((row, index) => renderClaudeTimelineEntryHtml(row, {
      index,
      rowKey: key + ":" + index,
      groupLength: Number(count) || entry.rows.length,
    })).join("");
    const next = message || (left > 0 ? `继续查看（剩余 ${left} 步）` : "");
    const openRows = collectOpenDetailKeys(body);
    body.innerHTML = rows + (next ? `<button type="button" class="inline-retry-btn" data-load-steps
      ${entry.pending ? "disabled" : ""}>${escapeHtml(next)}</button>` : "");
    restoreOpenDetailKeys(body, openRows);
  };
  const offset = entry.rows.length;
  if (!entry.pending && offset && (!more || offset >= Number(count))) {
    paint();
    return;
  }
  if (!entry.pending) {
    const query = new URLSearchParams({ id, turnId, traceKey: key, start, count, offset: String(offset) });
    entry.pending = apiGet("/api/thread/turn?" + query).then(page => {
      if (view !== viewVersion || id !== state.activeThreadId) return;
      if (page.threadId !== id || page.turnId !== turnId || page.key !== key || page.offset !== offset ||
          page.count !== Number(count) || !Array.isArray(page.items) || !page.items.length ||
          page.items.length > 32 || offset + page.items.length > Number(count)) throw Error("执行记录已变化");
      const rows = page.items.map(item => buildTraceItem(item, id));
      if (rows.some(row => !row)) throw Error("读取执行记录失败");
      entry.rows.push(...rows);
    }).finally(() => { entry.pending = null; });
  }
  paint("正在读取步骤…");
  try {
    await entry.pending;
    paint();
  } catch (err) {
    paint("重新读取步骤");
    if (current()) showToast(err.message || "读取步骤失败");
  }
}

function renderClaudeTraceGroupHtml(list, progressKey, groups, excludedMedia) {
  if (!list.length) return "";
  if (list.length === 1 && list[0].deferred) return renderDeferredCommands(list[0].deferred, list[0].turnId, false, progressKey);
  const failed = list.some(tr => tr.isFail);
  const notes = list.some(tr => tr.kind === "update");
  const thoughtsOnly = list.every(tr => tr.kind === "thinking" || (tr.deferred && isDeferredThoughtsOnly(tr.deferred)));
  const label = buildClaudeTraceSummary(list, excludedMedia);
  groups.set(progressKey, list);
  return `<details class="${thoughtsOnly ? "cc-thinking" : "cc-trace-group"}${notes ? " progress-log" : ""}" data-local-trace data-progress-key="${escapeHtml(progressKey)}">
    <summary><span class="cc-trace-summary-text">${escapeHtml(label)}</span>${failed ? '<span class="cc-step-badge is-fail">有失败</span>' : ""}${renderClaudeChevronSvg()}</summary>
    <div class="cc-timeline"></div></details>`;
}

function paintTraceGroup(group, more = false) {
  if (!group?.open || !group.isConnected) return;
  const list = $("chatStream")?.__traceGroups?.get(group.dataset.progressKey);
  if (!list?.length) return;
  const body = group.querySelector(":scope > .cc-timeline");
  if (!body) return;
  // Limit the first expansion even for long Antigravity turns. Never fan
  // out dozens of requests for command pages behind a single disclosure.
  const limit = (group.__traceLimit || 32) + (more ? 32 : 0);
  const visible = list.slice(0, limit);
  const nodesHtml = visible.map((tr, index) => {
    if (tr.deferred) return renderDeferredCommands(tr.deferred, tr.turnId, true);
    return renderClaudeTimelineEntryHtml(tr, {
      index,
      rowKey: "local-" + index,
      groupLength: list.length,
    });
  }).join("");
  const left = list.length - visible.length;
  const end = left > 0 ? `<button type="button" class="inline-retry-btn" data-more-activity>继续查看（剩余 ${left} 项）</button>` : "";
  const html = nodesHtml + end;
  if (body.__traceHtml === html) return;
  const open = collectOpenDetailKeys(body);
  // Reuse fetched rows, expanded steps and pending requests when more
  // activity arrives at the bottom of the same timeline.
  const pages = new Map(Array.from(body.querySelectorAll(".cc-command-page"), el => [el.dataset.traceKey, el]));
  body.innerHTML = html;
  body.__traceHtml = html;
  group.__traceLimit = limit;
  let requested = false;
  for (const slot of body.querySelectorAll(".cc-command-page")) {
    const retained = pages.get(slot.dataset.traceKey);
    if (retained) {
      slot.replaceWith(retained);
    } else if (!requested) {
      void loadTracePage(slot);
      requested = true;
    } else {
      slot.querySelector(".cc-timeline").innerHTML = `<button type="button" class="inline-retry-btn" data-load-steps>查看 ${Number(slot.dataset.count)} 条命令</button>`;
    }
  }
  restoreOpenDetailKeys(body, open);
  hydrateAttachmentCards(body);
}

function renderClaudeThinkingHtml(text, { isLive = false, label = "思考过程", media = [] } = {}) {
  const inlineMediaHtml = Array.isArray(media) && media.length
    ? renderClaudeTraceMediaBlockHtml(media, { variant: "inline" })
    : "";
  return `
    <details class="cc-thinking ${isLive ? "is-live" : ""}">
      <summary>
        <span class="cc-think-label">${escapeHtml(label)}</span>
        ${renderClaudeChevronSvg()}
      </summary>
      ${text ? `<div class="cc-thinking-body">${escapeHtml(text)}</div>` : ""}
      ${inlineMediaHtml}
    </details>
  `;
}

function threadPendingCount(thread) {
  const fromSse = state.pendingRequests.filter((r) => r.threadId === thread.id).length;
  return Math.max(fromSse, Number(thread.blockingPendingCount || 0), Number(thread.pendingCount || 0));
}

function isThreadRunning(thread) {
  if (!thread) return false;
  if (state.livePhaseByThread.has(thread.id)) return true;
  if (typeof thread.live === "boolean") return thread.live;
  const turns = Array.isArray(thread.turns) ? thread.turns : [];
  if (turns.length && turns[turns.length - 1]?.status === "inProgress") return true;
  return false;
}

function setConnDot(status) {
  const dot = $("connDot");
  if (!dot) return;
  dot.classList.toggle("is-online", status === "online");
  dot.classList.toggle("is-error", status === "error");
  const label = status === "online" ? "已连接" : status === "error" ? "已断开" : "重连中";
  const link = $("connectBtn");
  link.title = "工作电脑 · " + label;
  link.setAttribute("aria-label", link.title + "，设备与连接");
  if (!$("connSheetBackdrop").hidden) renderConnection();
}

function persistThreadList() {
  try {
    localStorage.setItem(THREADS_CACHE_KEY, JSON.stringify([...state.threads].sort(compareFollowOrder).slice(0, 60)));
  } catch {}
}

function applyThreadTitle(threadId, name) {
  if (!threadTitles.record(threadId, name)) return;
  const summary = state.threads.find((t) => t.id === threadId) || state.archivedThreads.find((t) => t.id === threadId);
  const cached = state.threadCache.get(threadId)?.data;
  const update = (thread) => thread?.id === threadId && threadTitles.apply(thread, 0);
  update(cached?.thread || cached);
  if (update(summary)) {
    persistThreadList();
    renderThreadList();
  }
  if (update(state.activeThread)) renderChatHeader();
  // Keep the original age of the snapshot. A title change does not refresh turns.
  try {
    const snapshots = readPersistedThreadSnapMap();
    if (update(snapshots[threadId]?.data?.thread)) {
      sessionStorage.setItem(THREAD_SNAP_STORAGE_KEY, JSON.stringify(snapshots));
    }
  } catch {}
}

async function saveThreadTitle(threadId, name) {
  const since = threadTitles.version();
  const reply = await apiPost("/api/thread/name", { threadId, name, source: "user" });
  if (!reply?.ok || reply.skipped || reply.threadId !== threadId || !reply.name?.trim()) {
    throw new Error("没有收到改名确认，请重试");
  }
  // The push normally precedes the HTTP response. Never roll back a newer edit.
  if (!threadTitles.changed(threadId, since)) applyThreadTitle(threadId, reply.name);
  else scheduleRefreshThreads(120);
}

const recentRestoreKey = "cantor-archive-restored-v1" + connectionBase;
const recentRestores = new Map();
let olderConversations = [];
let restoredIndexLoaded = false;
try {
  for (const [id, at] of JSON.parse(localStorage.getItem(recentRestoreKey) || "[]")) {
    if (typeof id === "string" && Number.isFinite(at) && Date.now() - at < idleArchiveMs) recentRestores.set(id, at);
  }
} catch {}

function rememberRestore(id) {
  const now = Date.now();
  for (const [key, at] of recentRestores) if (now - at >= idleArchiveMs) recentRestores.delete(key);
  recentRestores.set(id, now);
  try { localStorage.setItem(recentRestoreKey, JSON.stringify([...recentRestores])); } catch {}
}

function autoArchived(t, now = Date.now()) {
  return isIdleConversation(t, now, recentRestores.get(t.id)) && canArchive(t) &&
    !chatDrafts.has(t.id) && !heldDrafts.has(t.id) && state.lockConflict?.threadId !== t.id;
}

function conversationList(archived) {
  const now = Date.now();
  if (!archived) return state.threads.filter(t => !autoArchived(t, now));
  const all = new Map(olderConversations.map(t => [t.id, t]));
  for (const t of state.threads) {
    const indexed = all.get(t.id);
    if (!indexed || isThreadRunning(t) || Number(t.updatedAt) >= Number(indexed.updatedAt)) all.set(t.id, t);
  }
  const result = new Map(state.archivedThreads.map(t => [t.id, t]));
  for (const t of all.values()) {
    if (!result.has(t.id) && autoArchived(t, now)) {
      result.set(t.id, { ...t, archived: true, autoArchived: true });
    }
  }
  return [...result.values()];
}

function findConversation(id) {
  return (state.activeThread?.id === id && state.activeThread)
    || state.threads.find((t) => t.id === id)
    || state.archivedThreads.find((t) => t.id === id)
    || olderConversations.find((t) => t.id === id);
}

function canArchive(t) {
  return Boolean(t?.id && !isThreadRunning(t) && !threadPendingCount(t) && !Number(t.queuedCount) &&
    !chatSends.has(t.id) && !state.pendingUserMessages.get(t.id)?.length &&
    (state.activeThreadId !== t.id || (!state.loadingThreadId && !state.queuedTurns.length)));
}

let listRevision = 0;
let archiveRequest = 0;
const flagVersions = new Map();
const threadFlagKeys = ["pinned", "archived", "followUp", "followUpNote", "followUpUpdatedAt"];

function copyThreadFlags(to, from) {
  if (!from || to?.id !== from.id) return;
  for (const key of threadFlagKeys) if (from[key] !== undefined) to[key] = from[key];
}

function applyThreadFlags(id, prefs) {
  if (!id || !prefs) return;
  const patch = {};
  for (const key of ["pinned", "archived", "followUp"]) {
    if (typeof prefs[key] === "boolean") patch[key] = prefs[key];
  }
  if (typeof prefs.followUpNote === "string") patch.followUpNote = prefs.followUpNote;
  if (Number.isFinite(prefs.followUpUpdatedAt)) patch.followUpUpdatedAt = prefs.followUpUpdatedAt;
  if (!Object.keys(patch).length) return;

  const row = state.threads.find((t) => t.id === id) || state.archivedThreads.find((t) => t.id === id);
  const cached = state.threadCache.get(id)?.data;
  const targets = [row, state.activeThread, cached?.thread || cached].filter((t) => t?.id === id);
  if (!targets.some((t) => Object.keys(patch).some((key) => t[key] !== patch[key]))) return;
  if (targets.some(t => isFollowing(t) && !isFollowing({ ...t, ...patch }))) rememberRestore(id);
  flagVersions.set(id, ++listRevision);
  for (const target of targets) Object.assign(target, patch);
  if (patch.archived !== undefined) {
    state.threads = state.threads.filter((t) => t.id !== id);
    state.archivedThreads = state.archivedThreads.filter((t) => t.id !== id);
    if (row && (patch.archived || isHomeConversation(row))) (patch.archived ? state.archivedThreads : state.threads).push(row);
  }
  persistThreadList();
  try {
    const snapshots = readPersistedThreadSnapMap();
    const snap = snapshots[id]?.data?.thread;
    if (snap?.id === id) {
      Object.assign(snap, patch);
      sessionStorage.setItem(THREAD_SNAP_STORAGE_KEY, JSON.stringify(snapshots));
    }
  } catch {}
  if (state.activeThread?.id === id) renderChatHeader();
  renderThreadList();
}

async function changeConversation(threadId, action, enabled) {
  if (action === "name") {
    await saveThreadTitle(threadId, enabled);
    rememberRestore(threadId);
    renderThreadList();
    return "会话已重命名";
  }
  const before = flagVersions.get(threadId);
  let result, message;
  if (action === "follow") {
    result = await saveFollow((route, body) => apiPost("/api/thread/" + route, body),
      threadId, findConversation(threadId), { followUp: enabled, autoSummarize: false });
    message = enabled ? "已标为待跟进" : "已取消待跟进";
  } else if (action === "archive") {
    const autoRow = findConversation(threadId);
    if (!enabled && autoRow && !autoRow.archived && !state.archivedThreads.some(t => t.id === threadId)) {
      // This is a view-only archive. Do not send an unarchive to an engine
      // which never archived this thread.
      rememberRestore(threadId);
      if (!state.threads.some(t => t.id === threadId)) state.threads.push(autoRow);
      persistThreadList();
      renderThreadList();
      return "已恢复到会话列表";
    }
    if (enabled) {
      const active = await apiGet("/api/thread/activity?id=" + encodeURIComponent(threadId));
      if (active?.live !== false || active.pendingCount || active.queuedCount || active.queuedTurns?.length ||
          !canArchive(findConversation(threadId))) {
        throw new Error("会话状态已变化，请确认任务已结束且没有待处理消息");
      }
    }
    result = await apiPost(enabled ? "/api/thread/archive" : "/api/thread/unarchive",
      { threadId, archived: enabled, onlyIfIdle: true });
    message = enabled ? "已归档，可从「已归档」恢复" : "已恢复到会话列表";
  }
  const key = { follow: "followUp", archive: "archived" }[action];
  if (!result?.ok || result.threadId !== threadId || result[key] !== enabled) {
    throw new Error("没有收到操作确认，请刷新后核对");
  }
  if (action !== "archive" || !enabled) rememberRestore(threadId);
  const current = findConversation(threadId);
  if (before === flagVersions.get(threadId) || current?.[key] === enabled) applyThreadFlags(threadId, result);
  else if (state.showArchived) void readArchivedThreads();
  scheduleRefreshThreads(160);
  return message;
}

async function readArchivedThreads() {
  const request = ++archiveRequest;
  const version = listRevision;
  const titleVersion = threadTitles.version();
  state.archiveError = "";
  state.archiveLoading = true;
  renderThreadList();
  try {
    const history = await readConversationIndex(apiGet, () => archiveRequest !== request || !state.showArchived);
    if (archiveRequest !== request || !state.showArchived) return;
    if (version !== listRevision) return void readArchivedThreads();
    olderConversations = [];
    state.archivedThreads = [];
    for (const t of history) {
      if (!isHomeConversation(t)) continue;
      threadTitles.apply(t, titleVersion);
      desktopSessions.apply(t);
      (t.archived ? state.archivedThreads : olderConversations).push(t);
    }
  } catch {
    if (archiveRequest === request) state.archiveError = "无法读取已归档的会话";
  } finally {
    if (archiveRequest === request) {
      state.archiveLoading = false;
      renderThreadList();
    }
  }
}

function setArchiveView(value) {
  $("focusToggle").hidden = Boolean(value);
  if (state.showArchived === value) return;
  state.showArchived = value;
  $("conversationHeading").textContent = value ? "已归档" : "Cantor";
  $("homeView").classList.toggle("archive-view", value);
  motion?.shift($("threadListRoot"), value ? 1 : -1);
  $("archiveBack").hidden = !value;
  $("threadQuery").value = "";
  $("homeSearch").hidden = true;
  $("archiveViewBtn").setAttribute("aria-pressed", String(value));
  $("archiveViewBtn").setAttribute("aria-label", value ? "返回会话" : "已归档");
  $("archiveViewLabel").textContent = value ? "返回" : "已归档";
  $("archiveViewBtn").title = value ? "返回会话" : "已归档";
  if (value || focusDesk?.onBoard()) $("homeSessions").removeAttribute("aria-current");
  else $("homeSessions").setAttribute("aria-current", "page");
  $("threadListScroll").scrollTop = 0;
  if (value) void readArchivedThreads();
  else {
    archiveRequest++;
    renderThreadList();
    scheduleRefreshThreads(40);
  }
}


const groupPrefsKey = "cantor-home-groups-v1" + connectionBase;
let groupMode = "workspace";
let projectAliases = {};
const workspaceFolds = new Map();
const expandedHistory = new Set();
const searchFolds = new Set();
try {
  const saved = JSON.parse(localStorage.getItem(groupPrefsKey) || "{}");
  if (saved?.mode === "status") groupMode = "status";
  if (Array.isArray(saved?.folds)) {
    for (const pair of saved.folds) {
      if (Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "boolean") workspaceFolds.set(...pair.slice(0, 2));
    }
  }
} catch {}

function saveGroupPrefs() {
  try {
    localStorage.setItem(groupPrefsKey, JSON.stringify({mode: groupMode, folds: [...workspaceFolds].slice(-256)}));
  } catch {}
}

function redrawWorkspace(button) {
  const key = button.dataset.workspace;
  const y = button.getBoundingClientRect().top;
  const list = $("threadListScroll");
  renderThreadList();
  const next = Array.from(list.querySelectorAll("[data-workspace]")).find(el => el.dataset.workspace === key);
  if (next) {
    list.scrollTop += next.getBoundingClientRect().top - y;
    next.focus({ preventScroll: true });
    motion?.unfold(next);
  }
}

const collapsedGroups = new Set();
const mutedKey = "cantor-phone-muted-v1" + connectionBase;
const mutedThreads = new Set();
try {
  const saved = JSON.parse(localStorage.getItem(mutedKey) || "[]");
  if (Array.isArray(saved)) saved.filter(id => typeof id === "string").forEach(id => mutedThreads.add(id));
} catch {}

function homeTime(t, group) {
  const start = group.key === "running" && (state.liveStartedAtByThread.get(t.id) || Number(t.startedAt) * 1000);
  if (start && start <= Date.now()) return `<span class="thread-time" data-start="${start}">${formatElapsedCompact(Date.now() - start)}</span>`;
  return `<span class="thread-time">${escapeHtml(formatRelativeTime(t.updatedAt))}</span>`;
}

let actionScope = "";
let workspaceBeforeEdit = "";
function closeActionSheet() {
  if ($("actionBackdrop").hidden) return;
  if (!$("workspaceActions").hidden) {
    $("newCwdInput").value = workspaceBeforeEdit;
    syncWorkspaceLabel();
  }
  $("actionBackdrop").hidden = true;
  actionScope = "";
}

function actionSheet(page, title, scope = "") {
  actionScope = scope;
  $("actionTitle").textContent = title;
  for (const id of ["home", "session", "attachment", "workspace"]) {
    $(id + "Actions").hidden = id !== page;
  }
  $("actionBackdrop").hidden = false;
  $("actionBackdrop").querySelector(".sheet-panel").scrollTop = 0;
  $("closeAction").focus({ preventScroll: true });
}

function themeToggle() {
  const dark = document.documentElement.dataset.theme === "dark";
  return icon(dark ? "sun" : "moon") + (dark ? "切换到浅色" : "切换到深色");
}

function flipTheme() {
  state.skin.mode = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applySkin();
  saveSkin();
}

function openHomeActions() {
  $("groupView").hidden = state.showArchived;
  for (const btn of $("groupView").querySelectorAll("[data-group-mode]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.groupMode === groupMode));
  }
  $("archiveStat").textContent = state.showArchived ? "" : "闲置 3 天自动归档";
  $("quotaStat").textContent = $("quotaAlertDot").hidden ? "" : "有提醒";
  $("noticeStat").textContent = state.unreadNoticeCount ? "有未读提醒" : "";
  $("connectionStat").textContent = state.sseConnected ? "已连接" : "正在重连";
  $("themeStat").textContent = document.documentElement.dataset.theme === "dark" ? "深色" : "浅色";
  $("homeActions").querySelector('[data-go="theme"]').innerHTML = themeToggle();
  actionSheet("home", "常用操作");
}

function openSessionActions(scope) {
  const ctx = controlContext(scope);
  if (!ctx) return;
  const { cwd } = ctx;
  const row = (symbol, name, detail, action) =>
    `<button type="button" ${action}>${icon(symbol)}${name}<small>${escapeHtml(detail)}</small>${icon("right", 15)}</button>`;
  // A thread is bound to its working directory. Only a new conversation
  // can change it. Never offer to silently move an existing engine session.
  const path = scope === "chat"
    ? `<div class="bound-dir">${icon("folder")}<span>工作区<small>${escapeHtml(cwd || "默认工作区")}</small></span></div>`
    : row("folder", "工作区", shortDirName(cwd) || "默认工作区", 'data-go="workspace"');
  const permission = scope === "chat"
    ? row("shield", "执行权限", permissionName[ctx.permission], 'data-pick-mode="chat-perm" aria-haspopup="dialog"')
    : "";
  $("sessionActions").innerHTML = path + "<hr>" + permission +
    row("bell", "通知偏好", state.notifyPrefs.enabled ? "已开启" : "已关闭", 'data-go="preferences"') +
    row("palette", "外观与配色", "", 'data-go="skin"') +
    '<button type="button" data-go="done" class="primary-full-btn">完成</button>';
  actionSheet("session", "会话设置", scope);
  syncPermissionButtons(ctx);
}

function syncWorkspaceLabel() {
  const cwd = $("newCwdInput").value.trim();
  $("newWorkspaceLabel").textContent = shortDirName(cwd) || "默认工作区";
  $("chooseWorkspace").title = cwd || "选择工作区";
}

function openWorkspace() {
  renderRecentDirChips();
  workspaceBeforeEdit = $("newCwdInput").value;
  $("createWsBox").hidden = true;
  actionSheet("workspace", "选择工作区", "new");
}

function chooseWorkspace(path) {
  workspaceBeforeEdit = path.trim();
  $("newCwdInput").value = workspaceBeforeEdit;
  closeActionSheet();
}

// Use separate single-shot inputs so capture never affects the gallery
// or the multi-file picker. A delayed result belongs only to its origin.
const preparedPhotos = new WeakMap();

// Give the chat a paint opportunity before a large decode, FileReader or
// JSON serialization. A backgrounded WebView may suspend animation frames.
function afterChatPaint() {
  if (document.hidden || typeof requestAnimationFrame !== "function") return Promise.resolve();
  return new Promise(resolve => {
    let raf;
    const fallback = setTimeout(finish, 80);
    function finish() {
      clearTimeout(fallback);
      cancelAnimationFrame(raf);
      resolve();
    }
    raf = requestAnimationFrame(() => { raf = requestAnimationFrame(finish); });
  });
}

function prepareSelectedPhoto(file) {
  if (preparedPhotos.has(file)) return preparedPhotos.get(file);
  const pending = afterChatPaint().then(() => compressImageToBlob(file)).catch(() => null);
  preparedPhotos.set(file, pending);
  return pending;
}

function takePhoto(scope) {
  if (scope !== "new" && scope !== "chat") return;
  const bridge = window.HarmonyBridge;
  if (bridge && typeof bridge.getActiveLabel === "function" && typeof bridge.supportsCameraCapture !== "function") {
    showToast("直接拍照请更新到 1.2.1，当前可从「照片」选择。", 4200);
    return;
  }
  if (getAttachList(scope).length >= 10) return showToast("最多同时添加 10 个附件");
  const field = $(scope + "CameraInput");
  const thread = state.activeThreadId;
  const view = viewVersion;
  const task = newTaskVersion;
  field.value = "";
  field.onchange = () => {
    const photo = field.files?.[0];
    field.value = "";
    field.onchange = null;
    if (!photo) return;
    if (view !== viewVersion || (scope === "chat"
      ? !thread || thread !== state.activeThreadId || $("chatView").hidden
      : task !== newTaskVersion || $("newSheetBackdrop").hidden)) {
      return showToast("会话已切换，未添加这张照片");
    }
    if (!photo.size || !(/^image\//i.test(photo.type) || /\.(jpe?g|png|heic|webp)$/i.test(photo.name))) {
      return showToast("没有读到有效照片，请重新拍摄");
    }
    void addAttachments(scope, [photo], { camera: true });
  };
  field.oncancel = () => { field.onchange = null; };
  try { field.click(); }
  catch {
    field.onchange = null;
    showToast("无法打开相机，请从「照片」选择");
  }
}

function openAttachments(scope) {
  $("chatWechatImportChip").hidden = scope !== "chat";
  $("newWechatImportBtn").hidden = scope !== "new";
  actionSheet("attachment", "添加到对话", scope);
}

function syncPermissionButtons(ctx) {
  if (!actionScope || (ctx && ctx.scope !== actionScope)) return;
  const saving = ctx && preferenceSaves.has(ctx.threadId);
  for (const button of $("actionBackdrop").querySelectorAll('[data-pick-mode$="-perm"]')) {
    if (button.closest("[hidden]")) continue;
    button.disabled = !ctx || saving;
    button.querySelector("small").textContent = saving ? "保存中…" : ctx ? permissionName[ctx.permission] : "读取中…";
  }
}

async function pasteIntoComposer(scope) {
  const input = $(scope === "chat" ? "promptInput" : "newPromptInput");
  const initial = input.value;
  const currentView = viewVersion;
  const version = newTaskVersion;
  const start = input.selectionStart, end = input.selectionEnd;
  input.focus({ preventScroll: true });
  try {
    const value = await holdLineFor(navigator.clipboard.readText());
    if (initial !== input.value || currentView !== viewVersion || version !== newTaskVersion || !input.getClientRects().length) return;
    if (!value) return showToast("剪贴板中没有文字");
    input.setRangeText(value, start, end, "end");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  } catch {
    showToast("请长按输入框粘贴文字");
  }
}

function bindDuskActions(menu) {
  renderIcons(document);
  bindComposerSizing();
  $("homeMenuBtn").onclick = openHomeActions;
  const scrollHome = () => {
    const board = $("focusBoard");
    const list = board.hidden || state.showArchived ? $("threadListScroll") : board;
    const calm = document.documentElement.dataset.motion === "reduce" || matchMedia("(prefers-reduced-motion: reduce)").matches;
    list.scrollTo({ top: 0, behavior: calm ? "instant" : "smooth" });
    if (list !== board && !state.showArchived && !$("threadListRoot").children.length) {
      void refreshThreads({ silent: true });
    }
  };
  $("listStart").onclick = scrollHome;
  $("homeSessions").onclick = () => {
    if (!$("homeSearch").hidden) $("cancelSearch").click();
    if (focusDesk?.onBoard()) $("focusSwitch").click();
    if (state.filter !== "all") document.querySelector('#homeView [data-filter="all"]').click();
    if (state.showArchived) $("archiveBack").click();
    else scrollHome();
  };
  $("archiveBack").onclick = () => $("archiveViewBtn").click();
  $("searchBtn").onclick = () => {
    $("homeSearch").hidden = false;
    $("threadQuery").focus();
  };
  $("threadQuery").oninput = () => {
    searchFolds.clear();
    $("threadListScroll").scrollTop = 0;
    renderThreadList();
  };
  $("cancelSearch").onclick = () => {
    $("homeSearch").hidden = true;
    $("threadQuery").value = "";
    renderThreadList();
  };
  $("threadListRoot").addEventListener("click", e => {
    const folder = e.target.closest("[data-workspace]");
    if (folder) {
      const key = folder.dataset.workspace;
      const collapse = folder.getAttribute("aria-expanded") === "true";
      if ($("threadQuery").value.trim()) {
        if (collapse) searchFolds.add(key);
        else searchFolds.delete(key);
      } else {
        workspaceFolds.delete(key);
        workspaceFolds.set(key, collapse);
        if (collapse) expandedHistory.delete(key);
        saveGroupPrefs();
      }
      redrawWorkspace(folder);
      return;
    }
    const more = e.target.closest("[data-history-for]");
    if (more) {
      const key = more.dataset.historyFor;
      const before = more.closest("section").querySelectorAll("[data-open-thread]").length;
      const list = $("threadListScroll");
      const top = list.scrollTop;
      expandedHistory.add(key);
      renderThreadList();
      list.scrollTop = top;
      const header = Array.from(list.querySelectorAll("[data-workspace]")).find(el => el.dataset.workspace === key);
      header?.closest("section").querySelectorAll("[data-open-thread]")[before]?.focus({ preventScroll: true });
      return;
    }
    const button = e.target.closest("[data-collapse]");
    if (!button) return;
    const key = button.dataset.collapse;
    const close = button.getAttribute("aria-expanded") === "true";
    if (close) collapsedGroups.add(key);
    else collapsedGroups.delete(key);
    button.setAttribute("aria-expanded", String(!close));
    button.closest("section").querySelector(".group-card").hidden = close;
    motion?.unfold(button);
  });
  $("closeAction").onclick = closeActionSheet;
  $("actionBackdrop").addEventListener("click", e => {
    if (e.target === $("actionBackdrop")) return closeActionSheet();
    const btn = e.target.closest("button");
    if (!btn || btn.dataset.pickMode) return;
    const scope = actionScope;
    if (btn.dataset.groupMode) {
      groupMode = btn.dataset.groupMode;
      saveGroupPrefs();
      closeActionSheet();
      $("threadListScroll").scrollTop = 0;
      renderThreadList();
      return;
    }
    const go = btn.dataset.go;
    if (btn.closest("#homeActions") || btn.closest("#attachmentActions") || go) closeActionSheet();
    if (go === "theme") flipTheme();
    if (go === "connection") openConnSheet();
    if (go === "skin") openSkinSheet();
    if (go === "preferences") showNotifyPage("settings");
    if (go === "workspace") openWorkspace();
    if (btn.id === "takePhoto") return takePhoto(scope);
    if (btn.hasAttribute("data-file-kind") && scope) {
      const fileInput = $(scope + "AttachInput");
      fileInput.value = "";
      fileInput.accept = btn.dataset.fileKind;
      fileInput.click();
    }
    if (btn.id === "pasteText" && scope) void pasteIntoComposer(scope);
  });
  $("chooseWorkspace").onclick = openWorkspace;
  $("applyWorkspace").onclick = () => chooseWorkspace($("newCwdInput").value);
  $("newCwdInput").onkeydown = e => {
    if (!e.isComposing && e.key === "Enter") $("applyWorkspace").click();
  };
  $("newSettingsBtn").onclick = () => openSessionActions("new");
  $("newPromptInput").oninput = e => { resizeTextarea(e.target); syncNewSend(); };
  $("chatMore").onclick = () => $("activeThreadMenu").click();
  $("skinBack").onclick = closeSkinSheet;
  $("newAttachBtn").onclick = () => openAttachments("new");
  $("chatAttachBtn").onclick = () => openAttachments("chat");
  let selectedId = "";
  function openMenu(t) {
    if (!t || $("threadDialog").open) return;
    if (autoArchived(t)) t = { ...t, archived: true, autoArchived: true };
    selectedId = t.id;
    const current = t.id === state.activeThreadId;
    const key = t.archived ? "archive" : threadPendingCount(t) ? "waiting" :
      isThreadRunning(t) ? "running" : t.queuedCount ? "queued" : "";
    const last = t.lastTurnStatus || t.turns?.at(-1)?.status;
    const signal = threadSignal(t, key || (["cancelled", "canceled", "failed", "interrupted"].includes(last) ? "paused" : "done"));
    const note = isFollowing(t) ? homeNote(t.followUpNote) : null;
    const status = t.autoArchived ? "闲置 3 天自动归档" : t.archived ? "已归档"
      : [signal?.label, isFollowing(t) && "待跟进", note?.repair && "待修复"].filter(Boolean).join(" · ") || "已完成";
    $("threadOverview").innerHTML = `<div>${brandIconHtml(t.provider, "is-sm")}
      ${escapeHtml([providerName(t.provider), shortDirName(t.cwd)].filter(Boolean).join(" · "))}</div>
      <small>${status}　${escapeHtml(formatRelativeTime(t.updatedAt))}</small>`;
    const choices = $("threadChoices");
    choices.querySelector('[data-thread-action="theme"]').innerHTML = themeToggle();
    choices.querySelector('[data-thread-action="notifications"] small').textContent =
      mutedThreads.has(t.id) ? "本机静音" : "跟随全局设置";
    choices.querySelector('[data-thread-action="settings"] small').textContent = current ? "" : "打开会话";
    menu.open(t);
  }
  $("threadChoices").addEventListener("click", e => {
    const btn = e.target.closest("[data-thread-action]");
    if (!btn || !selectedId) return;
    const action = btn.dataset.threadAction;
    const id = selectedId;
    if (action === "notifications") {
      if (mutedThreads.has(id)) mutedThreads.delete(id);
      else mutedThreads.add(id);
      try { localStorage.setItem(mutedKey, JSON.stringify([...mutedThreads])); } catch {
        showToast("本次已调整，未能保存到手机");
      }
      btn.querySelector("small").textContent = mutedThreads.has(id) ? "本机静音" : "跟随全局设置";
      return;
    }
    const next = async () => {
      if (action === "settings") {
        if (state.activeThreadId !== id) await openThread(id);
        if (state.activeThread?.id === id) openSessionActions("chat");
      } else if (action === "notices") openNotifySheet();
      else if (action === "theme") flipTheme();
    };
    if (history.state?.modal === "threadMenu") window.addEventListener("popstate", next, { once: true });
    else void next();
    menu.close();
  });
  return openMenu;
}

function threadSignal(thread, key) {
  const count = key === "waiting" ? threadPendingCount(thread) : 0;
  const request = count === 1 && state.pendingRequests.find(r => r.threadId === thread.id);
  return homeSignal(thread, key, count, request?.kind);
}

// Set the phase before the first paint of newly mounted marks. A CSS
// animation alone handles every subsequent frame, even during scrolling.
function syncRunningIcons(root) {
  if (!root.querySelector(".cc-spin")) return;
  for (const turn of root.getAnimations?.({ subtree: true }) || []) {
    if (turn.animationName === "cc-satin-turn" && turn.playState === "running" && turn.startTime !== 0) {
      turn.startTime = 0;
    }
  }
}

function renderThreadList() {
  const root = $("threadListRoot");
  if (!root || $("homeView")?.hidden) return;
  focusDesk?.refresh();
  const archived = state.showArchived;
  const source = conversationList(archived);
  const query = $("threadQuery").value.trim();
  const workspaceMode = !archived && groupMode === "workspace";
  root.classList.toggle("by-workspace", workspaceMode);
  const filtered = source.filter((t) => (archived || ALLOWED_PROVIDERS.has(t.provider) || recentRestores.has(t.id)) && isHomeConversation(t) && (!query || matchesThread(t, query) || matchesThread({ name: projectAliases[t.cwd]?.alias }, query)) &&
    (state.filter === "all" || t.provider === state.filter));
  const groups = groupConversations(filtered, { pending: threadPendingCount, running: isThreadRunning, archived });
  if (archived && state.archiveError) {
    root.innerHTML = `<div class="empty-state is-error">${escapeHtml(state.archiveError)}
      <button class="inline-retry-btn" type="button" data-retry-archive>重新加载</button></div>`;
    return;
  }
  if (!groups.length) {
    root.innerHTML = query ? '<div class="empty-state">未找到匹配的会话</div>' : archived
      ? `<div class="empty-state">${state.archiveLoading ? "正在读取已归档会话…" : "还没有已归档的会话"}</div>`
      : `<div class="empty-state">暂无相关会话<br />点击「新会话」开始一次对话</div>`;
    return;
  }

  const renderRow = (t, group) => {
    const title = String(t.name || t.title || "未命名会话").trim();
    const dir = shortDirName(t.cwd);
    const following = isFollowing(t);
    const note = homeNote(following ? t.followUpNote : "");
    const signal = threadSignal(t, group.key);
    const subline = note.text;
    // When grouping by status, keep the time except when the specific
    // action or failure would be lost behind a general heading.
    const showSignal = signal && (workspaceMode || ["waiting", "paused", "follow"].includes(group.key));
    const rowMeta = showSignal
      ? `<span class="folder-state is-${group.key}" aria-hidden="true" title="${escapeHtml(signal.label)}">${icon(signal.icon, 16)}${signal.count || ""}</span>`
      : homeTime(t, group);
    const rowDescription = [providerName(t.provider), workspaceMode ? "" : dir,
      signal?.label || (group.key !== "follow" && group.label), following && "待跟进", note.repair && "待修复"]
      .filter(Boolean).join(" · ");
    return `
      <div class="thread-entry cc-row-${group.key}">
        <button type="button" class="thread-row" data-open-thread="${escapeHtml(t.id)}">
          ${brandIconHtml(t.provider, "list-engine")}
          <span class="thread-body">
            <span class="thread-top">
              ${following ? `<span class="thread-pin" aria-hidden="true" title="待跟进">${icon("pin", 14)}</span>` : ""}
              ${note.repair && signal?.icon !== "repair" ? `<span class="thread-repair" aria-hidden="true" title="待修复">${icon("repair", 15)}</span>` : ""}
              <span class="thread-title">${escapeHtml(title)}</span>
              ${rowMeta}
            </span>
            ${subline ? `<span class="thread-sub"><span class="thread-snippet">${escapeHtml(subline)}</span></span>` : ""}
            <span class="thread-indicator visually-hidden is-${group.key}">${escapeHtml(rowDescription)}</span>
          </span>
        </button>
        <button type="button" class="thread-more" data-thread-menu="${escapeHtml(t.id)}" title="会话操作" aria-haspopup="dialog" aria-label="会话操作 · ${escapeHtml(title)}">${icon("more", 18)}</button>
      </div>`;
  };

  if (workspaceMode) {
    const projects = groupByWorkspace(groups, projectAliases);
    root.innerHTML = projects.map((project, index) => {
      const { key, name, rows, running, waiting } = project;
      const collapsed = query ? searchFolds.has(key) :
        workspaceFolds.get(key) ?? !(index === 0 || running || waiting);
      const visible = collapsed ? [] : workspaceRows(rows, !!query || expandedHistory.has(key));
      const remainder = rows.length - visible.length;
      const actionLabel = collapsed && waiting ? `<span class="folder-count waiting" role="img" title="待处理" aria-label="待处理 ${waiting}">${icon("approval", 15)}${waiting}</span>` : "";
      const followLabel = collapsed && project.following
        ? `<span class="folder-count waiting" role="img" title="待跟进" aria-label="待跟进 ${project.following}">${icon("pin", 14)}${project.following}</span>` : "";
      const runningLabel = collapsed && running ? `<span class="folder-count running" role="img" title="运行中" aria-label="运行中 ${running}">${icon("executing", 16)}${running}</span>` : "";
      return `<section class="group-block workspace-group" aria-label="${escapeHtml(name)}">
        <h2 class="group-label"><button type="button" data-workspace="${escapeHtml(key)}" aria-expanded="${!collapsed}">
          ${icon("folder", 19)}<strong>${escapeHtml(name)}</strong><span class="folder-total">${rows.length}</span>
          <span class="folder-flags">${actionLabel}${runningLabel}${followLabel}</span>${icon("down", 15)}
        </button></h2>
        ${collapsed ? "" : `<div class="group-card">
          ${visible.map(row => renderRow(row.thread, row)).join("")}
          ${remainder ? `<button type="button" class="workspace-more" data-history-for="${escapeHtml(key)}">显示其余 ${remainder} 个会话${icon("down", 13)}</button>` : ""}
        </div>`}
      </section>`;
    }).join("");
  } else {
    const symbol = { waiting: "approval", follow: "pin", running: "executing", queued: "inQueue", paused: "halted", done: "done", archive: "archive" };
    root.innerHTML = groups.map((g) => {
      const collapsed = !query && collapsedGroups.has(g.key);
      return `
        <section class="group-block" data-thread-group="${g.key}" aria-label="${g.label}">
          <h2 class="group-label"><button type="button" aria-expanded="${!collapsed}" data-collapse="${g.key}" title="${g.label}" aria-label="${g.label} ${g.items.length}">
            ${icon(symbol[g.key], 17)}<span>${g.items.length}</span>${icon("down", 14)}
          </button></h2>
          <div class="group-card"${collapsed ? " hidden" : ""}>${g.items.map((t) => renderRow(t, g)).join("")}</div>
        </section>`;
    }).join("");
  }
  syncRunningIcons(root);
}

/* 共用模型和思考强度入口，权限放在附件菜单。 */
const permissionIcon = { safe: "lock", workspace: "shield", plan: "write", full: "tools", turbo: "run" };
const permissionName = { safe: "只读安全", workspace: "工作区读写", plan: "规划模式", full: "全自动", turbo: "极速全自动" };
// Speed and permission actions require an explicit, separate receipt. Model
// choices can be edited while a previous selection is crossing the network.
const preferenceSaves = new Set();
const modelSync = createModelSync({
  clientId: createId(),
  write: (threadId, patch, choiceStamp) => apiPost("/api/thread/prefs", { threadId, ...patch, choiceStamp }),
  changed(threadId) {
    if (state.activeThreadId !== threadId) return;
    renderChatControlChips();
    updateComposerButtons();
  },
  confirmed(threadId, prefs, patch) {
    applyThreadFlags(threadId, prefs);
    invalidateSnapshot(threadId);
    if (state.activeThread?.id !== threadId) return;
    const thread = state.activeThread;
    if (patch.model && patch.model !== thread.model) thread.serviceTier = prefs.serviceTier || "";
    if (patch.model) thread.model = prefs.model;
    thread.reasoningEffort = prefs.reasoningEffort || "";
  },
  failed(threadId, err, uncertain) {
    invalidateSnapshot(threadId);
    if (state.activeThreadId !== threadId) return;
    showToast(uncertain ? "档位未确认，正在核对，草稿已保留" : "配置保存失败：" + err.message);
    if (uncertain) void loadActiveThread(threadId, { silent: true });
  },
});
const contextUse = new Map();
function paintContextRing(threadId) {
  const ring = $("chatContextRing");
  const percent = contextUse.get(threadId);
  ring.hidden = !Number.isFinite(percent);
  if (ring.hidden) return;
  ring.style.setProperty("--context-fill", percent + "%");
  ring.title = "已使用 " + percent + "% 上下文";
  ring.setAttribute("aria-label", ring.title);
}

function controlContext(scope) {
  const chat = scope === "chat";
  const t = chat ? modelSync.project(state.activeThread) : null;
  const provider = chat ? t?.provider : state.newProvider;
  if (!provider || (chat && t.id !== state.activeThreadId)) return null;
  const profileId = activeProfile(provider, t);
  const model = (chat ? t.model : state.newModel) || "";
  const entry = findModelEntry(provider, model, profileId);
  const modelId = entry?.id || model;
  const permission = (chat ? t.permissionMode : state.newPermissionMode) || "workspace";
  const choices = effortChoices(entry, chat ? t.reasoningEffort : state.newEffort);
  const speed = provider === "codex" ? speedChoices(entry, chat ? t.serviceTier : state.newServiceTier) : null;
  const title = shortModelDisplay(provider, modelId, profileId).replace(/^(GPT-\d+(?:\.\d+)?)-(Astra|Sol)\b/i, "$1 $2");
  const cwd = chat ? t.cwd : $("newCwdInput").value;
  return { scope, threadId: t?.id, provider, profileId, modelId, title, permission, choices, speed, cwd };
}

function paintPermission(scope, ctx) {
  const button = $(scope + "PermissionBtn");
  const busy = Boolean(ctx && preferenceSaves.has(ctx.threadId));
  const value = ctx?.permission || "";
  button.dataset.permission = value;
  button.disabled = !ctx || busy;
  button.setAttribute("aria-busy", String(busy));
  button.title = "执行权限 · " + (busy ? "保存中…" : permissionName[value] || "读取中…");
  button.setAttribute("aria-label", button.title);
}

function paintChips(ctx) {
  if (!ctx) return;
  paintPermission(ctx.scope, ctx);
  const { scope, title, choices, threadId } = ctx;
  const model = $(scope + "ModelChip");
  const adjustment = choices.levels.length > 0;
  const effort = $(scope + "EffortChip");
  const value = model.dataset.preview || choices.current;
  const display = adjustment ? effortShortLabel(value) : "";
  $(scope + "ModelLabel").textContent = title;
  effort.hidden = !adjustment;
  $(scope + "ControlsRow").dataset.tone = effortTone(value);
  $(scope + "EffortLabel").textContent = display;
  model.dataset.pickMode = scope + (adjustment ? "-effort" : "-model");
  model.setAttribute("aria-label", adjustment ? `模型和思考强度 · ${title} · ${display}` : "模型 · " + title);
  model.disabled = preferenceSaves.has(threadId);
  model.setAttribute("aria-busy", String(modelSync.pending(threadId)));
}

function renderChatControlChips() {
  const ctx = controlContext("chat");
  if (!ctx) paintPermission("chat", null);
  paintChips(ctx);
  if (actionScope === "chat") syncPermissionButtons(ctx);
}

function renderNewControlChips() {
  const ctx = controlContext("new");
  if (!ctx) return paintPermission("new", null);
  if (!state.newModel) state.newModel = ctx.modelId;
  state.newEffort = ctx.choices.current;
  paintChips(ctx);
}

/* 渲染页面 2：纯粹对话流 */
function renderChatHeader() {
  const t = state.activeThread;
  if (!t) return;
  const recovered = recoveryView?.thread === t.id && recoveryView.text;
  const title = damagedExecInput(t) ? (recovered ? recovered.slice(0, 80) : "Codex 辅助任务") : t.title;
  $("chatTitle").textContent = String(t.name || title || "任务详情").trim();
  $("activeThreadMenu").setAttribute("aria-label", `会话操作 · ${$("chatTitle").textContent}`);
  const dir = shortDirName(t.cwd);
  const metaText = [providerName(t.provider), dir].filter(Boolean).join(" · ");
  $("chatMeta").innerHTML = `${brandIconHtml(t.provider, "is-xs")}<span>${escapeHtml(metaText)}</span>`;

  const badge = $("chatStateBadge");
  const pendingCnt = threadPendingCount(t);
  const running = isThreadRunning(t);
  paintContextRing(t.id);
  badge.dataset.state = t.archived ? "archive" : pendingCnt > 0 ? "waiting" : running ? "running" : "";
  if (t.archived) {
    badge.textContent = "已归档";
    badge.hidden = false;
  } else if (pendingCnt > 0) {
    badge.textContent = "待处理";
    badge.hidden = false;
  } else if (running) {
    const label = t.desktopLive ? "桌面运行" : "运行中";
    const starting = badge.hidden || !badge.firstElementChild;
    if (!badge.firstElementChild) badge.innerHTML = icon("executing", 14) + label;
    else if (badge.textContent !== label) badge.lastChild.textContent = label;
    badge.hidden = false;
    if (starting) syncRunningIcons(badge);
  } else {
    badge.hidden = true;
  }

  renderQuotaTrigger();
  renderChatControlChips();
  updateComposerButtons();
}

function normalizeMsgText(raw) {
  return String(raw || "").replace(/\s+/g, " ").trim();
}

function countMatchingUserMessages(turns, normTarget, threadId) {
  if (!normTarget || !Array.isArray(turns) || !turns.length) return 0;
  let count = 0;
  for (const turn of turns) {
    for (const item of Array.isArray(turn?.items) ? turn.items : []) {
      if (item?.type !== "userMessage") continue;
      const { text } = extractUserMessageParts(item, threadId);
      if (normalizeMsgText(text) === normTarget) count += 1;
    }
  }
  return count;
}

function addPendingUserMessage(threadId, text, currentTurns = [], extra = {}) {
  const clean = String(text || "").trim();
  const norm = normalizeMsgText(clean);
  const media = Array.isArray(extra?.media) ? extra.media : [];
  if (!threadId || (!norm && !media.length)) return null;
  const list = state.pendingUserMessages.get(threadId) || [];
  // Only a repeated notification for the same queue entry is a duplicate.
  if (extra.queueId) {
    const already = list.find((e) => e.queueId === extra.queueId);
    if (already) return already;
  }
  const turns = Array.isArray(currentTurns) ? currentTurns : [];
  const syntheticRe = /^(?:agy|claude|grok)-turn-/;
  const anchor = turns.at(-1);
  const anchorId = anchor?.id || "";
  const anchorIsSynthetic = syntheticRe.test(String(anchorId));
  let settledAnchor = null;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    if (!syntheticRe.test(String(turns[i]?.id || ""))) {
      settledAnchor = turns[i];
      break;
    }
  }
  const settledAnchorId = settledAnchor?.id || "";
  const anchorStartedAt = Number(anchor?.startedAt) || 0;
  const anchorUserSameAsEntry = Boolean(
    anchor && norm && (anchor.items || []).some((it) => {
      if (it?.type !== "userMessage") return false;
      return normalizeMsgText(extractUserMessageParts(it, threadId).text) === norm;
    }),
  );
  const baseUsers = (anchor?.items || []).filter(item => item?.type === "userMessage").length;
  const peers = list.filter(e => e.normText === norm && (
    (e.anchorId === anchorId && e.baseUsers === baseUsers)
    || (anchorIsSynthetic && e.anchorIsSynthetic && e.settledAnchorId === settledAnchorId)
  ));
  const samePending = peers.reduce((n, e) => Math.max(n, e.skipMatches + 1), 0);
  const displayText = typeof extra?.displayText === "string" ? extra.displayText.trim() : clean;
  const entry = {
    id: `pm_${++pendingMsgSeq}_${Date.now()}`,
    threadId,
    text: clean,
    displayText,
    media,
    normText: norm,
    isSteer: Boolean(extra?.isSteer),
    sentAt: Date.now(),
    anchorId, baseUsers, skipMatches: samePending,
    anchorIsSynthetic,
    settledAnchorId,
    anchorStartedAt,
    anchorUserSameAsEntry,
    queueId: extra.queueId || "",
    turnId: extra.turnId || "",
    baseTurnCount: turns.length,
    baseMatchCount: norm ? (countMatchingUserMessages(turns, norm, threadId) + samePending) : 0,
  };
  list.push(entry);
  state.pendingUserMessages.set(threadId, list);
  return entry;
}

function removePendingUserMessage(threadId, entryId) {
  const list = state.pendingUserMessages.get(threadId);
  if (!list || !list.length) return;
  const next = list.filter((e) => e.id !== entryId);
  if (next.length) state.pendingUserMessages.set(threadId, next);
  else state.pendingUserMessages.delete(threadId);
}

function matchesPendingUserItem(entry, item, threadId) {
  if (item?.type !== "userMessage") return false;
  const { text, media } = extractUserMessageParts(item, threadId);
  const nt = normalizeMsgText(text);
  if (entry.normText && nt) {
    if (
      nt === entry.normText
      || nt.startsWith(`${entry.normText} [附件`)
      || nt.startsWith(`${entry.normText} --- `)
      || nt.startsWith(`${entry.normText}---`)
    ) {
      return true;
    }
  }
  if (Array.isArray(entry.media) && entry.media.length > 0 && media.length > 0) {
    const isEntryAttachmentOnly = !String(entry.displayText || "").trim()
      || /^(?:请查看我上传的图片。|请查看我上传的附件。)$/.test(entry.normText);
    const isItemAttachmentOnly = !nt
      || /^(?:请查看我上传的图片。|请查看我上传的附件。)(?:\s|$)/.test(nt);
    if (isEntryAttachmentOnly && isItemAttachmentOnly) {
      return true;
    }
  }
  return false;
}

function pendingTurnIndex(entry, turns) {
  const syntheticRe = /^(?:agy|claude|grok)-turn-/;
  if (entry.turnId && !syntheticRe.test(String(entry.turnId))) {
    const located = turns.findIndex(t => t.id === entry.turnId);
    if (located >= 0) return located;
  }
  if (entry.anchorId && !syntheticRe.test(String(entry.anchorId))) {
    const index = turns.findIndex(t => t.id === entry.anchorId);
    if (index >= 0) return Math.max(0, index + 1 - (entry.isSteer ? 1 : 0));
  }
  if (entry.settledAnchorId) {
    const settledIdx = turns.findIndex(t => t.id === entry.settledAnchorId);
    if (settledIdx >= 0) return settledIdx + 1;
  }
  const index = entry.anchorId ? turns.findIndex(t => t.id === entry.anchorId) : -1;
  const next = index >= 0 ? index + 1 : entry.baseTurnCount;
  return Math.max(0, next - (entry.isSteer ? 1 : 0));
}

function reconcilePendingUserMessages(thread, turns) {
  const tid = typeof thread === "string" ? thread : thread?.id;
  if (!tid) return [];
  const threadRef = typeof thread === "string"
    ? (state.activeThread?.id === thread ? state.activeThread : { id: thread })
    : thread;
  const list = state.pendingUserMessages.get(tid);
  if (!list || !list.length) return [];
  const now = Date.now();
  const running = isThreadRunning(threadRef);
  const maxAge = running ? 600_000 : 90_000;
  const syntheticRe = /^(?:agy|claude|grok)-turn-/;
  const kept = [];
  for (const entry of list) {
    if ((now - entry.sentAt) >= maxAge) continue;
    // A compact response can contain a rolling 30-turn window. A constant
    // array length does not mean the newest message has not arrived.
    const turnIdIsSynthetic = syntheticRe.test(String(entry.turnId || ""));
    const start = pendingTurnIndex(entry, turns);
    const identified = Boolean(entry.turnId && !turnIdIsSynthetic && turns[start]?.id === entry.turnId);
    if (!identified && (!entry.anchorId || turnIdIsSynthetic || entry.anchorIsSynthetic) && entry.normText &&
      countMatchingUserMessages(turns, entry.normText, tid) > entry.baseMatchCount) continue;
    let skip = identified && !entry.isSteer ? 0 : entry.skipMatches;
    let foundInNewTurn = false;
    for (let ti = start; ti < turns.length; ti++) {
      if (identified && ti !== start) break;
      const items = Array.isArray(turns[ti]?.items) ? turns[ti].items : [];
      const isSynthTurn = syntheticRe.test(String(turns[ti]?.id || ""));
      const shouldSkipAnchorUsers = entry.isSteer && turns[ti]?.id === entry.anchorId && (
        !isSynthTurn || (entry.anchorUserSameAsEntry && !(Number(turns[ti]?.startedAt) > (entry.anchorStartedAt || 0)))
      );
      let prior = shouldSkipAnchorUsers ? entry.baseUsers : 0;
      for (const item of items) {
        if (item?.type !== "userMessage" || prior-- > 0) continue;
        if (matchesPendingUserItem(entry, item, tid) && skip-- <= 0) {
          foundInNewTurn = true;
          break;
        }
      }
      if (foundInNewTurn) break;
    }
    if (foundInNewTurn) continue;
    kept.push(entry);
  }
  if (kept.length) state.pendingUserMessages.set(tid, kept);
  else state.pendingUserMessages.delete(tid);
  return kept;
}

// Pick one settled answer per turn. Some providers mark several messages
// as final; others (including Harness) omit phase entirely. In the latter
// case only the trailing reply after tool work is eligible.
function summaryReplyIndex(turn, items, live, prepared) {
  if (turn.status && !/^(completed|done|finished|succeeded|success)$/i.test(turn.status)) return -1;
  if (live && !turn.status) return -1;
  let fallback = -1;
  let atTail = !live;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.type === "userMessage") break;
    if (item.type === "agentMessage") {
      if (!prepared.has(item)) continue;
      if (item.phase === "final_answer") return i;
      if (atTail && !item.phase && !item.questions?.length) fallback = i;
    }
    atTail = false;
  }
  return fallback;
}

function messageCopyButton(key) {
  const label = key === "user" ? "复制我的消息" : "复制回复";
  return `<button type="button" class="message-copy" data-copy-message="${key}" title="${label}" aria-label="${label}">${MD_COPY_ICON_SVG}${MD_CHECK_ICON_SVG}</button>`;
}

let recoveryView = null;

function loadOriginalForDisplay(thread) {
  const input = damagedExecInput(thread);
  if (!input || !thread.firstUserText || recoveryView?.thread === thread.id) return;
  const view = recoveryView = { thread: thread.id, input, pending: true, text: "" };
  const readMeta = path => apiGet("/api/thread/file?threadId=" + encodeURIComponent(thread.id)
      + "&path=" + encodeURIComponent(path));
  recoverExecInput(thread, readMeta).catch(() => "").then(text => {
    if (view !== recoveryView || state.activeThread?.id !== view.thread) return;
    view.pending = false;
    view.text = text;
    renderChatHeader();
    renderChatStream();
  });
}

function displayInput(thread, text) {
  const restored = recoveryView;
  if (!restored || restored.thread !== thread.id || text.trim() !== restored.input) {
    return userBubbleHtml(text);
  }
  if (restored.text) {
    return '<span class="exec-input-note">发送时中文编码异常，以下按本地提示文件还原</span>'
      + userBubbleHtml(restored.text);
  }
  const label = restored.pending ? "正在核对原始输入…" : "发送时中文编码异常，查看收到的原文";
  return '<details class="exec-broken-input"><summary>' + label + '</summary>'
    + userBubbleHtml(text) + '</details>';
}

function userBubbleHtml(text) {
  return text ? `<div class="msg-user"><div class="msg-user-text">${escapeHtml(text)}</div>${messageCopyButton("user")}</div>` : "";
}

function copyMessage(btn) {
  const key = btn.dataset.copyMessage;
  const text = key === "user" ? btn.closest(".msg-user")?.querySelector(".msg-user-text")?.textContent
    : rewriteCodexFiles($("chatStream")?.__replyTexts?.[Number(key)] || "", shortenLocalPathLabel);
  void copyMobileText(text).then(() => {
    btn.classList.add("is-copied");
    clearTimeout(btn._copyResetTimer);
    btn._copyResetTimer = setTimeout(() => btn.classList.remove("is-copied"), 1500);
    showToast("已复制", 1200);
  }).catch(() => showToast("复制失败，请长按文字选择复制"));
}

function renderOptimisticBubbleHtml(entry) {
  const mediaHtml = renderUserMediaGridHtml(entry.media || []);
  const shownText = String(entry.displayText ?? entry.text ?? "").trim();
  const bubbleHtml = userBubbleHtml(shownText);
  return `<div class="msg-user-wrap is-optimistic" data-pending-id="${escapeHtml(entry.id)}">${mediaHtml}${bubbleHtml}</div>`;
}

const THREAD_SNAP_STORAGE_KEY = "cantor-thread-snaps-v1:" + connectionBase;
const THREAD_SNAP_MAX_COUNT = 4;
const THREAD_SNAP_MAX_CHARS = 180_000;

function readPersistedThreadSnapMap() {
  try {
    const raw = sessionStorage.getItem(THREAD_SNAP_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function loadPersistedThreadSnapshot(threadId) {
  if (!threadId) return null;
  const map = readPersistedThreadSnapMap();
  const entry = map[threadId];
  if (!entry || !entry.data || (Date.now() - Number(entry.savedAt || 0)) > 1_800_000) return null;
  return entry.data;
}

function persistThreadSnapshot(threadId, data) {
  if (!threadId || !data?.thread) return;
  try {
    const json = JSON.stringify(data);
    if (json.length > THREAD_SNAP_MAX_CHARS || json.includes("data:image/")) return;
    const map = readPersistedThreadSnapMap();
    map[threadId] = { savedAt: Date.now(), data };
    const entries = Object.entries(map)
      .sort((a, b) => Number(b[1]?.savedAt || 0) - Number(a[1]?.savedAt || 0))
      .slice(0, THREAD_SNAP_MAX_COUNT);
    sessionStorage.setItem(THREAD_SNAP_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {}
}

function setThreadCache(threadId, data) {
  if (!threadId || !data) return;
  if (state.threadCache.has(threadId)) state.threadCache.delete(threadId);
  state.threadCache.set(threadId, { data, cachedAt: Date.now() });
  while (state.threadCache.size > THREAD_CACHE_MAX) {
    const oldest = state.threadCache.keys().next().value;
    state.threadCache.delete(oldest);
  }
  persistThreadSnapshot(threadId, data);
}

function updateHistoryControl() {
  const btn = $("earlierMessages");
  if (!btn) return;
  btn.hidden = !chatHistory.cursor;
  btn.disabled = chatHistory.pending;
  btn.textContent = chatHistory.pending ? "正在加载…" : "查看更早消息";
}

async function loadEarlierMessages() {
  const id = state.activeThreadId;
  const history = chatHistory;
  if (!id || history.pending || !history.cursor) return;
  const scroller = $("chatScroll");
  try {
    const pending = history.load(async cursor => {
      const query = new URLSearchParams({ id, cursor, compact: "1", limit: "30", trace: "lazy" });
      const page = await readMobileHistory(id, "/api/thread?" + query);
      if (page.thread?.id !== id) throw Error("历史会话编号不匹配");
      return page;
    });
    updateHistoryControl();
    if (!await pending || chatHistory !== history || id !== state.activeThreadId) return;
    const gap = scroller.scrollHeight - scroller.scrollTop;
    state.autoScroll = false;
    const stream = $("chatStream");
    const openKeys = collectOpenDetailKeys(stream);
    updateHistoryControl();
    renderChatStream();
    if (openKeys.size) restoreOpenDetailKeys(stream, openKeys);
    scroller.scrollTop = Math.max(0, scroller.scrollHeight - gap);
  } catch (e) {
    if (chatHistory === history) showToast(e.message || "历史记录加载失败，请重试");
  } finally {
    if (chatHistory === history) updateHistoryControl();
  }
}

// Compatibility with earlier servers that fail while finding preview files
// in one malformed historical link. Only retry the same authenticated read.
// The alternate response can include inline images, so limit it to this thread.
const legacyPreviewFailures = new Map();
async function readMobileHistory(threadId, path) {
  const fallback = () => apiGet(path + "&detail=full");
  const prior = legacyPreviewFailures.get(threadId);
  if (prior > Date.now()) return fallback();
  legacyPreviewFailures.delete(threadId);
  try {
    return await apiGet(path);
  } catch (err) {
    if (err.status !== 500 || !/\bURI malformed\b/i.test(String(err.message))) throw err;
    const result = await fallback();
    if ((result?.thread || result)?.id !== threadId) throw Error("返回的会话已变化，请重新打开");
    if (legacyPreviewFailures.size >= 12) legacyPreviewFailures.delete(legacyPreviewFailures.keys().next().value);
    legacyPreviewFailures.set(threadId, Date.now() + 120_000);
    return result;
  }
}


function fetchThreadCompact(threadId) {
  const existing = state.prefetchInFlight.get(threadId);
  if (existing) return existing;
  const titleVersion = threadTitles.version();
  const flagsVersion = flagVersions.get(threadId);
  const p = readMobileHistory(threadId, `/api/thread?id=${encodeURIComponent(threadId)}&compact=1&limit=30&trace=lazy`)
    .then((data) => {
      if ((data?.thread || data)?.id !== threadId) throw new Error("会话编号不匹配，请重新加载");
      threadTitles.apply(data.thread || data, titleVersion);
      if (flagVersions.get(threadId) !== flagsVersion) copyThreadFlags(data.thread || data, findConversation(threadId));
      desktopSessions.apply(data.thread || data, data);
      if (state.prefetchInFlight.get(threadId) === p) setThreadCache(threadId, data);
      return data;
    })
    .finally(() => {
      if (state.prefetchInFlight.get(threadId) === p) {
        state.prefetchInFlight.delete(threadId);
      }
    });
  state.prefetchInFlight.set(threadId, p);
  return p;
}

function extractTurnNormalizedUserText(turn, threadId) {
  const items = Array.isArray(turn?.items) ? turn.items : [];
  const texts = [];
  for (const it of items) {
    if (it?.type !== "userMessage") continue;
    const { text } = extractUserMessageParts(it, threadId);
    if (text) texts.push(text);
  }
  return normalizeMsgText(texts.join("\n"));
}

function isTextAlreadyPersistedInTurns(turns, rawText) {
  const textTrim = stripAgentInternalMarkup(rawText || "", { allowIncomplete: true }).trim();
  if (!textTrim || !Array.isArray(turns) || !turns.length) return false;
  const normStream = textTrim.replace(/\s+/g, " ");
  const startIdx = Math.max(0, turns.length - 2);
  for (let ti = turns.length - 1; ti >= startIdx; ti -= 1) {
    const items = Array.isArray(turns[ti]?.items) ? turns[ti].items : [];
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const it = items[i];
      if (it?.type !== "agentMessage") continue;
      const persisted = stripAgentInternalMarkup(it.text || "", { allowIncomplete: false }).trim();
      if (!persisted) continue;
      const normPersisted = persisted.replace(/\s+/g, " ");
      if (
        normPersisted === normStream
        || (normStream.length >= 10 && normPersisted.includes(normStream))
        || (normPersisted.length >= 10 && normStream.endsWith(normPersisted) && normPersisted.length >= normStream.length * 0.9)
      ) {
        return true;
      }
    }
  }
  return false;
}

function isThoughtAlreadyPersistedInTurns(turns, rawThought) {
  const thoughtTrim = String(rawThought || "").trim();
  if (!thoughtTrim || !Array.isArray(turns) || !turns.length) return false;
  const normThought = thoughtTrim.replace(/\s+/g, " ");
  const startIdx = Math.max(0, turns.length - 2);
  for (let ti = turns.length - 1; ti >= startIdx; ti -= 1) {
    const items = Array.isArray(turns[ti]?.items) ? turns[ti].items : [];
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const it = items[i];
      if (it?.type !== "reasoning") continue;
      const persisted = Array.isArray(it.summary)
        ? it.summary.join("\n").trim()
        : String(it.summary || it.content || it.text || "").trim();
      if (!persisted) continue;
      const normPersisted = persisted.replace(/\s+/g, " ");
      if (
        normPersisted === normThought
        || (normThought.length >= 12 && normPersisted.includes(normThought))
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 防御性兜底：若后端把运行中的合成 turn（如 agy-turn-*）重复追加在已落盘的同一次请求 turn 之后，
 * 合并非重复回复并去掉重复用户气泡，避免同一句话在对话中出现两遍。
 */
function dedupeSyntheticTrailingTurns(turns, threadId) {
  if (!Array.isArray(turns) || turns.length < 2) return Array.isArray(turns) ? turns : [];
  const last = turns[turns.length - 1];
  const prev = turns[turns.length - 2];
  const lastId = String(last?.id || "");
  const isSyntheticActive = /^(?:agy|claude|grok)-turn-\d+/.test(lastId);
  if (!isSyntheticActive || !prev) return turns;

  const lastUser = extractTurnNormalizedUserText(last, threadId);
  const prevUser = extractTurnNormalizedUserText(prev, threadId);
  const samePrompt = Boolean(
    lastUser
    && prevUser
    && (lastUser === prevUser || (lastUser.length >= 6 && (prevUser.includes(lastUser) || lastUser.includes(prevUser)))),
  );
  if (!samePrompt) return turns;

  const lastStarted = Number(last?.startedAt) || 0;
  const prevStarted = Number(prev?.startedAt) || 0;
  const timeMatches = Boolean(lastStarted > 0 && prevStarted > 0 && prevStarted >= lastStarted - 5);
  const prevInProgress = prev?.status === "inProgress" && !(lastStarted > 0 && prevStarted > 0 && lastStarted - prevStarted > 15);
  if (!timeMatches && !prevInProgress) return turns;

  const mergedItems = Array.isArray(prev.items) ? [...prev.items] : [];
  const lastItems = Array.isArray(last.items) ? last.items : [];
  for (const it of lastItems) {
    if (it?.type === "agentMessage" && String(it.text || "").trim()) {
      if (!isTextAlreadyPersistedInTurns([{ items: mergedItems }], it.text)) {
        mergedItems.push(it);
      }
    }
  }
  const next = turns.slice(0, -1);
  next[next.length - 1] = {
    ...prev,
    status: last.status === "inProgress" ? "inProgress" : prev.status,
    items: mergedItems,
  };
  return next;
}

function parseStreamBlockElement(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html.trim();
  const el = tpl.content.childElementCount === 1
    ? tpl.content.firstElementChild
    : (() => {
        const wrap = document.createElement("div");
        wrap.className = "stream-block";
        wrap.appendChild(tpl.content);
        return wrap;
      })();
  el.__loomaBlockHtml = html;
  return el;
}

function collectOpenDetailKeys(root) {
  const openKeys = new Set();
  if (!root) return openKeys;
  const detailsList = root.matches?.("details") ? [root, ...root.querySelectorAll("details")] : Array.from(root.querySelectorAll("details"));
  detailsList.forEach((d, idx) => {
    if (!d.open) return;
    if (d.dataset.progressKey) openKeys.add("progress:" + d.dataset.progressKey);
    const sum = (d.querySelector(":scope > summary")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 64);
    openKeys.add(`${idx}::${sum}`);
    if (sum) openKeys.add(`s::${sum}`);
  });
  return openKeys;
}

function restoreOpenDetailKeys(root, openKeys) {
  if (!root || !openKeys || !openKeys.size) return;
  const detailsList = root.matches?.("details") ? [root, ...root.querySelectorAll("details")] : Array.from(root.querySelectorAll("details"));
  detailsList.forEach((d, idx) => {
    const sum = (d.querySelector(":scope > summary")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 64);
    if (d.dataset.progressKey ? openKeys.has("progress:" + d.dataset.progressKey)
        : openKeys.has(`${idx}::${sum}`) || (sum && openKeys.has(`s::${sum}`))) {
      d.open = true;
    }
  });
}

function reconcileStreamBlocks(stream, threadId, parts, { forceDom = false } = {}) {
  const sameThread = state.lastRenderedStreamThreadId === threadId;
  const hasManagedChildren = stream.children.length > 0 && typeof stream.children[0].__loomaBlockHtml === "string";
  if (!sameThread || (forceDom && !hasManagedChildren) || (stream.children.length > 0 && !hasManagedChildren)) {
    const frag = document.createDocumentFragment();
    const inserted = [];
    for (const html of parts) {
      const el = parseStreamBlockElement(html);
      frag.appendChild(el);
      inserted.push(el);
    }
    stream.textContent = "";
    stream.appendChild(frag);
    state.lastRenderedStreamThreadId = threadId;
    for (const el of inserted) hydrateAttachmentCards(el);
    return;
  }

  for (let i = 0; i < parts.length; i += 1) {
    const html = parts[i];
    const existing = stream.children[i];
    if (existing && existing.__loomaBlockHtml === html) {
      continue;
    }
    const nextEl = parseStreamBlockElement(html);
    if (existing) {
      const openKeys = collectOpenDetailKeys(existing);
      if (openKeys.size) restoreOpenDetailKeys(nextEl, openKeys);
      stream.replaceChild(nextEl, existing);
    } else {
      stream.appendChild(nextEl);
    }
    hydrateAttachmentCards(nextEl);
  }
  while (stream.children.length > parts.length) {
    stream.lastElementChild.remove();
  }
  state.lastRenderedStreamThreadId = threadId;
}

function prefetchProbeUrls(urls) {
  if (typeof fetch !== "function" || !Array.isArray(urls) || !urls.length) return;
  for (const probeUrl of urls) {
    if (!probeUrl || cachedFileProbe(probeUrl) || state.fileProbeInFlight.has(probeUrl)) continue;
    void probeFile(probeUrl).then(result => { if (result?.ok) scheduleLiveTurnRender(60); });
  }
}

function renderChatStream({ forceDom = false } = {}) {
  const stream = $("chatStream");
  const t = state.activeThread;
  if (!stream || !t) return;

  const recent = dedupeSyntheticTrailingTurns(Array.isArray(t.turns) ? t.turns : [], t.id);
  const pendingList = reconcilePendingUserMessages(t, recent);
  const prefix = chatHistory.prefix;
  const turns = prefix.length ? [...prefix, ...recent] : recent;

  if (!turns.length && !pendingList.length) {
    stream.__traceGroups = null;
    stream.__replyTexts = null;
    stream.__openTraces?.clear();
    const runningNow = isThreadRunning(t);
    const hasStreamNow = Boolean(state.streamingText.trim() || state.streamingThought.trim());
    const emptyHtml = (runningNow || hasStreamNow) ? "" : `<div class="empty-state">暂无对话内容</div>`;
    if (forceDom || state.lastRenderedStreamKey !== `${t.id}::${emptyHtml}`) {
      stream.innerHTML = emptyHtml;
      state.lastRenderedStreamKey = `${t.id}::${emptyHtml}`;
      state.lastRenderedStreamThreadId = t.id;
    }
    stopMobiusLoaderLoop();
    renderLiveTurn();
    return;
  }

  const beforeTurnPending = new Map();
  const afterTurnPending = new Map();
  const trailingPending = [];
  for (const entry of pendingList) {
    const isSyntheticSteer = Boolean(entry.isSteer && (entry.anchorIsSynthetic || /^(?:agy|claude|grok)-turn-/.test(String(entry.turnId || ""))));
    const localIdx = pendingTurnIndex(entry, recent);
    const globalIdx = prefix.length + localIdx;
    if (entry.isSteer && !isSyntheticSteer) {
      if (globalIdx < turns.length) {
        const bucket = afterTurnPending.get(globalIdx) || [];
        bucket.push(entry);
        afterTurnPending.set(globalIdx, bucket);
      } else {
        trailingPending.push(entry);
      }
    } else if (isSyntheticSteer && globalIdx < turns.length && /^(?:agy|claude|grok)-turn-/.test(String(turns[globalIdx]?.id || ""))) {
      const bucket = afterTurnPending.get(globalIdx) || [];
      bucket.push(entry);
      afterTurnPending.set(globalIdx, bucket);
    } else {
      if (globalIdx < turns.length) {
        const bucket = beforeTurnPending.get(globalIdx) || [];
        bucket.push(entry);
        beforeTurnPending.set(globalIdx, bucket);
      } else {
        trailingPending.push(entry);
      }
    }
  }

  const parts = [];
  const pushPending = (entry) => {
    if (entry.lead) {
      const html = renderSteerLead(entry, recent);
      if (html) parts.push(html);
    }
    parts.push(renderOptimisticBubbleHtml(entry));
  };
  const groups = new Map();
  // Store references only for this render. No second copy of long Markdown in HTML.
  const replies = [];
  for (let turnIdx = 0; turnIdx < turns.length; turnIdx += 1) {
    const preEntries = beforeTurnPending.get(turnIdx);
    if (preEntries) {
      for (const entry of preEntries) {
        pushPending(entry);
      }
    }
    const turn = turns[turnIdx];
    const items = Array.isArray(turn.items) ? turn.items : [];
    const prepared = new Map();
    const surfacedTraceVisualKeys = collectTurnAgentVisualKeys(items, t.id, prepared);
    const isTrailingLiveTurn = turnIdx === turns.length - 1 && isThreadRunning(t);
    const summaryIndex = summaryReplyIndex(turn, items, isTrailingLiveTurn, prepared);
    let pendingTraces = [];
    let lastAgentNorm = "";
    let lastNote = -1;
    let hasVisual = false;
    let traceKey = "";
    const pushTrace = (trace, index) => {
      if (!pendingTraces.length) traceKey = JSON.stringify([turn.id || turnIdx, index]);
      if (trace.kind === "update") lastNote = pendingTraces.length;
      if (trace.media?.length) hasVisual = true;
      pendingTraces.push(trace);
    };

    // Group by visible results, not by provider events. A single operation
    // may arrive as several reasoning, command and media records.
    const flushTraces = (beforeAnswer = false) => {
      if (!pendingTraces.length) return;
      const keepNote = lastNote >= 0 && (!beforeAnswer || hasVisual || pendingTraces.length === 1);
      const latest = keepNote ? pendingTraces[lastNote] : null;
      const trailing = keepNote && lastNote === pendingTraces.length - 1;
      // Running steps of the active live turn are surfaced exclusively in the
      // single bottom-left live status indicator (.live-working-slot) so the
      // user never sees stacked duplicate spinning rows.
      const settled = [];
      for (const row of pendingTraces) {
        if (row === latest) continue;
        if (row.status === "running" && isTrailingLiveTurn) continue;
        settled.push(row);
      }
      if (latest && !trailing) parts.push(latest.html);
      if (settled.length) {
        parts.push(renderClaudeTraceGroupHtml(settled, traceKey, groups, surfacedTraceVisualKeys));
      }
      if (hasVisual) {
        const media = collectUniqueTraceVisualMedia(pendingTraces, surfacedTraceVisualKeys);
        for (const m of media) {
          if (m.key || m.previewUrl) surfacedTraceVisualKeys.add(m.key || m.previewUrl);
          if (m.filePath) surfacedTraceVisualKeys.add(m.filePath.replace(/\\/g, "/").toLowerCase());
        }
        if (media.length) parts.push(renderClaudeTraceMediaBlockHtml(media, { variant: "surface", batchId: traceKey }));
      }
      if (latest && trailing) parts.push(latest.html);
      pendingTraces = [];
      lastNote = -1;
      hasVisual = false;
      lastAgentNorm = "";
    };

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type === "userMessage") {
        flushTraces();
        lastAgentNorm = "";
        const { text: uText, media: uMedia } = extractUserMessageParts(item, t.id);
        if (uText || uMedia.length) {
          const isPlaceholderOnly = uMedia.length > 0 && /^(?:请查看我上传的图片。|请查看我上传的附件。)$/.test(uText.trim());
          const mediaHtml = renderUserMediaGridHtml(uMedia);
          const bubbleHtml = isPlaceholderOnly ? "" : displayInput(t, uText);
          parts.push(`<div class="msg-user-wrap">${mediaHtml}${bubbleHtml}</div>`);
        }
        continue;
      }
      if (item.type === "agentMessage") {
        const cached = prepared.get(item);
        const aText = cached?.text ?? stripAgentInternalMarkup(item.text || "", { allowIncomplete: false }).trim();
        if (!aText) continue;
        const aNorm = normalizeMsgText(aText);
        if (aNorm && aNorm === lastAgentNorm && item.phase !== "final_answer") continue;
        const mediaItems = cached?.media || extractMediaFromText(aText, t.id);
        const { md: renderedMd, rest } = renderAgentReply(aText, mediaItems);
        if (!renderedMd && !mediaItems.length) continue;
        const progress = item.phase === "commentary" && !item.questions?.length && !item.delivery && !mediaItems.length;
        const copy = i === summaryIndex && renderedMd ? messageCopyButton(replies.push(aText) - 1) : "";
        const html = `<div class="msg-agent${progress ? " progress-update" : ""}">${renderedMd ? `<div class="msg-agent-body">${renderedMd}</div>` : ""}${renderMediaCardsHtml(rest, item.id || turn.id)}${copy}</div>`;
        if (progress) {
          if (hasVisual) flushTraces();
          pushTrace({ kind: "update", status: "done", html }, i);
        } else {
          flushTraces(item.phase === "final_answer");
          parts.push(html);
        }
        lastAgentNorm = aNorm;
        continue;
      }
      const trace = item.type === "mobileTrace"
        ? { kind: isDeferredThoughtsOnly(item) ? "thinking" : "deferred", status: "done", deferred: item, turnId: turn.id }
        : buildTraceItem(item, t.id);
      if (trace) {
        // Antigravity frequently starts the next operation with a reasoning
        // item instead of a progress message. Keep the previous pictures here.
        if (hasVisual && trace.kind === "thinking" && !trace.media?.length) flushTraces();
        pushTrace(trace, i);
        lastAgentNorm = "";
      }
    }
    flushTraces();

    if (turn.status === "failed" && turn.error) {
      const errMsg = typeof turn.error === "string" ? turn.error : (turn.error.shortError || turn.error.message || "执行失败");
      parts.push(`<div class="turn-error-note">${escapeHtml(errMsg)}</div>`);
    }
    const postEntries = afterTurnPending.get(turnIdx);
    if (postEntries) {
      for (const entry of postEntries) {
        pushPending(entry);
      }
    }
  }

  for (const entry of trailingPending) {
    pushPending(entry);
  }

  stream.__traceGroups = groups;
  stream.__replyTexts = replies;
  const nextHtml = parts.join("");
  const nextKey = `${t.id}::${nextHtml}`;
  if (forceDom || state.lastRenderedStreamKey !== nextKey) {
    reconcileStreamBlocks(stream, t.id, parts, { forceDom });
    state.lastRenderedStreamKey = nextKey;
  }
  // Hidden timelines cost no DOM work. A live update can change tool output
  // without changing the summary, so refresh already expanded groups too.
  if (stream.__openTraces?.size) {
    for (const group of stream.__openTraces) {
      if (!group.isConnected || !group.open) stream.__openTraces.delete(group);
      else paintTraceGroup(group);
    }
  }
  stopMobiusLoaderLoop();
  renderLiveTurn();
  scrollChatToBottomIfAuto();
}

function clearLiveTurnBox() {
  stopAgentCubeLoop();
  clearTimeout(liveTurnRenderTimer);
  liveTurnRenderTimer = 0;
  state.lastLiveBodyHtml = "";
  state.lastLiveMdHtml = "";
  state.lastLiveMediaHtml = "";
  state.lastLiveThoughtMediaHtml = "";
  const box = $("liveTurnBox");
  if (!box) return;
  box.hidden = true;
  box.innerHTML = "";
}

function scheduleLiveTurnRender(delayMs = 48) {
  if (liveTurnRenderTimer) return;
  liveTurnRenderTimer = setTimeout(() => {
    liveTurnRenderTimer = 0;
    renderLiveTurn();
  }, delayMs);
}

function renderLiveTurn() {
  const box = $("liveTurnBox");
  const t = state.activeThread;
  if (!box || !t) return;
  if (state.loadingThreadId && state.loadingThreadId === t.id) {
    clearLiveTurnBox();
    return;
  }
  const running = isThreadRunning(t);
  const isSendingCurrent = chatSends.has(t.id);
  const rawPhase = isSendingCurrent
    ? `${providerName(t.provider)} 正在载入会话并发送…`
    : (state.livePhaseByThread.get(t.id) || (running ? `${providerName(t.provider)} 正在处理…` : ""));
  const phase = formatLivePhaseLabel(rawPhase, t.provider);
  const thoughtTrim = state.streamingThought.trim();
  const textTrim = stripAgentInternalMarkup(state.streamingText, { allowIncomplete: true }).trim();

  // 若最新 turn 已把同一段思考内容或过渡回复落盘到 #chatStream，避免在 #liveTurnBox 再重复渲染一遍
  const turns = dedupeSyntheticTrailingTurns(Array.isArray(t.turns) ? t.turns : [], t.id);
  const thoughtAlreadyPersisted = isThoughtAlreadyPersistedInTurns(turns, thoughtTrim);
  const textAlreadyPersisted = isTextAlreadyPersistedInTurns(turns, textTrim);

  const showThought = Boolean(thoughtTrim && !thoughtAlreadyPersisted);
  const showText = Boolean(textTrim && !textAlreadyPersisted);
  const hasStream = Boolean(showText || showThought);

  if (!running && !hasStream) {
    clearLiveTurnBox();
    return;
  }

  let thoughtSlot = box.querySelector(":scope > .live-thought-slot");
  let textSlot = box.querySelector(":scope > .live-text-slot");
  let workEl = box.querySelector(":scope > .live-working-slot");
  if (!thoughtSlot || !textSlot || !workEl) {
    box.innerHTML = `<div class="live-thought-slot"></div><div class="live-text-slot"></div><div class="live-working-slot"></div>`;
    thoughtSlot = box.querySelector(":scope > .live-thought-slot");
    textSlot = box.querySelector(":scope > .live-text-slot");
    workEl = box.querySelector(":scope > .live-working-slot");
    state.lastLiveBodyHtml = "";
    state.lastLiveMdHtml = "";
    state.lastLiveMediaHtml = "";
    state.lastLiveThoughtMediaHtml = "";
  }

  // 思考块与底部运行指示栏解耦：运行期间底栏始终常驻，避免思考落盘/续吐交替导致“正在处理”反复消失再出现
  const pendingProbeUrls = [];
  if (showThought) {
    let thoughtDetailsSlot = thoughtSlot.querySelector(":scope > .live-thought-details-slot");
    let thoughtMediaSlot = thoughtSlot.querySelector(":scope > .live-thought-media-slot");
    if (!thoughtDetailsSlot || !thoughtMediaSlot) {
      thoughtSlot.innerHTML = `<div class="live-thought-details-slot"></div><div class="live-thought-media-slot"></div>`;
      thoughtDetailsSlot = thoughtSlot.querySelector(":scope > .live-thought-details-slot");
      thoughtMediaSlot = thoughtSlot.querySelector(":scope > .live-thought-media-slot");
      state.lastLiveThoughtMediaHtml = "";
    }
    const rawThoughtMedia = extractMediaFromText(thoughtTrim, t.id).filter((item) => item.kind === "image" || item.kind === "video");
    const liveThoughtMedia = rawThoughtMedia.filter((item) => {
      if (!item.probeUrl) return true;
      const cached = cachedFileProbe(item.probeUrl);
      if (cached) return Boolean(cached.ok);
      pendingProbeUrls.push(item.probeUrl);
      return false;
    });
    const wantLabel = "思考过程";
    const existingDetails = thoughtDetailsSlot.querySelector("details.cc-thinking");
    if (existingDetails) {
      const lbl = existingDetails.querySelector(".cc-think-label");
      const body = existingDetails.querySelector(".cc-thinking-body");
      if (lbl && lbl.textContent !== wantLabel) lbl.textContent = wantLabel;
      if (body && body.textContent !== thoughtTrim) body.textContent = thoughtTrim;
    } else {
      const wasOpen = Boolean(existingDetails?.open);
      thoughtDetailsSlot.innerHTML = renderClaudeThinkingHtml(thoughtTrim, {
        isLive: running,
        label: wantLabel,
      });
      const nextDetails = thoughtDetailsSlot.querySelector("details.cc-thinking");
      if (nextDetails && wasOpen) nextDetails.open = true;
    }
    const liveThoughtMediaHtml = liveThoughtMedia.length
      ? renderClaudeTraceMediaBlockHtml(liveThoughtMedia, { variant: "surface" })
      : "";
    if (liveThoughtMediaHtml !== state.lastLiveThoughtMediaHtml) {
      thoughtMediaSlot.innerHTML = liveThoughtMediaHtml;
      state.lastLiveThoughtMediaHtml = liveThoughtMediaHtml;
      if (liveThoughtMediaHtml) hydrateAttachmentCards(thoughtMediaSlot);
    }
  } else if (thoughtSlot.innerHTML) {
    thoughtSlot.innerHTML = "";
    state.lastLiveThoughtMediaHtml = "";
  }

  const rawLiveMedia = showText ? extractMediaFromText(textTrim, t.id) : [];
  const liveMediaItems = running
    ? rawLiveMedia.filter((item) => {
        if (!item.verifyRequired || !item.probeUrl) return true;
        const cached = cachedFileProbe(item.probeUrl);
        if (cached) return Boolean(cached.ok);
        pendingProbeUrls.push(item.probeUrl);
        return false;
      })
    : rawLiveMedia;
  if (pendingProbeUrls.length) prefetchProbeUrls(pendingProbeUrls);
  const { md: liveRenderedMd, rest } = showText
    ? renderAgentReply(textTrim, liveMediaItems, running)
    : { md: "", rest: [] };
  const liveMediaHtml = rest.length ? renderMediaCardsHtml(rest) : "";
  if (liveRenderedMd || liveMediaHtml) {
    let mdSlot = textSlot.querySelector(":scope > .msg-agent > .live-md-slot");
    let mediaSlot = textSlot.querySelector(":scope > .msg-agent > .live-media-slot");
    if (!mdSlot || !mediaSlot) {
      textSlot.innerHTML = `<div class="msg-agent"><div class="live-md-slot"></div><div class="live-media-slot"></div></div>`;
      mdSlot = textSlot.querySelector(":scope > .msg-agent > .live-md-slot");
      mediaSlot = textSlot.querySelector(":scope > .msg-agent > .live-media-slot");
      state.lastLiveMdHtml = "";
      state.lastLiveMediaHtml = "";
    }
    const wrappedMd = liveRenderedMd ? `<div class="msg-agent-body">${liveRenderedMd}</div>` : "";
    if (wrappedMd !== state.lastLiveMdHtml) {
      mdSlot.innerHTML = wrappedMd;
      if (liveMediaItems.length !== rest.length) hydrateAttachmentCards(mdSlot);
      else if (wrappedMd.includes("data-math=") || wrappedMd.includes("data-mermaid-block")) hydrateRichContent(mdSlot);
      state.lastLiveMdHtml = wrappedMd;
    }
    if (liveMediaHtml !== state.lastLiveMediaHtml) {
      mediaSlot.innerHTML = liveMediaHtml;
      state.lastLiveMediaHtml = liveMediaHtml;
      if (liveMediaHtml) hydrateAttachmentCards(mediaSlot);
    }
  } else if (state.lastLiveMdHtml || state.lastLiveMediaHtml || textSlot.innerHTML) {
    textSlot.innerHTML = "";
    state.lastLiveMdHtml = "";
    state.lastLiveMediaHtml = "";
  }

  if (running) {
    let displayPhase = phase;
    if (!isSendingCurrent && displayPhase !== "正在停止…") {
      if (showThought && !isThinkingPhaseText(displayPhase) && !/回复中/.test(displayPhase)) {
        displayPhase = `${providerName(t.provider)} 思考中…`;
      } else {
        const tailItems = Array.isArray(turns[turns.length - 1]?.items) ? turns[turns.length - 1].items : [];
        const runningTraces = [];
        for (const it of tailItems) {
          if (it?.type !== "mcpToolCall" && it?.type !== "toolCall" && it?.type !== "toolUse" && it?.type !== "commandExecution") continue;
          if (!/^(?:in_?progress|running|pending)$/i.test(String(it.status || ""))) continue;
          const tr = buildTraceItem(it, t.id);
          if (tr) runningTraces.push(tr);
        }
        if (runningTraces.length) {
          const lastActive = runningTraces[runningTraces.length - 1];
          const verbLabel = stepVerbs[lastActive.kind] || lastActive.verb || "执行工具";
          const activeLabel = lastActive.target
            ? `${verbLabel} · ${lastActive.target}`
            : (runningTraces.length > 1 ? `${verbLabel} (${runningTraces.length})…` : `${verbLabel}…`);
          const isGenericPhase = /(?:正在处理|正在执行|执行中|执行工具中)/.test(displayPhase);
          const lacksTarget = !displayPhase.includes("·") && (Boolean(lastActive.target) || runningTraces.length > 1);
          if (isGenericPhase || lacksTarget) {
            displayPhase = formatLivePhaseLabel(activeLabel, t.provider);
          }
        }
      }
    }
    const lastTurnStarted = turns.length ? Number(turns[turns.length - 1]?.startedAt || 0) : 0;
    const startedAtMs = ensureLiveStartedAt(t.id, lastTurnStarted);
    const elapsedMs = Math.max(0, Date.now() - startedAtMs);
    const elapsedLabel = formatElapsedCompact(elapsedMs);
    if (displayPhase === "已收到指令" && !hasStream) {
      workEl.dataset.received = "1";
      displayPhase = receiptLabel(t.id);
    } else {
      delete workEl.dataset.received;
      if (displayPhase === "已收到指令" && showText) displayPhase = "生成回复";
    }
    const existingCanvas = workEl.querySelector(".agent-cube-canvas");
    const existingLabel = workEl.querySelector(".agent-working-text");
    const existingElapsed = workEl.querySelector(".agent-working-elapsed");
    if (existingCanvas && existingLabel && existingElapsed) {
      setPhase(existingLabel, shortPhase(displayPhase,t.provider), isSendingCurrent);
      if (existingElapsed.textContent !== elapsedLabel) existingElapsed.textContent = elapsedLabel;
      existingElapsed.hidden = !elapsedLabel;
    } else {
      workEl.innerHTML = renderAgentWorkingIndicator(displayPhase, elapsedLabel);

    }
    box.hidden = false;
    ensureAgentCubeLoop();
  } else {
    stopAgentCubeLoop();
    if (workEl.innerHTML) workEl.innerHTML = "";
    box.hidden = false;
  }
  scrollChatToBottomIfAuto();
}

function decisionLabel(decision) {
  switch (decision) {
    case "accept":
    case "approved":
      return "仅允许这次";
    case "acceptForSession":
    case "approved_for_session":
      return "本会话允许";
    case "decline":
    case "denied":
      return "拒绝";
    case "cancel":
    case "abort":
      return "终止";
    default:
      return decision;
  }
}

// Keep answers in memory only, keyed by the server's exact request revision.
// A slow response must never unlock, remove or overwrite a replacement card.
const approvalCards = new Map();
const approvalsInFlight = new Map();
function approvalKey(req) {
  return JSON.stringify([req.threadId, req.id, req.requestVersion || req]);
}

function resolveMobileRequest(threadId, requestId, version) {
  invalidateSnapshot(threadId);
  state.pendingRequests = state.pendingRequests.filter(r => r.id !== requestId ||
    (threadId && r.threadId !== threadId) || (version && r.requestVersion !== version));
  const remaining = state.pendingRequests.filter(r => r.threadId === threadId);
  for (const t of [state.activeThread, state.threads.find(row => row.id === threadId)]) {
    if (!t || t.id !== threadId) continue;
    t.pendingCount = remaining.length;
    t.blockingPendingCount = remaining.filter(r => r.isBlocking !== false).length;
  }
  renderApprovalDock();
  if (state.activeThreadId === threadId) renderChatHeader();
  renderThreadList();
}

async function answerMobileRequest(element, route, input, focusThread = "") {
  const card = element.closest(".approval-card");
  const entry = state.pendingRequests.find(r => r.id === input.requestId && r.threadId === (focusThread || state.activeThreadId));
  if (!entry || !card || approvalCards.get(approvalKey(entry)) !== card) {
    showToast("请求已更新，请核对最新内容");
    return;
  }
  const key = approvalKey(entry);
  if (approvalsInFlight.has(key)) return;
  const { threadId, requestVersion = "" } = entry;
  const isReply = entry.kind === "userInput" && input.decision === "accept";
  const sending = isReply ? "正在发送回答…" : "正在提交…";
  const stillPending = () => state.pendingRequests.some(r => approvalKey(r) === key);
  approvalsInFlight.set(key, sending);
  card.querySelector(".reply-error")?.remove();
  // Collapse the last card immediately. Do not report delivery until a real
  // response (or the receipt for this POST) confirms it.
  renderApprovalDock();
  const slow = setTimeout(() => {
    if (!stillPending()) return;
    approvalsInFlight.set(key, "等待电脑确认…");
    if (state.activeThreadId === threadId) renderApprovalDock();
  }, 1500);
  try {
    const result = await apiPost(route, { ...input, threadId, requestVersion });
    if (result?.ok === false) throw new Error(result.message || "电脑未接受该请求");
    if (stillPending()) resolveMobileRequest(threadId, entry.id, requestVersion);
    if (focusThread) return result.queued ? "回答已排队" : "电脑已确认";
    if (state.activeThreadId !== threadId || state.pendingRequests.some(r => r.id === entry.id)) return;
    if (result.queued) showToast("回答已排队，当前任务结束后送达");
    else if (isReply) showToast(result.skipped ? "已跳过" : result.steered ? "回答已追加到当前任务" : "回答已提交", 1400);
  } catch (err) {
    if (!stillPending()) return;
    const error = document.createElement("p");
    error.className = "reply-error";
    error.setAttribute("role", "alert");
    error.textContent = err.uncertain ? "未确认是否送达，请先核对会话，避免重复提交。" :
      "提交失败，" + (err.message || "请稍后重试");
    card.querySelector(".approval-actions").before(error);
    if (state.activeThreadId === threadId && (err.uncertain || [404, 409].includes(err.status))) {
      invalidateSnapshot(threadId);
      scheduleActiveThreadReload(50, { force: true });
    }
  } finally {
    clearTimeout(slow);
    approvalsInFlight.delete(key);
    renderApprovalDock();
  }
}

function mobileApprovalCard(req) {
  const key = approvalKey(req);
  let card = approvalCards.get(key);
  if (!card) {
    const template = document.createElement("template");
    template.innerHTML = approvalMarkup(req);
    card = template.content.firstElementChild;
    approvalCards.set(key, card);
  }
  return card;
}

let approvalRenderKey = "";
function renderApprovalDock() {
  const dock = $("approvalDock");
  if (!dock) return;
  const pending = new Set(state.pendingRequests.map(approvalKey));
  for (const key of approvalCards.keys()) {
    if (!pending.has(key)) approvalCards.delete(key);
  }
  const list = state.pendingRequests.filter(r => r.threadId === state.activeThreadId);
  const keys = list.map(approvalKey);
  const renderKey = JSON.stringify([state.activeThreadId, keys.map(k => [k, approvalsInFlight.get(k)])]);
  if (renderKey === approvalRenderKey) return;
  approvalRenderKey = renderKey;
  const reopen = $("approvalReopen");
  const sheet = $("approvalSheet");
  if (!state.activeThreadId || !list.length) {
    sheet.hidden = reopen.hidden = true;
    dock.hidden = true;
    dock.replaceChildren();
    return;
  }

  const t = state.activeThread;
  $("approvalContext").innerHTML = brandIconHtml(t?.provider, "is-sm") +
    escapeHtml([providerName(t?.provider), shortDirName(t?.cwd)].filter(Boolean).join(" · "));
  const waiting = keys.filter(k => !approvalsInFlight.has(k)).length;
  $("approvalHeading").textContent = list.length > 1 ? `请求确认 · ${list.length} 项` : "请求确认";
  reopen.disabled = !waiting;
  reopen.innerHTML = waiting ? icon("wait", 18) + `${waiting} 项待处理` + icon("right", 16) :
    '<span class="reply-spinner" aria-hidden="true"></span>' + escapeHtml(approvalsInFlight.get(keys[0]));
  sheet.hidden = !waiting || document.activeElement === $("promptInput") || !$("actionBackdrop").hidden ||
    Boolean(state.pickerMode) || !$("mediaLightbox").hidden || !$("filePreviewModal").hidden;
  reopen.hidden = !sheet.hidden;
  dock.hidden = false;
  // Retain existing DOM nodes, including selection, IME state and free text,
  // on a sibling arrival, a retry, or an unrelated SSE event.
  const cards = list.map((req, index) => {
    const key = keys[index];
    const card = mobileApprovalCard(req);
    const progress = approvalsInFlight.get(key);
    card.setAttribute("aria-busy", String(Boolean(progress)));
    for (const el of card.querySelectorAll("input, button")) el.disabled = Boolean(progress);
    let status = card.querySelector(".reply-status");
    if (progress) {
      if (!status) {
        status = document.createElement("div");
        status.className = "reply-status";
        status.setAttribute("role", "status");
        card.append(status);
      }
      status.textContent = progress;
    } else status?.remove();
    return card;
  });
  for (const child of [...dock.children]) if (!cards.includes(child)) child.remove();
  cards.forEach((card, i) => {
    if (dock.children[i] !== card) dock.insertBefore(card, dock.children[i] || null);
  });
}

function approvalMarkup(req) {
  const id = escapeHtml(req.id);
  if (req.kind === "userInput") {
    const qs = Array.isArray(req.questions) ? req.questions : [];
    const qHtml = qs.map((q, idx) => {
      const qId = escapeHtml(q.id || `q_${idx}`);
      const opts = Array.isArray(q.options) ? q.options : [];
      const inputType = q.multiSelect ? "checkbox" : "radio";
      const optsHtml = opts.map((opt) => {
        const label = escapeHtml(typeof opt === "string" ? opt : (opt.label || opt.name || opt.value || ""));
        return `<label class="q-opt"><input type="${inputType}" name="q_${idx}" value="${label}" /><span>${label}</span></label>`;
      }).join("");
      return `
        <div class="q-block" data-q-id="${qId}">
          <div class="q-text">${escapeHtml(q.question || q.header || `问题 ${idx + 1}`)}</div>
          ${optsHtml}
          <input type="text" class="q-free-input" data-q-free="${qId}" placeholder="${opts.length ? "或自行补充…" : "输入回答…"}" />
        </div>
      `;
    }).join("");
    return `
      <form class="approval-card" data-request-version="${escapeHtml(req.requestVersion || "")}" data-req-form="${id}">
        <div class="approval-title">${escapeHtml(req.title || "需要你的选择")}</div>
        ${qHtml}
        <div class="approval-actions">
          <button type="submit" class="apr-btn is-primary">提交</button>
          <button type="button" class="apr-btn" data-decline-req="${id}">跳过</button>
        </div>
      </form>
    `;
  }

  if (req.kind === "acpPermission" && Array.isArray(req.options) && req.options.length) {
    const btns = req.options.map((opt) => {
      const optId = escapeHtml(opt.optionId || opt.id || "");
      const isDeny = String(opt.kind || "").includes("reject");
      return `<button type="button" class="apr-btn ${isDeny ? "is-danger" : "is-primary"}" data-acp-req="${id}" data-opt-id="${optId}">${escapeHtml(opt.name || optId)}</button>`;
    }).join("");
    return `
      <div class="approval-card" data-request-version="${escapeHtml(req.requestVersion || "")}">
        <div class="approval-title">${escapeHtml(req.title || "请求授权")}</div>
        ${req.command ? `<pre class="approval-cmd">${escapeHtml(req.command)}</pre>` : ""}
        ${req.reason ? `<p class="approval-reason">${escapeHtml(req.reason)}</p>` : ""}
        <div class="approval-actions">${btns}</div>
      </div>
    `;
  }

  const decisions = Array.isArray(req.availableDecisions) && req.availableDecisions.length
    ? req.availableDecisions
    : ["accept", "acceptForSession", "decline"];
  return `
    <div class="approval-card" data-request-version="${escapeHtml(req.requestVersion || "")}">
      <div class="approval-title">${escapeHtml(req.title || "请求执行权限")}</div>
      ${req.command ? `<pre class="approval-cmd">${escapeHtml(req.command)}</pre>` : ""}
      ${req.filePath ? `<p class="approval-reason">文件：${escapeHtml(shortenLocalPathLabel(req.filePath))}</p>` : ""}
      ${req.reason ? `<p class="approval-reason">${escapeHtml(req.reason)}</p>` : ""}
      <div class="approval-actions">
        ${decisions.map((d) => {
          const cls = (d === "decline" || d === "denied" || d === "cancel" || d === "abort")
            ? "is-danger"
            : (d === "accept" || d === "approved" ? "is-primary" : "");
          return `<button type="button" class="apr-btn ${cls}" data-apr-req="${id}" data-decision="${escapeHtml(d)}">${escapeHtml(decisionLabel(d))}</button>`;
        }).join("")}
      </div>
    </div>
  `;
}

function renderLockConflictDock() {
  const dock = $("lockConflictDock");
  if (!dock) return;
  const info = state.lockConflict;
  if (!info || info.threadId !== state.activeThreadId) {
    dock.hidden = true;
    dock.innerHTML = "";
    return;
  }
  dock.hidden = false;
  dock.innerHTML = `
    <div class="approval-card">
      <div class="approval-title">该 Codex 会话正由电脑桌面端锁定</div>
      <p class="approval-reason">Codex 桌面端采用官方单写入锁，停留在同一会话时会阻止其他端直接写入。你可以在电脑切走或关闭该会话后重试，或直接选择：</p>
      <div class="approval-actions">
        <button type="button" class="apr-btn is-primary" data-lock-action="fork">分叉续写</button>
        <button type="button" class="apr-btn" data-lock-action="queue">交由桌面排队</button>
        <button type="button" class="apr-btn" data-lock-action="dismiss">稍后</button>
      </div>
    </div>
  `;
}

// An acknowledgement applies to a queue entry, even if the thread has since
// streamed new activity. Ignore delayed snapshots of already cancelled UUIDs.
const queueActions = new Map();
const cancelledEntries = new Set();
const queueKeyFor = (tid, id) => JSON.stringify([tid, id]);

function applyQueueSnapshot(items) {
  state.queuedTurns = Array.isArray(items) ? items.filter(q =>
    q && !cancelledEntries.has(queueKeyFor(state.activeThreadId, q.id))) : [];
}

function queueReason(error) {
  const code = error?.code || error?.data?.error?.code;
  if (["external_writer", "writer_conflict"].includes(code) ||
      /already has an active writer|被.{0,30}客户端占用|由.{0,30}客户端执行/i.test(error?.message || "")) {
    return "其他客户端占用此会话，已排队";
  }
  if (["steer_unsupported", "unsupported_steer"].includes(code)) return "此轮不支持实时引导，已排队";
  return "暂时无法实时引导，已排队";
}

function renderQueuedStrip() {
  const strip = $("queuedStrip");
  if (!strip) return;
  const visible = state.queuedTurns.filter((q) => {
    if (!q) return false;
    if (q.needsReview) return true;
    const isNative = q.canCancel === false || (q.source && q.source !== "control");
    return !isNative;
  });
  if (!state.activeThreadId || !visible.length) {
    strip.hidden = true;
    strip.replaceChildren();
    strip._renderedQueue = "";
    return;
  }
  // A repeated snapshot must not detach a button under the user's finger.
  const actions = visible.map(q => queueActions.get(queueKeyFor(state.activeThreadId, q.id)));
  const queueKey = JSON.stringify([state.activeThreadId, visible, actions]);
  if (!strip.hidden && strip._renderedQueue === queueKey) return;
  const opened = strip.querySelector("details[open]")?.dataset.reviewId;
  strip.hidden = false;
  strip.innerHTML = visible.map((q, index) => {
    const action = actions[index];
    const disabled = action ? ' disabled aria-busy="true"' : "";
    const cancel = q.canCancel === false ? "" :
      `<button type="button" class="queued-cancel" data-cancel-queue="${escapeHtml(q.id)}"${disabled}>${action === "cancel" ? "取消中" : "取消"}</button>`;
    if (q.needsReview) {
      const rejected = q.reviewKind === "rejected";
      const title = rejected ? "电脑未接受" : "发送结果待核对";
      const hint = rejected ? "请先处理拒绝原因，再重新排队。" : "请先查看会话。若已收到这条消息，请取消排队，避免重复执行。";
      const resume = q.reviewId && q.canCancel !== false ?
        `<button type="button" class="queued-cancel retry" data-review-queue="${escapeHtml(q.id)}"${disabled}>${action === "resume" ? "恢复中" : rejected ? "重新排队" : "确认未收到，重新排队"}</button>` : "";
      return `<details class="queued-review" data-review-id="${escapeHtml(q.reviewId || "")}" ${q.reviewId && opened === q.reviewId ? "open" : ""}>
        <summary><strong>${title}</strong> · 队列已暂停</summary>
        <p>${escapeHtml(q.text || "")}${q.imageCount ? " · " + escapeHtml(String(q.imageCount)) + " 张图" : ""}</p>
        ${rejected && q.blockedReason ? `<p>${escapeHtml(q.blockedReason)}</p>` : ""}
        <p>${hint}</p>
        <div>${cancel}${resume}</div>
      </details>`;
    }
    return `<div class="queued-item">
      <span class="queued-text">${escapeHtml(q.blockedReason || q.sourceLabel || "排队中")} · ${escapeHtml(q.text || "")}</span>
      ${cancel}
    </div>`;
  }).join("");
  strip._renderedQueue = queueKey;
}

function scrollChatToBottomIfAuto(force = false) {
  const scroller = $("chatScroll");
  if (!scroller) return;
  if (!force && !state.autoScroll) return;
  const view = viewVersion;
  requestAnimationFrame(() => {
    if (view !== viewVersion || (!force && !state.autoScroll)) return;
    // The chat fade fits inside the end padding. Use the true bottom so
    // the last message and running status stay above the faded area.
    scroller.scrollTop = scroller.scrollHeight;
  });
}

function updateComposerButtons() {
  const input = $("promptInput");
  const sendBtn = $("sendBtn");
  if (!input || !sendBtn) return;
  if (showingOpening() || state.loadingThreadId) {
    input.placeholder = "可以先写下一句…";
    $("stopBtn").hidden = true;
    sendBtn.hidden = false;
    sendBtn.disabled = true;
    return;
  }
  const running = isThreadRunning(state.activeThread);
  const observing = running && state.activeThread?.desktopLive;
  const archived = Boolean(state.activeThread?.archived);
  input.placeholder = archived ? "恢复会话后可继续发送" : observing ? "桌面端执行中，可先写草稿…" : running ? "输入实时引导指令…" : "继续补充指令…";
  const hasContent = Boolean(input.value.trim()) || state.chatAttachments.length > 0;
  // Keep one primary action. While typing a live steer, Stop remains
  // accessible without clearing the draft.
  $("stopBtn").hidden = !running || Boolean(observing);
  sendBtn.hidden = !$("stopBtn").hidden && !hasContent;
  sendBtn.disabled = archived || observing || preferenceSaves.has(state.activeThreadId) || chatSends.has(state.activeThreadId) || !hasContent || !state.activeThread ||
    state.activeThread.id !== state.activeThreadId || Boolean(state.loadingThreadId);
}

/* 附件（图片 / 视频 / 音频 / 文档）选择、压缩与上传 */
function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = reader.onabort = () => reject(new Error(`读取文件失败：${file.name || "附件"}`));
    reader.readAsDataURL(file);
  });
}

function compressImageIfNeeded(file, rawDataUrl) {
  return new Promise((resolve) => {
    if (!/^image\/(jpeg|jpg|png|webp)$/i.test(file.type || "") || file.size <= 300 * 1024) {
      resolve(rawDataUrl);
      return;
    }
    const img = new Image();
    img.onload = () => {
      try {
        const maxSide = 1600;
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          const ratio = Math.min(maxSide / width, maxSide / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL("image/jpeg", 0.82);
        resolve(compressed.length < rawDataUrl.length * 0.92 ? compressed : rawDataUrl);
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

async function compressImageToBlob(file) {
  if (!file || !/^image\/(jpeg|jpg|png|webp)$/i.test(file.type || "") || file.size <= 300 * 1024) {
    return null;
  }
  let bmp = null;
  try {
    const maxSide = 1600;
    let width = 0, height = 0, source = null;
    if (typeof globalThis.createImageBitmap === "function") {
      bmp = await globalThis.createImageBitmap(file);
      width = bmp.width;
      height = bmp.height;
      source = bmp;
    } else {
      const objUrl = URL.createObjectURL(file);
      try {
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = objUrl;
        });
        width = img.naturalWidth || img.width;
        height = img.naturalHeight || img.height;
        source = img;
      } finally {
        try { URL.revokeObjectURL(objUrl); } catch {}
      }
    }
    if (!source || !width || !height) return null;
    if (width > maxSide || height > maxSide) {
      const ratio = Math.min(maxSide / width, maxSide / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, width, height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!blob || blob.size <= 0 || blob.size >= file.size * 0.92) return null;
    const baseName = (file.name || "image").replace(/\.(png|webp|jpeg|jpg)$/i, "") + ".jpg";
    return { blob, type: "image/jpeg", name: baseName };
  } catch {
    return null;
  } finally {
    try { bmp?.close?.(); } catch {}
  }
}

// Cover file preparation, gaps between upload chunks, and asynchronous imports.
let draftOperations = 0;
async function holdLineFor(operation) {
  draftOperations++;
  try {
    return await operation;
  } finally {
    draftOperations--;
  }
}

function prewarmChatAttachment(item, threadId) {
  if (!item || !item.file || !threadId || item._preupload) return;
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  item._preuploadAbort = controller;
  const promise = holdLineFor(uploadAttachments(threadId, [item], {
    post: apiPost,
    read: readFileAsDataUrl,
    compress: compressImageIfNeeded,
    compressBlob: compressImageToBlob,
    signal: controller?.signal,
  })).then((res) => {
    if (controller?.signal?.aborted) return null;
    return {
      threadId,
      savedFile: res.savedFiles?.[0] || null,
      image: res.images?.[0] || null,
    };
  }).catch(() => null);
  item._preupload = { threadId, promise };
}

function getAttachList(target) {
  if (target === "new") return state.newAttachments;
  if (target === "wx") return state.wxAttachments;
  return state.chatAttachments;
}

function syncNewSend() {
  if (unconfirmedLaunch?.matches()) showLaunchWarning();
  else $("launchWarning").hidden = true;
  const empty = !$("newPromptInput").value.trim() && !state.newAttachments.length;
  $("submitNewTaskBtn").classList.toggle("is-empty", empty);
}

// Files already captured on the PC are references, not phone File objects.
// Derive the strip from the same lines the sender uses, including restored drafts.
function wxDraftRefs(target) {
  if (target !== "chat" && target !== "new") return [];
  const input = $(target === "chat" ? "promptInput" : "newPromptInput");
  if (!input?.value.includes("[电脑微信采集")) return [];
  return input.value.split("\n").flatMap((line, index) => {
    if (!line.startsWith("[电脑微信采集")) return [];
    const m = line.match(UPLOAD_NOTE_LINE_RE);
    return m ? [{ index, line, name: m[1], sizeLabel: m[2] }] : [];
  });
}

function syncWxDraftRefs(input) {
  const target = input?.id === "newPromptInput" ? "new" : input?.id === "promptInput" ? "chat" : "";
  if (!target) return;
  const strip = $(target + "AttachStrip");
  if (!strip || (!strip._wxRefs?.length && !input.value.includes("[电脑微信采集"))) return;
  const refs = wxDraftRefs(target);
  if (refs.length !== strip._wxRefs?.length ||
      refs.some((ref, i) => ref.line !== strip._wxRefs[i].line || ref.index !== strip._wxRefs[i].index)) {
    renderAttachStrip(target);
  }
}

function renderAttachStrip(target) {
  if (target === "new") syncNewSend();
  const strip = $(target === "new" ? "newAttachStrip" : (target === "wx" ? "wxAttachStrip" : "chatAttachStrip"));
  if (!strip) return;
  const list = getAttachList(target);
  const refs = strip._wxRefs = wxDraftRefs(target);
  if (!list.length && !refs.length) {
    strip.hidden = true;
    strip.innerHTML = "";
    if (target === "chat") updateComposerButtons();
    return;
  }
  strip.hidden = false;
  strip.innerHTML = refs.map((ref, i) => {
    const meta = getFileTypeMeta(ref.name);
    return `<div class="attach-chip" title="${escapeHtml(ref.name)}">
      <span class="file-badge is-sm tone-${escapeHtml(meta.tone)}">${escapeHtml(meta.badge)}</span>
      <div class="attach-meta"><span class="attach-name">${escapeHtml(ref.name)}</span>
      <span class="attach-size">电脑端 · ${escapeHtml(ref.sizeLabel)}</span></div>
      <button type="button" class="attach-remove" data-wx-ref="${i}" aria-label="移除引用 ${escapeHtml(ref.name)}">×</button>
    </div>`;
  }).join("") + list.map((item) => {
    const isImg = item.isImage && item.previewUrl;
    if (isImg) {
      return `
        <div class="attach-chip is-image" data-attach-id="${escapeHtml(item.id)}" title="${escapeHtml(item.name)}">
          <img class="attach-thumb-sq" src="${escapeHtml(item.previewUrl)}" alt="${escapeHtml(item.name)}" />
          <button type="button" class="attach-remove" data-remove-attach="${escapeHtml(item.id)}" data-attach-target="${target}" aria-label="移除图片">×</button>
        </div>
      `;
    }
    const fMeta = getFileTypeMeta(item.name || "");
    return `
      <div class="attach-chip" data-attach-id="${escapeHtml(item.id)}">
        <span class="file-badge is-sm tone-${escapeHtml(fMeta.tone)}" aria-hidden="true">${escapeHtml(fMeta.badge)}</span>
        <div class="attach-meta">
          <span class="attach-name">${escapeHtml(item.name)}</span>
          <span class="attach-size">${escapeHtml(formatAttachBytes(item.size))}</span>
        </div>
        <button type="button" class="attach-remove" data-remove-attach="${escapeHtml(item.id)}" data-attach-target="${target}" aria-label="移除附件">×</button>
      </div>
    `;
  }).join("");
  if (target === "chat") updateComposerButtons();
}

// Inline previews need memory on both sides. These budgets only affect how
// pictures are presented to the model, never whether the files can be uploaded.
const inlineImageBudget = 60 * 1024 ** 2;
const inlineImageSize = 40 * 1024 ** 2;
async function addAttachments(target, fileList, { camera = false } = {}) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const list = getAttachList(target);
  const MAX_FILES = 10;

  for (const file of files) {
    if (list.length >= MAX_FILES) {
      showToast(`最多同时添加 ${MAX_FILES} 个附件`);
      break;
    }
    if (!fitsShare(list, [file])) {
      showToast("无法读取附件大小，请重新选择", 2800);
      continue;
    }
    const mime = String(file.type || "").toLowerCase();
    const imageExtension = /\.(png|jpe?g|webp|gif|bmp|heic)$/i.exec(file.name)?.[1].toLowerCase().replace(/^jpg$/, "jpeg");
    // Large originals travel as files. Avoid decoding a huge image or encoding
    // a second copy as an in-memory data URL for the optimistic chat bubble.
    const imageBytes = list.reduce((sum, item) => sum + (item.isImage ? item.size : 0), 0);
    const isImage = file.size > 0 && file.size <= inlineImageSize && imageBytes + file.size <= inlineImageBudget
      && (mime.startsWith("image/") || Boolean(imageExtension));
    const isVideo = mime.startsWith("video/") || /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(file.name);
    const isAudio = mime.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(file.name);
    const previewUrl = isImage ? URL.createObjectURL(file) : "";
    const entry = {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      file,
      name: file.name || "未命名文件",
      type: isImage && !mime.startsWith("image/") ? "image/" + imageExtension : mime || "application/octet-stream",
      size: file.size || 0,
      isImage,
      isVideo,
      isAudio,
      previewUrl,
    };
    list.push(entry);
    // One common camera shot or screenshot can be prepared while typing.
    // No network access here. Avoid pre-decoding a gallery of big originals.
    if ((target === "new" || camera) && files.length === 1 && isImage && file.size > 300 * 1024) {
      void prepareSelectedPhoto(file);
    }
    // Each chunked upload already runs four workers. Do not launch forty
    // concurrent requests when ten movies are selected together.
    if (!camera && target === "chat" && state.activeThreadId &&
        (file.size < 4 * 1024 ** 2 || !list.some(a => a._preupload && a.size >= 4 * 1024 ** 2))) {
      prewarmChatAttachment(entry, state.activeThreadId);
    }
  }
  renderAttachStrip(target);
}

function removeAttachment(target, id) {
  const list = getAttachList(target);
  const idx = list.findIndex((item) => item.id === id);
  if (idx < 0) return;
  const [removed] = list.splice(idx, 1);
  try { removed?._preuploadAbort?.abort(); } catch {}
  if (removed?.previewUrl) {
    try { URL.revokeObjectURL(removed.previewUrl); } catch {}
  }
  renderAttachStrip(target);
}

function clearAttachments(target) {
  const list = getAttachList(target);
  for (const item of list) {
    try { item?._preuploadAbort?.abort(); } catch {}
    if (item?.previewUrl) {
      try { URL.revokeObjectURL(item.previewUrl); } catch {}
    }
  }
  list.length = 0;
  renderAttachStrip(target);
}

async function uploadAndPrepareAttachments(threadId, items, { firstTurn = false } = {}) {
  if (!items.length) return { images: [], extraText: "", savedFiles: [] };
  const resolvedTid = threadId || "";
  const preResults = new Array(items.length).fill(null);
  const missingIndices = [];

  // Reuse silent background pre-uploads started right after picking files so clicking Send feels instant.
  const preTimer = setTimeout(() => {
    if (resolvedTid && state.activeThread?.id === resolvedTid) {
      showToast(items.length === 1 ? `正在上传 ${items[0].name}…` : `正在上传 ${items.length} 个附件…`, 2200);
    }
  }, 260);
  try {
    await Promise.all(items.map(async (item, idx) => {
      if (resolvedTid && item?._preupload && item._preupload.threadId === resolvedTid) {
        const res = await item._preupload.promise;
        if (res && res.savedFile && (!item.isImage || res.image)) {
          preResults[idx] = res;
          return;
        }
      }
      missingIndices.push(idx);
    }));

    const images = [];
    const savedFiles = new Array(items.length).fill(null);
    if (missingIndices.length) {
      const missingItems = missingIndices.map((idx) => items[idx]);
      const totalSize = missingItems.reduce((size, item) => size + item.file.size, 0);
      const uploaded = await holdLineFor(uploadAttachments(resolvedTid, missingItems, {
        post: apiPost,
        read: readFileAsDataUrl,
        compress: compressImageIfNeeded,
        firstTurn,
        compressBlob: file => preparedPhotos.get(file) || compressImageToBlob(file),
        progress: (bytes, size = totalSize) => {
          if (firstTurn && newLaunch && !newLaunch.posted && size > 0) {
            const pct = Math.min(99, Math.floor(100 * bytes / size));
            setOpeningStatus("发送中 " + pct + "%");
          }
          if (resolvedTid && state.activeThread?.id === resolvedTid && bytes < size) {
            showToast(`正在上传附件 ${Math.floor(100 * bytes / size)}%`, 1600);
          }
        },
      }));
      let imgCursor = 0;
      missingIndices.forEach((origIdx, localIdx) => {
        const src = items[origIdx];
        savedFiles[origIdx] = uploaded.savedFiles[localIdx] || null;
        if (src?.isImage && src.file?.size) {
          const imgObj = uploaded.images[imgCursor++];
          if (imgObj) preResults[origIdx] = { savedFile: savedFiles[origIdx], image: imgObj };
        }
      });
    }

    for (let i = 0; i < items.length; i += 1) {
      if (!savedFiles[i] && preResults[i]?.savedFile) savedFiles[i] = preResults[i].savedFile;
      if (items[i]?.isImage && preResults[i]?.image) images.push(preResults[i].image);
    }

    const fileNotes = [];
    const nonImageSaved = [];
    savedFiles.forEach((saved, idx) => {
      const src = items[idx];
      if (!src?.isImage && saved?.path) {
        const kind = src?.isVideo ? "视频" : src?.isAudio ? "音频" : "文件";
        const sizeStr = formatAttachBytes(saved.size ?? src?.size ?? 0);
        fileNotes.push(`[附件${kind}] ${saved.name} (${sizeStr}) -> ${saved.path}`);
        nonImageSaved.push({
          name: saved.name || src?.name || "附件",
          path: saved.path,
          sizeLabel: sizeStr,
        });
      }
    });
    return {
      images,
      extraText: fileNotes.length ? `\n\n${fileNotes.join("\n")}` : "",
      savedFiles: nonImageSaved,
    };
  } finally {
    clearTimeout(preTimer);
  }
}

// Modern ArkWeb grows the field directly, including IME composition. Older
// engines need a measurement after a hidden draft is restored or rewrapped.
const contentSizedInput = window.CSS?.supports?.("field-sizing", "content");
function resizeTextarea(el) {
  syncWxDraftRefs(el);
  if (!el || contentSizedInput || !el.clientWidth) return;
  const top = el.scrollTop;
  el.style.height = "auto";
  el.style.height = (el.scrollHeight + 1) + "px";
  if (el.selectionStart === el.value.length) el.scrollTop = el.scrollHeight;
  else el.scrollTop = top;
}

function bindComposerSizing() {
  const editors = [$("promptInput"), $("newPromptInput")];
  let frame = 0;
  let viewportChanged = false;
  const resize = event => {
    if (event?.type === "input") syncWxDraftRefs(event.target);
    else viewportChanged = true;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (viewportChanged) {
        viewportChanged = false;
        const height = window.visualViewport?.height || window.innerHeight;
        const rows = Math.max(2, Math.min(7, Math.floor((height * .29 - 8) / 24)));
        document.documentElement.style.setProperty("--editor-limit", (rows * 24 + 8) + "px");
      }
      if (!contentSizedInput) {
        for (const el of editors) resizeTextarea(el);
        return;
      }
      // Field sizing changes the box but can leave the caret below it when
      // the keyboard opens. Leave selections and mid-draft edits alone.
      const el = document.activeElement;
      if (editors.includes(el) && el.selectionStart === el.value.length) el.scrollTop = el.scrollHeight;
    });
  };
  window.addEventListener("resize", resize, { passive: true });
  window.visualViewport?.addEventListener("resize", resize, { passive: true });
  for (const el of editors) {
    if (contentSizedInput) el.addEventListener("input", resize);
    el.addEventListener("focus", resize);
    el.addEventListener("compositionend", resize);
  }
  document.fonts?.ready.then(resize);
  resize();
}

/* 通用精简选择器（模型 / 思考强度 / 权限） */
let pickerOwner = null;
let unmountEffort = null;

function contextStillOpen(ctx) {
  if (!ctx) return false;
  if (ctx.scope === "new" && $("newSheetBackdrop").hidden) return false;
  const now = controlContext(ctx.scope);
  return now && now.provider === ctx.provider && now.threadId === ctx.threadId && now.profileId === ctx.profileId;
}

function pickerSummary(ctx, permission = false) {
  const { provider, title, cwd } = ctx;
  const project = shortDirName(cwd);
  return `<div class="picker-summary">${brandIconHtml(provider, "is-sm")}
    <strong>${escapeHtml(permission ? title : providerName(provider))}</strong>
    ${permission ? "<small>仅本会话</small>" : project ? `<span>· ${escapeHtml(project)}</span>` : ""}
  </div>`;
}

function pickerOption(value, label, note, selected, symbol = "", tag = "") {
  return `<button type="button" class="picker-opt ${selected ? "is-selected" : ""}" aria-pressed="${selected}" data-pick-val="${escapeHtml(value)}">
    ${symbol ? icon(symbol, 20, "option-symbol") : ""}
    <span class="picker-opt-main">
      <span class="picker-opt-title">${escapeHtml(label)}${tag ? `<small>${tag}</small>` : ""}</span>
      ${note ? `<span class="picker-opt-desc">${escapeHtml(note)}</span>` : ""}
    </span>${selected ? `<span class="picker-opt-check">${icon("check", 14)}</span>` : ""}
  </button>`;
}

function placeEffort() {
  if (!pickerOwner || !state.pickerMode.endsWith("-effort")) return;
  const anchor = $(pickerOwner.scope + "ModelChip");
  const panel = $("pickerSheetBackdrop");
  const viewport = panel.getBoundingClientRect();
  const rect = anchor.getBoundingClientRect();
  const right = Math.max(10, Math.min(viewport.width - 330, viewport.right - rect.right));
  panel.style.setProperty("--effort-right", Math.round(right) + "px");
  const bottom = Math.max(12, Math.min(viewport.height - 134, viewport.bottom - rect.top + 9));
  panel.style.setProperty("--effort-bottom", Math.round(bottom) + "px");
}

function showEffort(ctx) {
  const { scope, choices, title } = ctx;
  if (!choices.levels.length) {
    closePickerSheet();
    showToast("当前模型没有可调的思考档位");
    return;
  }
  const chip = $(scope + "ModelChip");
  const root = $("pickerOptionsList");
  $("pickerSheetBackdrop").classList.add("is-effort");
  $("pickerSheetBackdrop").hidden = false;
  $("pickerSheetTitle").textContent = "思考强度";
  chip.setAttribute("aria-expanded", "true");
  unmountEffort = mountEffort(root, {
    choices, model: title, label: effortShortLabel, speed: ctx.speed,
    onSpeed: () => void chooseSpeed(ctx),
    onModel: () => void openPickerSheet(scope + "-model"),
    preview: value => {
      chip.dataset.preview = value;
      $(scope + "ControlsRow").dataset.tone = effortTone(value);
      $(scope + "EffortLabel").textContent = effortShortLabel(value);
    },
    commit: value => void applyPickerValue(value),
  });
  placeEffort();
  window.addEventListener("resize", placeEffort);
  window.visualViewport?.addEventListener("resize", placeEffort);
  const slider = root.querySelector("input");
  (slider.disabled ? root.querySelector("button") : slider).focus({ preventScroll: true });
}

function explainSpeed(ctx) {
  const entry = findModelEntry(ctx.provider, ctx.modelId, ctx.profileId);
  const message = !entry ? "模型列表暂时不可用，请检查连接后再点闪电" :
    Array.isArray(entry.serviceTiers) ? "当前模型或账号仅支持标准速度" :
    "电脑端版本较旧。请在所有会话空闲后更新后台，再点闪电。";
  showToast(message, 3800);
}

async function chooseSpeed(ctx) {
  if (!contextStillOpen(ctx) || !ctx.speed) return closePickerSheet();
  // An older host omitted the catalog. Recheck on this tap, not through a
  // second empty sheet. Never charge a faster tier on a late catalog change.
  if (!ctx.speed.supported) {
    const button = $("pickerOptionsList").querySelector(".effort-fast");
    if (!button || button.disabled) return;
    const version = pickerVersion;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    try {
      await ensureModelsLoaded(ctx.provider, { profileId: ctx.profileId, force: true });
    } finally {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
    if (version !== pickerVersion || !contextStillOpen(ctx)) return;
    const now = controlContext(ctx.scope);
    if (now.modelId !== ctx.modelId || now.choices.current !== ctx.choices.current ||
        now.permission !== ctx.permission || !now.speed) return closePickerSheet();
    if (!now.speed.supported) return explainSpeed(now);
    // Show the newly discovered state. The next explicit tap changes it.
    await openPickerSheet(ctx.scope + "-effort");
    if (contextStillOpen(now) && state.pickerMode === ctx.scope + "-effort")
      showToast("速度已更新，再点闪电切换");
    return;
  }
  const { choices, current } = ctx.speed;
  if (choices.length > 2) return openPickerSheet(ctx.scope + "-speed");
  state.pickerMode = ctx.scope + "-speed";
  return applyPickerValue(choices.find(item => item.id !== current.id).id);
}

function renderSpeedChoices(ctx, list) {
  if (!ctx.speed?.supported) {
    closePickerSheet();
    explainSpeed(ctx);
    return;
  }
  const { choices, current } = ctx.speed;
  list.innerHTML = choices.map(item => pickerOption(item.id, item.name,
    item.note, item.id === current.id, item.id === "default" ? "clock" : "lightning")).join("");
  list.insertAdjacentHTML("beforeend", '<div class="speed-unavailable">从下一轮开始生效，当前任务继续运行。</div>');
}

async function openPickerSheet(mode) {
  if (state.pickerMode) closePickerSheet(false);
  const [scope, type] = mode.split("-");
  let ctx = controlContext(scope);
  if (!contextStillOpen(ctx) || preferenceSaves.has(ctx.threadId)) return;
  closeActionSheet();
  const version = ++pickerVersion;
  const { provider, profileId } = ctx;
  state.pickerMode = mode;
  pickerOwner = ctx;
  const title = $("pickerSheetTitle");
  const sub = $("pickerSheetSub");
  const list = $("pickerOptionsList");
  const frame = $("pickerSheetBackdrop");
  const permission = type === "perm";
  if (permission) $(scope + "PermissionBtn").setAttribute("aria-expanded", "true");
  sub.hidden = type === "effort";
  if (type !== "effort") {
    frame.classList.toggle("is-speed", type === "speed");
    title.textContent = permission ? "执行权限" : type === "speed" ? "模型速度" : "选择模型";
    sub.innerHTML = pickerSummary(ctx, permission);
    frame.hidden = false;
    list.scrollTop = 0;
    $("closePickerSheetBtn").focus({ preventScroll: true });
  }
  if (permission) {
    list.innerHTML = PERMISSION_OPTIONS.map(opt => pickerOption(opt.id, permissionName[opt.id],
      opt.desc.replace("（推荐）", ""), opt.id === ctx.permission, permissionIcon[opt.id],
      opt.id === "workspace" ? "推荐" : "")).join("");
    return;
  }
  // Draw an already known slider immediately. A stale-while-visible
  // refresh must never replace a moving thumb or a tapped model.
  const cached = state.modelsByProvider.get(provider + ":" + profileId);
  if (type === "effort" && ctx.choices.levels.length) {
    showEffort(ctx);
    void ensureModelsLoaded(provider, { profileId });
    return;
  }
  if (!cached?.length) list.innerHTML = '<div class="empty-state">正在读取模型…</div>';
  const models = cached?.length ? cached : await ensureModelsLoaded(provider, { profileId });
  if (version !== pickerVersion) return;
  if (!contextStillOpen(ctx)) return closePickerSheet();
  ctx = pickerOwner = controlContext(scope);
  if (type === "effort") {
    showEffort(ctx);
    return;
  }
  if (type === "speed") return renderSpeedChoices(ctx, list);
  list.innerHTML = models.map(m => {
    const levels = effortChoices(m).levels;
    const note = levels.length ? "思考 · " + levels.map(effortShortLabel).join(" / ") : m.description || "";
    return pickerOption(m.id, shortModelDisplay(provider, m.id, profileId).replace(/^(GPT-\d+(?:\.\d+)?)-(Astra|Sol)\b/i, "$1 $2"),
      note, m.id === ctx.modelId, "", m.isDefault ? "默认" : "");
  }).join("") || `<button type="button" class="inline-retry-btn" data-pick-mode="${scope}-model">暂无模型，重新加载</button>`;
  const current = list.querySelector(".is-selected");
  if (current && current.offsetTop > list.clientHeight) list.scrollTop = current.offsetTop - list.clientHeight / 3;
}

function closePickerSheet(restore = true) {
  pickerVersion++;
  const ctx = pickerOwner;
  const mode = state.pickerMode;
  pickerOwner = null;
  $("pickerSheetBackdrop").hidden = true;
  $("pickerSheetBackdrop").classList.remove("is-effort", "is-speed");
  state.pickerMode = "";
  const dispose = unmountEffort;
  unmountEffort = null;
  if (dispose) {
    window.removeEventListener("resize", placeEffort);
    window.visualViewport?.removeEventListener("resize", placeEffort);
    dispose();
  }
  if (dispose && ctx) {
    const chip = $(ctx.scope + "ModelChip");
    chip.setAttribute("aria-expanded", "false");
    delete chip.dataset.preview;
    paintChips(controlContext(ctx.scope));
  }
  if (ctx && mode.endsWith("-perm")) $(ctx.scope + "PermissionBtn").setAttribute("aria-expanded", "false");
  if (restore && ctx) {
    $(ctx.scope + (mode.endsWith("-perm") ? "PermissionBtn" : "ModelChip"))?.focus({ preventScroll: true });
  }
}

function confirmPermission(value, ctx) {
  const turbo = value === "turbo";
  const live = ctx.scope === "chat";
  const warning = turbo && live
    ? "这会立即放行本会话当前所有待审批操作，之后也允许自动改文件和执行命令。"
    : "允许在本会话自动修改文件、执行命令，操作时将不再逐项向你确认。";
  $("pickerSheetTitle").textContent = "启用" + permissionName[value] + "？";
  $("pickerOptionsList").innerHTML = `<div class="permission-warning">
    ${icon("warn", 20)}<p>${warning}</p>
    <div><button type="button" class="secondary-full-btn" data-pick-mode="${ctx.scope}-perm">取消</button>
    <button type="button" class="primary-full-btn" data-confirm-permission="${value}">确认启用</button></div>
  </div>`;
  $("pickerOptionsList").querySelector("[data-pick-mode]").focus({ preventScroll: true });
}

async function applyPickerValue(value, confirmed = false) {
  const mode = state.pickerMode;
  const ctx = pickerOwner;
  if (!mode || !value || !contextStillOpen(ctx)) return closePickerSheet();
  const { scope, threadId, provider, profileId } = ctx;
  const type = mode.split("-")[1];
  if (scope === "chat" && (type === "speed" || type === "perm") && modelSync.pending(threadId)) {
    const version = pickerVersion;
    const accepted = await modelSync.settled(threadId);
    if (version !== pickerVersion || !contextStillOpen(ctx)) return;
    if (!accepted) return closePickerSheet();
  }
  const now = controlContext(scope);
  if (now.modelId !== ctx.modelId || now.permission !== ctx.permission ||
      now.choices.current !== ctx.choices.current || now.speed?.current.id !== ctx.speed?.current.id || preferenceSaves.has(threadId)) {
    closePickerSheet();
    showToast("会话配置已变化，请重新选择");
    return;
  }
  if (type === "speed" && (!now.speed?.supported || !now.speed.choices.some(s => s.id === value))) return closePickerSheet();
  if (type === "model" && value === ctx.modelId) return closePickerSheet();
  if (type === "perm" && !PERMISSION_OPTIONS.some(p => p.id === value)) return;
  if (type === "perm" && !confirmed && ["full", "turbo"].includes(value) && value !== ctx.permission) {
    confirmPermission(value, ctx);
    return;
  }
  closePickerSheet();
  if ((type === "perm" && value === ctx.permission) || (type === "effort" && value === ctx.choices.current) ||
      (type === "speed" && value === ctx.speed.current.id)) return;
  const entry = findModelEntry(provider, type === "model" ? value : ctx.modelId, profileId);
  if (type === "model" && !entry) return showToast("该模型已不可用，请重新选择");
  const t = scope === "chat" ? modelSync.project(state.activeThread) : { reasoningEffort: state.newEffort };
  const change = type === "speed"
    ? { serviceTier: value, model: ctx.modelId }
    : preferenceChange(type, value, t, entry);
  const speedMsg = type === "speed" ? (value === "default" ?
    "已恢复标准速度" : "已选择" + ctx.speed.choices.find(s => s.id === value).badge + "加速，会消耗更多额度") : "";
  if (!change) return showToast("此档位不可用，请重新选择");
  if (scope === "new") {
    if (change.model && change.model !== state.newModel) state.newServiceTier = "";
    if (change.serviceTier) state.newServiceTier = change.serviceTier;
    if (speedMsg) showToast(speedMsg);
    if (change.model) state.newModel = change.model;
    if (change.effort !== undefined) state.newEffort = change.effort;
    if (change.permissionMode) state.newPermissionMode = change.permissionMode;
    renderNewControlChips();
    return;
  }

  if (type === "model" || type === "effort") {
    return holdLineFor(modelSync.select(threadId, change));
  }

  // Keep commands on the last acknowledged preferences until this round trip
  // finishes. Never write the result of a different thread into the open view.
  preferenceSaves.add(threadId);
  renderChatControlChips();
  updateComposerButtons();
  try {
    const res = await apiPost("/api/thread/prefs", { threadId, ...change });
    invalidateSnapshot(threadId);
    const saved = res?.prefs || {};
    if (change.permissionMode && (res?.ok === false || saved.permissionMode !== change.permissionMode ||
        (res.threadId && res.threadId !== threadId))) {
      throw Object.assign(new Error("电脑端没有确认权限更改"), { uncertain: true });
    }
    if (change.serviceTier && saved.serviceTier !== change.serviceTier) throw new Error("电脑端没有确认速度更改");
    if (state.activeThread?.id === threadId) {
      const current = state.activeThread;
      if (change.model && change.model !== current.model) current.serviceTier = "";
      if (saved.serviceTier !== undefined) current.serviceTier = saved.serviceTier;
      if (speedMsg) showToast(speedMsg);
      if (change.model) current.model = saved.model || change.model;
      if (change.permissionMode) {
        current.permissionMode = saved.permissionMode;
        if (!res.autoApprovedCount) showToast("会话权限已保存 · " + permissionName[saved.permissionMode]);
      }
      current.reasoningEffort = saved.reasoningEffort ?? change.effort ?? current.reasoningEffort;
      if (res?.autoApprovedCount > 0) showToast(`已切换并自动放行 ${res.autoApprovedCount} 项待审批`);
    }
  } catch (err) {
    if (state.activeThread?.id === threadId) {
      showToast(err.uncertain ? "未收到配置回执，正在核对" : `配置保存失败：${err.message}`);
      if (err.uncertain) void loadActiveThread(threadId);
    }
  } finally {
    preferenceSaves.delete(threadId);
    if (state.activeThread?.id === threadId) {
      renderChatControlChips();
      updateComposerButtons();
    }
  }
}

function applyLoadedThreadData(threadId, data, { forceScroll = false, fromCache = false } = {}) {
  if (!data || threadId !== state.activeThreadId) return;
  const threadObj = { ...(data.thread || data) };
  // Keep valid history and approval/queue updates, but never let a lagging
  // activity snapshot replace a newer live turn, its text, or its checklist.
  if (previousCodexTurn(threadId, data.activity?.turnId || data.streaming?.turnId)) {
    data = { ...data, activity: null, streaming: null, plan: null, activityCursor: "" };
    threadObj.live = state.livePhaseByThread.has(threadId);
  } else if (previousCodexTurn(threadId, data.streaming?.turnId)) {
    data = { ...data, streaming: null };
  }
  const turns = Array.isArray(threadObj?.turns) ? threadObj.turns : [];
  const lastTurn = turns.length ? turns[turns.length - 1] : null;
  const hasExplicitLiveFlag = typeof threadObj?.live === "boolean";
  const activityStatus = String(data.activity?.status || "").trim();
  const hasActiveActivity = activityStatus === "running" || activityStatus === "inProgress";
  const hasExplicitNonRunningActivity = Boolean(activityStatus && !hasActiveActivity);
  const hasStreamingEvidence = Boolean(data.streaming && (data.streaming.text || data.streaming.thought));
  const hasRealRunningEvidence = Boolean(hasActiveActivity || hasStreamingEvidence);
  const rawServerRunning = hasExplicitLiveFlag
    ? Boolean(threadObj.live || hasRealRunningEvidence)
    : Boolean(hasRealRunningEvidence || (!hasExplicitNonRunningActivity && lastTurn?.status === "inProgress"));

  // 先核对乐观消息是否已落盘，再决定是否需要保留“正在处理”保护
  reconcilePendingUserMessages({ ...threadObj, id: threadId }, turns);
  const sendProtected = isThreadSendProtected(threadId, { windowMs: 45_000 });
  const falseStreak = Number(state.liveFalseStreakByThread.get(threadId) || 0);
  // 若轮询已连续确认 activity=false，而 /api/thread 仅残留无 activity/无 inProgress 的僵尸 live=true，不再反向拉活
  const serverRunning = rawServerRunning && !(falseStreak >= 2 && !hasRealRunningEvidence);
  const keepDebouncedLive = Boolean(
    !serverRunning
    && state.activeThread?.id === threadId
    && state.livePhaseByThread.has(threadId)
    && falseStreak < 2,
  );

  const prevTurns = (state.activeThread?.id === threadId && Array.isArray(state.activeThread?.turns)) ? state.activeThread.turns : [];
  const prevLastItems = prevTurns.length && Array.isArray(prevTurns[prevTurns.length - 1]?.items)
    ? prevTurns[prevTurns.length - 1].items.length
    : 0;
  const nextLastItems = Array.isArray(lastTurn?.items) ? lastTurn.items.length : 0;
  const turnsAdvanced = state.activeThread?.id === threadId && (turns.length > prevTurns.length || nextLastItems > prevLastItems);

  if (serverRunning) {
    threadObj.live = true;
    const activeId = data.activity?.turnId || data.streaming?.turnId;
    if (activeId) {
      if (threadObj.provider === "codex") rememberCodexTurn(threadId, activeId);
      state.streamingTurnId = activeId;
    }
    state.liveFalseStreakByThread.delete(threadId);
    ensureLiveStartedAt(threadId, Number(lastTurn?.startedAt || 0));
    const actPhase = String(data.activity?.phase || "").trim();
    if (actPhase) {
      noteReceipt(threadId, data.activity, Date.now(), fromCache);
      state.livePhaseByThread.set(threadId, formatLivePhaseLabel(actPhase, threadObj?.provider));
    } else if (!state.livePhaseByThread.has(threadId)) {
      state.livePhaseByThread.set(threadId, `${providerName(threadObj?.provider)} 正在处理…`);
    }
    if (state.retiringLiveText && (turnsAdvanced || isTextAlreadyPersistedInTurns(turns, state.streamingText))) {
      state.streamingText = "";
      state.retiringLiveText = false;
    }
    if (state.retiringLiveThought && (turnsAdvanced || isThoughtAlreadyPersistedInTurns(turns, state.streamingThought))) {
      state.streamingThought = "";
      state.retiringLiveThought = false;
    }
  } else if (sendProtected || keepDebouncedLive) {
    // 发送请求仍在加载会话上下文，或仅有单次瞬态抖动：保持运行态防“正在处理”闪消失
    threadObj.live = true;
  } else {
    // 服务端已明确结束且最新 turns 已拿到：与下文 renderChatStream() 同帧无缝替换，杜绝空窗闪烁
    threadObj.live = false;
    const preservedStreak = falseStreak >= 2 ? falseStreak : 0;
    clearLiveTrackingForThread(threadId);
    if (preservedStreak) state.liveFalseStreakByThread.set(threadId, preservedStreak);
    state.streamingText = "";
    state.streamingThought = "";
    state.streamingTurnId = "";
    state.streamingItemId = state.streamingThoughtId = state.streamingItemPhase = "";
    state.retiringLiveText = false;
    state.retiringLiveThought = false;
  }
  chatHistory.sync(turns, data.nextCursor);
  updateHistoryControl();
  state.activeThread = threadObj;
  loadOriginalForDisplay(threadObj);
  state.loadingThreadId = "";
  if (typeof data.activityCursor === "string" && data.activityCursor) {
    state.activityCursor = data.activityCursor;
  }
  applyQueueSnapshot(data.queuedTurns);
  if (Array.isArray(data.pendingRequests)) {
    const others = state.pendingRequests.filter((r) => r.threadId !== threadId);
    state.pendingRequests = [...others, ...data.pendingRequests];
  }
  if (typeof data.streaming?.text === "string" && data.streaming.text && !state.streamingText &&
      !isSteerReplay(threadId, "text", data.streaming.text, data.streaming.itemId) &&
      !isTextAlreadyPersistedInTurns(turns, data.streaming.text)) {
    state.streamingText = data.streaming.text;
    state.streamingItemId = data.streaming.itemId || "";
  }
  readSnapshotPlan(threadId, data);
  renderChatHeader();
  renderChatStream();
  renderTaskPlanDock();
  renderApprovalDock();
  renderQueuedStrip();
  if (forceScroll) scrollChatToBottomIfAuto(true);
  if (threadObj?.provider) {
    void ensureModelsLoaded(threadObj.provider).then(() => {
      if (state.activeThreadId === threadId) renderChatControlChips();
    }).catch(() => {});
  }
}

/* 页面切换 */
// Draft files stay in this page only. A response for A never clears the
// editor or revokes object URLs belonging to B, even on a quick A-B-A switch.
const chatDrafts = new Map();
const heldDrafts = new Map();
const chatSends = new Set();
function currentDraft() {
  return { text: $("promptInput")?.value || "", attachments: state.chatAttachments.slice() };
}

function showDraft(draft) {
  const input = $("promptInput");
  input.value = draft?.text || "";
  state.chatAttachments = draft?.attachments || [];
  resizeTextarea(input);
  renderAttachStrip("chat");
}

function updateDraftRecovery(threadId) {
  const button = $("recoverChatDraft");
  if (button) button.hidden = !heldDrafts.get(threadId)?.length;
}

function switchDraft(threadId) {
  const previous = state.activeThreadId;
  if (previous === threadId) return;
  // The provisional editor is already the live one. Never write its value
  // again while a keyboard has an active composition or selected text.
  if (!previous && newLaunch?.handoff === threadId) {
    updateDraftRecovery(threadId);
    return;
  }
  const draft = currentDraft();
  if (previous && (draft.text || draft.attachments.length)) chatDrafts.set(previous, draft);
  showDraft(chatDrafts.get(threadId));
  chatDrafts.delete(threadId);
  updateDraftRecovery(threadId);
}

function restoreUnsentDraft(threadId, draft, uncertain = false) {
  const active = state.activeThreadId === threadId;
  const editor = active ? currentDraft() : chatDrafts.get(threadId);
  if (!uncertain && !editor?.text && !editor?.attachments.length) {
    if (active) showDraft(draft);
    else chatDrafts.set(threadId, draft);
    return;
  }
  const list = heldDrafts.get(threadId) || [];
  list.push(draft);
  heldDrafts.set(threadId, list);
  if (active) updateDraftRecovery(threadId);
}

function releaseDraft(draft) {
  for (const item of draft.attachments) {
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
  }
}

function selectView(threadId) {
  recoveryView = null;
  closeActionSheet();
  if (!$("notifySheetBackdrop").hidden) closeNotifySheet();
  if (!$("quotaSheetBackdrop").hidden) closeQuotaSheet();
  if (!$("connSheetBackdrop").hidden) closeConnSheet();
  if (!$("skinSheetBackdrop").hidden) closeSkinSheet();
  if (!$("wechatImportBackdrop").hidden) closeWechatImportSheet();
  if (!$("newSheetBackdrop").hidden) closeNewSheet();
  if (state.activeThreadId !== threadId) {
    approvalRenderKey = "";
    $("approvalReopen").hidden = $("approvalSheet").hidden = $("approvalDock").hidden = true;
    $("approvalDock").replaceChildren();
  }
  tracePages.clear();
  const traceStream = $("chatStream");
  if (traceStream) {
    traceStream.__traceGroups = null;
    traceStream.__replyTexts = null;
    traceStream.__openTraces?.clear();
  }
  chatHistory = createHistory();
  updateHistoryControl();
  galleryPositions.clear();
  closeLightbox();
  viewVersion++;
  snapshotVersion++;
  reloadActiveTimer.cancel();
  if (state.activeThreadId) state.prefetchInFlight.delete(state.activeThreadId);
  if (state.pickerMode?.startsWith("chat-")) closePickerSheet();
  switchDraft(threadId);
  state.activeThreadId = threadId;
  paintContextRing(threadId);
  state.streamingItemId = "";
  state.streamingItemPhase = "";
  state.activeThread = null;
  state.queuedTurns = [];
  state.threadReloadInFlight = "";
  state.pendingReloadAfterFlight = false;
  state.loadingThreadId = "";
  state.lastThreadReloadAt = 0;
  updateComposerButtons();
}

function showHomeView({ pushState = false } = {}) {
  exitAnyFullscreen();
  if ($("filePreviewModal") && !$("filePreviewModal").hidden) {
    closeFilePreviewModal({ syncHistory: false });
  }
  if ($("mediaLightbox") && !$("mediaLightbox").hidden) {
    closeLightbox();
  }
  // The outgoing transcript remains on screen for the back animation.
  // Detach players now, but keep their space until the transcript is cleared.
  const playerSizes = Array.from($("chatStream")?.querySelectorAll("video, audio") || [],
    player => [player, player.offsetWidth, player.offsetHeight]);
  releaseMediaElements($("chatStream"));
  for (const [player, width, height] of playerSizes) {
    if (!width || !height) {
      player.remove();
      continue;
    }
    const placeholder = document.createElement("div");
    placeholder.setAttribute("aria-hidden", "true");
    placeholder.style.width = width + "px";
    placeholder.style.height = height + "px";
    player.replaceWith(placeholder);
  }
  releaseMediaElements($("liveTurnBox"));
  selectView("");
  state.loadingThreadId = "";
  state.activeThread = null;
  state.queuedTurns = [];
  state.streamingText = "";
  state.streamingThought = "";
  state.streamingTurnId = "";
  state.streamingItemId = state.streamingThoughtId = state.streamingItemPhase = "";
  state.retiringLiveText = false;
  state.retiringLiveThought = false;
  state.activityCursor = "";
  state.lastRenderedStreamKey = "";
  state.lastRenderedStreamThreadId = "";
  state.lockConflict = null;
  state.planDockExpanded = null;
  clearLiveTurnBox();
  stopMobiusLoaderLoop();
  renderTaskPlanDock();
  renderLockConflictDock();
  const transition = motion?.prepareView(false);
  $("chatView").hidden = true;
  $("homeView").hidden = false;
  const clearStream = () => { if (!state.activeThreadId && !showingOpening()) $("chatStream")?.replaceChildren(); };
  if (transition) transition(clearStream);
  else clearStream();
  renderThreadList();
  deferUiCheck();
  if (pushState) {
    sheetNavigation.visit({ view: "home" }, connectionBase + "/m");
  }
}

async function openThread(threadId, { pushState = true, seedThread = null } = {}) {
  if (!threadId) return;
  focusDesk?.close();
  exitAnyFullscreen();
  if ($("filePreviewModal") && !$("filePreviewModal").hidden) {
    closeFilePreviewModal({ syncHistory: false });
  }
  if ($("mediaLightbox") && !$("mediaLightbox").hidden) {
    closeLightbox();
  }
  releaseMediaElements($("chatStream"));
  selectView(threadId);
  state.streamingText = "";
  state.streamingThought = "";
  state.streamingTurnId = "";
  state.streamingItemId = state.streamingThoughtId = state.streamingItemPhase = "";
  state.retiringLiveText = false;
  state.retiringLiveThought = false;
  state.activityCursor = "";
  state.lastRenderedStreamKey = "";
  state.lastRenderedStreamThreadId = "";
  state.planDockExpanded = null;
  if (state.lockConflict?.threadId !== threadId) {
    state.lockConflict = null;
  }
  state.autoScroll = true;

  const memCached = state.threadCache.get(threadId)?.data || null;
  const persistedSnap = !memCached ? loadPersistedThreadSnapshot(threadId) : null;
  if (persistedSnap) state.threadCache.set(threadId, { data: persistedSnap, cachedAt: Date.now() });
  const cached = memCached || persistedSnap;
  const summary = state.threads.find((t) => t.id === threadId) || state.archivedThreads.find((t) => t.id === threadId);
  if (threadId.startsWith("deepseek:") || summary?.provider === "deepseek") {
    const quota = quotaFor(state.quotas, "deepseek", summary?.profileId);
    if (!quota?.credits || isOldBalance(quota)) {
      if (!document.hidden) void mobileBalance.prepare();
      void refreshQuotas();
    }
  }
  const hasPending = Boolean(state.pendingUserMessages.get(threadId)?.length);
  if (!seedThread && hasPending && summary) seedThread = summary;
  const hasSeedWithPending = Boolean(seedThread && hasPending);

  const transition = motion?.prepareView(true);
  $("homeView").hidden = true;
  $("chatView").hidden = false;
  transition?.();
  resizeTextarea($("promptInput"));

  if (pushState) {
    sheetNavigation.visit({ view: "chat", threadId }, `${connectionBase}/m?thread=${encodeURIComponent(threadId)}`);
  }

  if (cached) {
    if (summary) {
      const recent = cached.thread || cached;
      copyThreadFlags(recent, summary);
      if (summary.name) recent.name = summary.name;
    }
    // 命中内存缓存：0ms 秒开历史对话，随后静默后台同步最新 turn
    state.loadingThreadId = "";
    clearLiveTurnBox();
    applyLoadedThreadData(threadId, { ...cached, pendingRequests: undefined }, { forceScroll: true, fromCache: true });
    renderLockConflictDock();
    void loadActiveThread(threadId, { forceScroll: false, silent: true });
    return;
  }

  if (hasSeedWithPending) {
    // 新建/分叉任务：立刻渲染用户刚发的消息气泡和运行状态，无需干等接口往返
    state.loadingThreadId = "";
    state.activeThread = { ...seedThread, live: seedThread.live ?? true, turns: Array.isArray(seedThread.turns) ? seedThread.turns : [] };
    clearLiveTurnBox();
    renderChatHeader();
    renderChatStream({ forceDom: true });
    renderApprovalDock();
    renderLockConflictDock();
    renderQueuedStrip();
    scrollChatToBottomIfAuto(true);
    void loadActiveThread(threadId, { forceScroll: false, silent: true });
    return;
  }

  state.loadingThreadId = threadId;
  if (summary) {
    state.activeThread = { ...summary, turns: [] };
  } else if (seedThread) {
    state.activeThread = { ...seedThread, turns: [] };
  }
  renderChatHeader();
  clearLiveTurnBox();
  renderTaskPlanDock();
  showHistoryWait();
  renderApprovalDock();
  renderLockConflictDock();
  renderQueuedStrip();

  if (summary?.provider) {
    void ensureModelsLoaded(summary.provider).then(() => renderChatControlChips()).catch(() => {});
  }
  await loadActiveThread(threadId, { forceScroll: true });
}

async function loadActiveThread(threadId, { forceScroll = false, silent = false } = {}) {
  if (!threadId || threadId !== state.activeThreadId) return;
  if (state.threadReloadInFlight === threadId) {
    state.pendingReloadAfterFlight = true;
    return;
  }
  const view = viewVersion;
  const version = snapshotVersion;
  const wasInitialLoad = state.loadingThreadId === threadId;
  state.threadReloadInFlight = threadId;
  state.pendingReloadAfterFlight = false;
  state.lastThreadReloadAt = Date.now();
  try {
    const data = await fetchThreadCompact(threadId);
    if (view !== viewVersion || threadId !== state.activeThreadId) return;
    if (version !== snapshotVersion) {
      state.pendingReloadAfterFlight = true;
      return;
    }
    applyLoadedThreadData(threadId, data, { forceScroll });
  } catch (err) {
    if (view === viewVersion && threadId === state.activeThreadId) {
      if (wasInitialLoad) {
        state.loadingThreadId = "";
        clearLiveTurnBox();
        stopMobiusLoaderLoop();
        const stream = $("chatStream");
        if (stream) {
          stream.innerHTML = `<div class="empty-state is-error"><div>会话加载失败：${escapeHtml(err.message || "网络异常")}</div><button type="button" class="inline-retry-btn" id="retryThreadBtn">重新加载</button></div>`;
          state.lastRenderedStreamKey = "";
          const btn = $("retryThreadBtn");
          if (btn) {
            btn.addEventListener("click", () => {
              state.loadingThreadId = threadId;
              clearLiveTurnBox();
              showHistoryWait();
              void loadActiveThread(threadId, { forceScroll: true });
            });
          }
        }
      }
      if (!silent || wasInitialLoad) {
        showToast(`加载失败：${err.message}`);
      }
    }
  } finally {
    if (view === viewVersion && state.threadReloadInFlight === threadId) {
      state.threadReloadInFlight = "";
      if (state.pendingReloadAfterFlight && state.activeThreadId === threadId) {
        state.pendingReloadAfterFlight = false;
        scheduleActiveThreadReload(version !== snapshotVersion ? 50 : 420, { force: version !== snapshotVersion });
      }
    }
  }
}

function scheduleActiveThreadReload(delayMs = 300, { force = false } = {}) {
  if (!state.activeThreadId) return;
  const targetId = state.activeThreadId;
  let wait = delayMs;
  if (!force) {
    // 活跃工具调用高频触发时合并节流，兼顾实时同步与隧道吞吐
    const elapsed = Date.now() - state.lastThreadReloadAt;
    const minInterval = 700;
    if (elapsed < minInterval) wait = Math.max(delayMs, minInterval - elapsed);
  }
  reloadActiveTimer.schedule(wait, () => {
    void loadActiveThread(targetId, { silent: true });
  });
}

function hydrateCachedThreads() {
  try {
    const raw = localStorage.getItem(THREADS_CACHE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length) {
      state.threads = parsed.filter((t) => isHomeConversation(t) && ALLOWED_PROVIDERS.has(t.provider));
      if (state.threads.length) {
        renderThreadList();
        return true;
      }
    }
  } catch {}
  return false;
}

function refreshThreads({ silent = false } = {}) {
  if (threadListRead) {
    listReadPending = true;
    return threadListRead;
  }
  threadListRead = readThreadList(silent).finally(() => {
    threadListRead = null;
    if (listReadPending) {
      listReadPending = false;
      scheduleRefreshThreads(120);
    }
  });
  return threadListRead;
}

async function readThreadList(silent) {
  try {
    if (!state.profiles.length) void refreshProfiles();
    const titleVersion = threadTitles.version();
    const version = listRevision;
    const thData = await apiGet("/api/threads?limit=80");
    const rows = Array.isArray(thData.threads) ? [...thData.threads] : [];
    const ids = new Set(rows.map(t => t.id));
    const unseen = [...recentRestores].filter(([id, at]) => Date.now() - at < idleArchiveMs && !ids.has(id));
    if (unseen.length) {
      let known = new Map([...olderConversations, ...state.threads].map(t => [t.id, t]));
      if (!restoredIndexLoaded && unseen.some(([id]) => !known.has(id))) {
        const restored = await readConversationIndex(apiGet, () => version !== listRevision).catch(() => null);
        if (restored && version === listRevision) {
          known = new Map(restored.map(t => [t.id, t]));
          restoredIndexLoaded = true;
        }
      }
      for (const [id] of unseen) {
        const row = known.get(id);
        if (row && !row.archived && !state.archivedThreads.some(t => t.id === id)) rows.push(row);
      }
    }
    if (version !== listRevision) {
      listReadPending = true;
      return;
    }
    connectedAt = Date.now();
    if (!$("connSheetBackdrop").hidden) renderConnection();
    projectAliases = thData.projectsMeta || {};
    state.threads = rows.filter(t => isHomeConversation(t) && (ALLOWED_PROVIDERS.has(t.provider) || recentRestores.has(t.id)));
    for (const thread of state.threads) {
      threadTitles.apply(thread, titleVersion);
      desktopSessions.apply(thread);
    }
    if (!listReadPending) syncRunningThreadsFromList(state.threads);
    focusSyncAt = Date.now();
    focusDesk?.synced();
    persistThreadList();
    renderThreadList();
    scheduleTopThreadsPrefetch();
    if (state.activeThreadId) {
      const updatedSummary = state.threads.find((t) => t.id === state.activeThreadId);
      if (!listReadPending && updatedSummary && state.activeThread?.id === updatedSummary.id) {
        const protectActiveLive = isThreadSendProtected(state.activeThreadId, { windowMs: 45_000 })
          || state.livePhaseByThread.has(state.activeThreadId);
        const confirmedIdle = Number(state.liveFalseStreakByThread.get(state.activeThreadId) || 0) >= 2;
        if (updatedSummary.live && !confirmedIdle) {
          state.activeThread.live = true;
        } else if (!updatedSummary.live && !protectActiveLive) {
          state.activeThread.live = false;
        }
        state.activeThread.name = updatedSummary.name || state.activeThread.name;
        copyThreadFlags(state.activeThread, updatedSummary);
        renderChatHeader();
      }
    }
  } catch (err) {
    if (!silent) showToast(`刷新任务失败：${err.message}`);
  }
}

let topPrefetchTimer = null;
function scheduleTopThreadsPrefetch() {
  if (topPrefetchTimer) clearTimeout(topPrefetchTimer);
  if (state.showArchived || state.activeThreadId || newLaunch || navigator.connection?.saveData || focusDesk?.onBoard()) return;
  topPrefetchTimer = setTimeout(async () => {
    topPrefetchTimer = null;
    if (state.activeThreadId || newLaunch || document.hidden || navigator.connection?.saveData) return;
    const candidates = conversationList(false)
      .filter((t) => t?.id && !state.threadCache.has(t.id) && !state.prefetchInFlight.has(t.id))
      .slice(0, 2);
    for (const item of candidates) {
      if (state.activeThreadId || newLaunch || document.hidden) break;
      await fetchThreadCompact(item.id).catch(() => {});
    }
  }, 650);
}

function scheduleRefreshThreads(delayMs = 450) {
  refreshListTimer.schedule(delayMs, () => {
    void refreshThreads({ silent: true });
  });
}

/* 发送指令 / 排队 / 中止 */
function currentTurnId(thread) {
  if (!thread) return "";
  const last = thread.turns?.at(-1);
  if (thread.id === state.activeThreadId && state.streamingTurnId) return state.streamingTurnId;
  // A transcript entry can have a synthetic ID unrelated to the attached
  // process. The hub binds an empty ID to its live writer before awaiting.
  if (["claude", "antigravity"].includes(thread.provider)) return "";
  return (last?.status === "inProgress" ? last.id : "") || "";
}

// A pending steer lives inside #chatStream. Uncommitted output normally lives
// in #liveTurnBox BELOW it. Pin only the uncommitted part to the pending
// message, then start a fresh live buffer. The server transcript takes over
// when the message is acknowledged. No copy of the transcript is persisted.
function pinSteerLead(threadId, entry) {
  if (!entry?.isSteer || state.activeThread?.id !== threadId) return;
  const turns = state.activeThread.turns || [];
  const text = isTextAlreadyPersistedInTurns(turns, state.streamingText) ? "" : state.streamingText;
  const thought = isThoughtAlreadyPersistedInTurns(turns, state.streamingThought) ? "" : state.streamingThought;
  if (text || thought) {
    entry.lead = {
      text, thought, textId: state.streamingItemId, thoughtId: state.streamingThoughtId,
      turnId: state.streamingTurnId, phase: state.streamingItemPhase,
    };
  }
  state.streamingText = state.streamingThought = "";
  state.streamingItemId = state.streamingThoughtId = state.streamingItemPhase = "";
  state.retiringLiveText = state.retiringLiveThought = false;
}

function restoreSteerLead(threadId, entry) {
  const lead = entry?.lead;
  if (!lead || state.activeThread?.id !== threadId || state.streamingText || state.streamingThought ||
      (lead.turnId && state.streamingTurnId && lead.turnId !== state.streamingTurnId)) return;
  state.streamingText = lead.text;
  state.streamingThought = lead.thought;
  state.streamingItemId = lead.textId;
  state.streamingThoughtId = lead.thoughtId;
  state.streamingItemPhase = lead.phase;
  state.retiringLiveText = state.retiringLiveThought = true;
}

function renderSteerLead(entry, turns) {
  const lead = entry.lead;
  const thought = isThoughtAlreadyPersistedInTurns(turns, lead.thought) ? "" : lead.thought.trim();
  const text = isTextAlreadyPersistedInTurns(turns, lead.text) ? ""
    : stripAgentInternalMarkup(lead.text, { allowIncomplete: true }).trim();
  if (!text && !thought) return "";
  const media = (value) => extractMediaFromText(value, entry.threadId)
    .filter(item => !item.verifyRequired || !item.probeUrl || cachedFileProbe(item.probeUrl)?.ok);
  const previews = thought ? media(thought).filter(item => item.kind === "image" || item.kind === "video") : [];
  const attachments = text ? media(text) : [];
  const { md, rest } = renderAgentReply(text, attachments, true);
  return `<div data-steer-lead="${escapeHtml(entry.id)}">
    ${thought ? renderClaudeThinkingHtml(thought, { label: "思考过程" }) : ""}
    ${previews.length ? renderClaudeTraceMediaBlockHtml(previews, { variant: "surface" }) : ""}
    ${text ? `<div class="msg-agent progress-update"><div class="msg-agent-body">${md}</div>${renderMediaCardsHtml(rest)}</div>` : ""}
  </div>`;
}

// Coalesce late chunks into their existing block only. Never concatenate
// a previous item onto the fresh reply or redraw the full conversation.
function updateSteerLead(threadId, params, field, complete = false) {
  const itemId = params?.item?.id || params?.itemId || params?.msg?.item_id;
  if (!itemId) return false;
  const entry = state.pendingUserMessages.get(threadId)?.find(({ lead }) =>
    lead && lead[field + "Id"] === itemId && (!params.turnId || !lead.turnId || lead.turnId === params.turnId));
  if (!entry) return false;
  const lead = entry.lead;
  const done = field + "Done";
  if (lead[done]) return true;
  if (complete) {
    lead[field] = params.item.text || lead[field];
    lead[done] = true;
  } else {
    lead[field] += String(params.delta || params.msg?.delta || "");
  }
  if (lead.refresh) return true;
  lead.refresh = setTimeout(() => {
    lead.refresh = 0;
    if (state.activeThread?.id !== threadId) return;
    const previous = $("chatStream")?.querySelector(`[data-steer-lead="${entry.id}"]`);
    if (!previous) return;
    const html = renderSteerLead(entry, state.activeThread.turns || []);
    if (!html) return previous.remove();
    const next = parseStreamBlockElement(html);
    restoreOpenDetailKeys(next, collectOpenDetailKeys(previous));
    previous.replaceWith(next);
    hydrateAttachmentCards(next);
    scrollChatToBottomIfAuto();
  }, 48);
  return true;
}

function isSteerReplay(threadId, field, value, itemId) {
  if (!value) return false;
  return state.pendingUserMessages.get(threadId)?.some(({ lead }) =>
    lead && (itemId && lead[field + "Id"] ? itemId === lead[field + "Id"] :
      lead[field] === value || (value.length >= 10 && lead[field].startsWith(value)))) || false;
}

function appendLocalMessage(threadId, entry) {
  pinSteerLead(threadId, entry);
  const stream = $("chatStream");
  if (stream && entry && state.loadingThreadId !== threadId) {
    stream.querySelector(":scope > .empty-state")?.remove();
    if (entry.lead) {
      const html = renderSteerLead(entry, state.activeThread.turns || []);
      if (html) {
        const pinned = parseStreamBlockElement(html);
        stream.appendChild(pinned);
        hydrateAttachmentCards(pinned);
      }
    }
    stream.appendChild(parseStreamBlockElement(renderOptimisticBubbleHtml(entry)));
    state.lastRenderedStreamKey = "";
    state.lastRenderedStreamThreadId = threadId;
    renderLiveTurn();
  } else {
    renderChatStream({ forceDom: true });
  }
  scrollChatToBottomIfAuto(true);
}

async function handleSendPrompt() {
  const input = $("promptInput");
  const draft = currentDraft();
  const rawText = draft.text.trim();
  const thread = modelSync.project(state.activeThread);
  if ((!rawText && !draft.attachments.length) || !thread || thread.id !== state.activeThreadId ||
      state.loadingThreadId || chatSends.has(thread.id) || preferenceSaves.has(thread.id)) return;

  const tid = thread.id;
  const view = viewVersion;
  const running = isThreadRunning(thread);
  if (thread.archived) {
    showToast("请先点标题恢复会话，草稿已保留");
    return;
  }
  if (running && thread.desktopLive) {
    showToast("此任务由桌面 Harness 启动，请在桌面引导，草稿已保留");
    return;
  }
  const expectedTurnId = running ? currentTurnId(thread) : "";
  const opts = {
    model: thread.model || "",
    effort: thread.reasoningEffort || "",
    permissionMode: thread.permissionMode || "workspace",
  };
  let detached = false;
  let pending = null;
  let submitted = false;
  let text = "", images = [];
  chatSends.add(tid);
  updateComposerButtons();
  try {
    // Accept the tap immediately and keep the draft attached until the chosen
    // model is confirmed. Never submit using a reverted or superseded setting.
    const pendingChoice = modelSync.pending(tid);
    const waitNotice = pendingChoice ? setTimeout(() => {
      if (state.activeThreadId === tid) showToast("正在同步所选档位，确认后发送", 1200);
    }, 500) : 0;
    let uploaded, accepted;
    try {
      [uploaded, accepted] = await Promise.all([
        uploadAndPrepareAttachments(tid, draft.attachments), modelSync.settled(tid),
      ]);
    } finally {
      clearTimeout(waitNotice);
    }
    if (!accepted) return;
    if (state.activeThread?.id === tid && (modelSync.pending(tid) || preferenceSaves.has(tid) ||
        (state.activeThread.model || "") !== opts.model || (state.activeThread.reasoningEffort || "") !== opts.effort ||
        (state.activeThread.permissionMode || "workspace") !== opts.permissionMode)) {
      showToast("会话配置已变化，请核对后发送，草稿已保留");
      return;
    }
    if (view !== viewVersion || state.activeThread?.id !== tid ||
        state.activeThread.archived || (state.activeThread.desktopLive && isThreadRunning(state.activeThread)) ||
        !sameDraft(draft, input.value, state.chatAttachments) ||
        (expectedTurnId && currentTurnId(state.activeThread) !== expectedTurnId)) {
      showToast("输入或会话已变化，本次未发送，请核对草稿");
      return;
    }
    const { extraText, savedFiles } = uploaded;
    images = uploaded.images;
    const baseText = rawText || (images.length && !extraText ? "请查看我上传的图片。" : "请查看我上传的附件。");
    text = (baseText + extraText).trim();
    const media = [
      ...images.map(img => ({ kind: "image", previewUrl: img.dataUrl, downloadUrl: img.dataUrl, name: img.name || "image.jpg" })),
      ...savedFiles.map(sf => buildMediaUrls(sf.path, tid, { name: sf.name, sizeLabel: sf.sizeLabel })).filter(Boolean),
    ];

    state.lockConflict = null;
    renderLockConflictDock();
    detached = true;
    showDraft(null);
    invalidateSnapshot(tid);
    state.autoScroll = true;
    pending = addPendingUserMessage(tid, baseText, state.activeThread.turns, {
      displayText: rawText || (media.length ? "" : baseText), media, isSteer: running,
    });
    if (!running) {
      state.livePhaseByThread.set(tid, `${providerName(thread.provider)} 正在处理…`);
      state.liveFalseStreakByThread.delete(tid);
      state.liveStartedAtByThread.set(tid, Date.now());
      trackRunningThread(tid, { provider: thread.provider, title: thread.name });
      state.streamingText = "";
      state.streamingThought = "";
      state.streamingTurnId = "";
      state.streamingItemId = state.streamingThoughtId = state.streamingItemPhase = "";
      state.retiringLiveText = false;
      state.retiringLiveThought = false;
      state.activeThread.live = true;
      renderChatHeader();
    }
    appendLocalMessage(tid, pending);

    let result;
    try {
      result = await apiPost("/api/turn", {
        threadId: tid, cwd: stripWinLongPrefix(thread.cwd), text, images, ...opts,
        ...(running ? { steer: true, expectedTurnId, allowInterruptOnSteerFallback: false } : {}),
      });
      submitted = true;
    } catch (error) {
      if (!running || !canQueueAfterSteer(error)) throw error;
      restoreSteerLead(tid, pending);
      if (pending) removePendingUserMessage(tid, pending.id);
      pending = null;
      const version = snapshotVersion;
      const res = await apiPost("/api/thread/queue", { threadId: tid, text, images, ...opts });
      submitted = true;
      if (tid === state.activeThreadId) {
        const queued = res.items || res.queuedTurns;
        if (version === snapshotVersion && Array.isArray(queued)) applyQueueSnapshot(queued);
        renderQueuedStrip();
        renderChatStream({ forceDom: true });
        scheduleActiveThreadReload(180, { force: true });
      }
      if (tid === state.activeThreadId && view === viewVersion) showToast(queueReason(error), 3000);
      return;
    }
    if (pending && result.turn?.id) pending.turnId = result.turn.id;
    if (pending && running && result.steered) pending.steerAcceptedAt = Date.now();
    const nextId = result.redirectedThreadId || result.thread?.id || result.threadId;
    if (nextId && nextId !== tid) {
      if (pending) removePendingUserMessage(tid, pending.id);
      clearLiveTrackingForThread(tid);
      untrackRunningThread(tid);
      if (state.activeThreadId === tid && view === viewVersion) await openThread(nextId, { seedThread: result.thread });
      scheduleRefreshThreads(100);
    } else if (state.activeThreadId === tid) {
      scheduleActiveThreadReload(450, { force: true });
      if (running) showToast(result.steered ? "已追加到当前任务" : "已提交后续指令");
    }
  } catch (err) {
    if (submitted) {
      showToast("指令已提交，页面同步失败，请刷新会话");
      scheduleRefreshThreads(100);
      return;
    }
    restoreSteerLead(tid, pending);
    if (pending) removePendingUserMessage(tid, pending.id);
    if (detached) restoreUnsentDraft(tid, draft, Boolean(err.uncertain));
    const active = state.activeThreadId === tid;
    if (detached && !running && !err.uncertain && !currentTurnId(thread)) {
      untrackRunningThread(tid);
      clearLiveTrackingForThread(tid);
      if (active && state.activeThread) state.activeThread.live = false;
    }
    if (active) {
      renderChatHeader();
      renderChatStream({ forceDom: true });
      scheduleActiveThreadReload(180, { force: true });
    }
    const locked = !err.uncertain && !running && thread.provider === "codex" && Number(err.status) === 409 &&
      (["writer_conflict", "external_writer", "thread_busy", "active_turn"].includes(err.code) ||
        /active writer|会话锁|本地.*占用/i.test(err.message || ""));
    if (locked && active && sameDraft(draft, input.value, state.chatAttachments)) {
      state.lockConflict = { threadId: tid, text, images, draft, opts, message: err.message };
      renderLockConflictDock();
      showToast("会话正被占用，可分叉续写或排队等待", 3200);
    } else {
      showToast(err.uncertain ? err.message : "发送失败：" + err.message, 3600);
    }
  } finally {
    if (submitted) releaseDraft(draft);
    chatSends.delete(tid);
    updateComposerButtons();
    if (state.activeThreadId === tid) renderLiveTurn();
  }
}

async function handleStopTurn() {
  const thread = state.activeThread;
  if (!thread || thread.id !== state.activeThreadId) return;
  const tid = thread.id;
  const stoppingTurn = currentTurnId(thread);
  const sameTurn = () => state.activeThreadId === tid && currentTurnId(state.activeThread) === stoppingTurn
    && state.livePhaseByThread.get(tid) === "正在停止…";
  const stopBtn = $("stopBtn");
  if (stopBtn?.disabled) return;
  if (stopBtn) stopBtn.disabled = true;

  // 0ms 即时反馈：先切换状态文字与顶栏徽章，避免等待公网往返和后端 2s 轮询时像“没点上”
  untrackRunningThread(tid);
  const prevPhase = state.livePhaseByThread.get(tid) || `${providerName(thread.provider)} 正在处理…`;
  state.livePhaseByThread.set(tid, "正在停止…");
  const badge = $("chatStateBadge");
  if (badge && !badge.hidden) badge.textContent = "停止中";
  renderLiveTurn();

  try {
    await apiPost("/api/interrupt", {
      threadId: tid,
      turnId: stoppingTurn,
    });
    if (sameTurn()) {
      invalidateSnapshot(tid);
      clearLiveTrackingForThread(tid);
      state.liveFalseStreakByThread.set(tid, 99);
      if (state.activeThread) state.activeThread.live = false;
      state.streamingTurnId = "";
      renderChatHeader();
      renderLiveTurn();
      scheduleActiveThreadReload(180, { force: true });
    }
    showToast("已停止当前任务");
    scheduleRefreshThreads(300);
  } catch (err) {
    if (sameTurn()) {
      state.livePhaseByThread.set(tid, prevPhase);
      renderChatHeader();
      renderLiveTurn();
    }
    if (state.activeThreadId === tid) scheduleActiveThreadReload(80, { force: true });
    showToast(`停止失败：${err.message}`, 3000);
  } finally {
    if (stopBtn) stopBtn.disabled = false;
  }
}

/* 新建任务 + 新建工作区弹层 */
function renderRecentDirChips() {
  const dirs = [];
  const seen = new Set();
  const pushDir = (d) => {
    const clean = stripWinLongPrefix(d);
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    dirs.push(clean);
  };
  for (const t of state.threads) {
    pushDir(t.cwd);
    if (dirs.length >= 6) break;
  }
  for (const f of state.workspacesInfo?.folders || []) {
    pushDir(f.path);
    if (dirs.length >= 10) break;
  }
  const chipsRoot = $("recentDirChips");
  const cwdInput = $("newCwdInput");
  if (dirs.length && !cwdInput.value.trim()) {
    cwdInput.value = dirs[0];
  }
  syncWorkspaceLabel();
  chipsRoot.innerHTML = dirs.slice(0, 8).map((d) => {
    const active = cwdInput.value.trim().toLowerCase() === d.toLowerCase();
    return `<button type="button" class="dir-chip ${active ? "is-active" : ""}" data-pick-dir="${escapeHtml(d)}" title="${escapeHtml(d)}">${icon("folder", 18)}<span>${escapeHtml(shortDirName(d))}</span>${active ? icon("check", 16) : ""}</button>`;
  }).join("");
}

function renderWsBaseChips() {
  const root = $("wsBaseChips");
  if (!root) return;
  const bases = state.workspacesInfo?.baseDirs || [];
  if (!state.selectedWsParent && bases.length) {
    state.selectedWsParent = bases[0].path;
  }
  root.innerHTML = bases.map((b) => {
    const active = state.selectedWsParent.toLowerCase() === b.path.toLowerCase();
    return `<button type="button" class="dir-chip ${active ? "is-active" : ""}" data-ws-base="${escapeHtml(b.path)}">${escapeHtml(b.label)}</button>`;
  }).join("");
}

let newTaskVersion = 0;
let newLaunch = null;
let unconfirmedLaunch = null;
let workspaceRead = null;

function showLaunchWarning(message = "尚未收到回执，草稿已保留。点发送可核对结果。", allowRepeat = false) {
  $("launchMessage").textContent = message;
  $("launchAgain").hidden = !allowRepeat;
  $("launchWarning").hidden = false;
}

// A provisional conversation lives in the existing chat view. There is
// deliberately no thread id until the host acknowledges this exact command.
let savedOpeningNote = null;
function showingOpening() {
  return Boolean(newLaunch?.visible);
}

function setOpeningStatus(text) {
  if (!newLaunch || newLaunch.status === text) return;
  newLaunch.status = text;
  if (showingOpening()) setPhase($("launchStatus"), text);
}

function updateOpeningClock() {
  if (!showingOpening()) return;
  const ms = Date.now() - newLaunch.started;
  const clock = $("launchTime");
  clock.textContent = formatElapsedCompact(ms);
  if (ms >= 10000 && !newLaunch.slow) {
    newLaunch.slow = true;
    setOpeningStatus(newLaunch.posted
      ? (newLaunch.received ? "正在启动，可先返回" : "等待确认，可先返回")
      : "发送中，可先返回");
  }
}

function paintOpening() {
  const launch = newLaunch;
  if (!launch || launch.visible || state.activeThreadId || $("newSheetBackdrop").hidden) return;
  launch.visible = true;
  const chat = $("chatView");
  const sheet = $("newSheetBackdrop");
  const input = $("promptInput");
  // Keep ownership of the native Back action on the creation sheet until
  // its entry can be replaced by the confirmed URL. No temporary URL or id.
  sheet.classList.add("showing-conversation");
  sheet.inert = true;
  $("homeView").hidden = true;
  chat.classList.add("is-opening");
  chat.hidden = false;
  chat.inert = false;
  $("chatTitle").textContent = launch.title;
  $("chatMeta").innerHTML = brandIconHtml(launch.provider, "is-xs") +
    "<span>" + escapeHtml([providerName(launch.provider), shortDirName(launch.cwd)].filter(Boolean).join(" · ")) + "</span>";
  $("chatStateBadge").hidden = true;
  renderQuotaTrigger();
  $("returnToOpening").hidden = true;
  $("activeThreadMenu").setAttribute("aria-label", launch.title);
  $("chatContextRing").hidden = true;
  $("earlierMessages").hidden = true;
  $("chatStream").innerHTML = renderOptimisticBubbleHtml({
    id: "opening", displayText: launch.text, media: launch.media,
  });
  clearLiveTurnBox();
  $("chatStream").querySelectorAll(".user-file-tile").forEach(el => { el.disabled = true; });
  $("newLaunch").hidden = false;
  $("launchEngine").textContent = providerName(launch.provider);
  setPhase($("launchStatus"), launch.status, true);
  ensureMobiusLoaderLoop();
  const ctx = controlContext("new");
  if (ctx) paintChips({ ...ctx, scope: "chat" });
  for (const id of openingControls) $(id).disabled = true;
  input.value = launch.note;
  input.placeholder = "可以先写下一句…";
  resizeTextarea(input);
  updateComposerButtons();
  updateOpeningClock();
  launch.timer = setInterval(updateOpeningClock, 1000);
  const scroll = $("chatScroll");
  scroll.scrollTop = scroll.scrollHeight;
  if (document.documentElement.dataset.motion !== "reduce") {
    $("chatStream").animate?.([{ transform: "translateY(6px)", opacity: .3 }, { transform: "none", opacity: 1 }],
      { duration: 190, easing: "cubic-bezier(.2,.8,.24,1)" });
  }
}

const openingControls = ["activeThreadMenu", "chatMore", "chatAttachBtn", "chatModelChip", "chatPermissionBtn", "chatQuotaBtn"];

function leaveOpening(handoff = false) {
  const launch = newLaunch;
  if (!launch?.visible) return;
  launch.visible = false;
  clearInterval(launch.timer);
  launch.note = $("promptInput").value;
  if (!handoff) $("promptInput").blur();
  clearPhase($("launchStatus"));
  $("newLaunch").hidden = true;
  stopMobiusLoaderLoop();
  $("newSheetBackdrop").classList.remove("showing-conversation");
  $("newSheetBackdrop").inert = false;
  $("chatView").classList.remove("is-opening");
  for (const id of openingControls) $(id).disabled = false;
  if (handoff) return;
  $("chatStream").getAnimations?.().forEach(a => a.cancel());
  $("promptInput").value = "";
  $("chatStream").replaceChildren();
  $("chatView").hidden = true;
  $("homeView").hidden = false;
  const pending = $("returnToOpening");
  $("openingBrand").innerHTML = brandIconHtml(launch.provider, "list-engine");
  pending.querySelector(".thread-title").textContent = launch.title;
  pending.setAttribute("aria-label", "返回正在创建的会话 · " + launch.title);
  pending.hidden = false;
  syncRunningIcons(pending);
  renderThreadList();
}

function showLaunch(text, items, provider, cwd, matches) {
  clearTimeout(toastTimer);
  $("toast").hidden = true;
  const media = items.map(item => ({
    kind: item.isImage ? "image" : "file", name: item.name, sizeLabel: formatAttachBytes(item.size),
    previewUrl: item.previewUrl || "",
  }));
  const title = namingEnabled && makeTitle(text, { images: items.some(item => item.isImage) });
  newLaunch = { text, provider, cwd, media, matches, title: title || "新会话",
    status: "发送中…", note: "", posted: false,
    visible: false, started: Date.now(), timer: 0 };
  // Preserve an unsent follow-up across an explicit retry of the same draft.
  if (savedOpeningNote?.matches() && !$("openingNoteBox").hidden) {
    newLaunch.note = $("openingNote").value;
    $("openingNote").value = "";
    $("openingNoteBox").hidden = true;
    savedOpeningNote = null;
  }
  $("newPromptInput").blur();
  paintOpening();
}

function updateLaunchProgress(stage) {
  if (!newLaunch?.posted) return;
  if (stage === "pending") newLaunch.received = true;
  const label = newLaunch.received ? "正在启动" : "等待确认";
  setOpeningStatus(label + (newLaunch.slow ? "，可先返回" : "…"));
}

function finishLaunch() {
  leaveOpening();
  const note = newLaunch?.note || "";
  if (note.trim() && !newLaunch?.noteSaved) {
    // No automatic merge into the original prompt, especially on ambiguous
    // delivery. Only the user can choose to add this separate text.
    $("openingNote").value = [$("openingNote").value, note].filter(Boolean).join("\n\n");
    savedOpeningNote = $("openingNote").value === note ? { matches: newLaunch.matches } : null;
    $("openingNoteBox").hidden = false;
  }
  newLaunch = null;
  $("launchStatus").textContent = "";
  $("launchTime").textContent = "";
  $("returnToOpening").hidden = true;
}

function openingMedia(id, { images, savedFiles }) {
  return [
    ...images.map(img => ({
      kind: "image", name: img.name || "image.jpg", previewUrl: img.dataUrl, downloadUrl: img.dataUrl,
    })),
    ...savedFiles.map(sf => buildMediaUrls(sf.path, id, { name: sf.name, sizeLabel: sf.sizeLabel })).filter(Boolean),
  ];
}

function saveOpeningNote(id, launch) {
  if (!launch || !id || !launch.note.trim() || launch.noteSaved) return;
  restoreUnsentDraft(id, { text: launch.note, attachments: [] });
  launch.noteSaved = true;
}

function clearSubmittedDraft() {
  $("newPromptInput").value = "";
  titleHint?.();
  resizeTextarea($("newPromptInput"));
  state.newServiceTier = "";
  clearAttachments("new");
}

function openNewSheet(focusInput = false) {
  if (state.activeThreadId) showHomeView({ pushState: true });
  const sheet = $("newSheetBackdrop");
  const input = $("newPromptInput");
  $("createWsBox").hidden = true;
  sheet.hidden = false;
  if (newLaunch) {
    paintOpening();
    return;
  }
  const version = ++newTaskVersion;
  // Keep focus in the original tap, including on mobile browsers that
  // won't open the keyboard from an async callback. Shares don't steal it.
  if (focusInput) input.focus({ preventScroll: true });
  syncNewSend();
  titleHint?.();
  resizeTextarea(input);
  paintChips(controlContext("new"));
  renderRecentDirChips();

  // None of these independent reads should gate typing or workspace choice.
  const provider = state.newProvider;
  const current = () => version === newTaskVersion && !sheet.hidden && !newLaunch;
  void apiGet("/api/settings").then(data => {
    if (!current()) return;
    namingEnabled = data?.settings?.agentAutoTitle !== false;
    titleHint?.();
  }).catch(() => {});
  if (state.workspacesInfo) renderWsBaseChips();
  else {
    workspaceRead ??= apiGet("/api/fs/workspaces").then(info => {
      state.workspacesInfo = info;
      if (!state.selectedWsParent) state.selectedWsParent = info?.defaultBaseDir || "";
    }).catch(() => {}).finally(() => { workspaceRead = null; });
    void workspaceRead.then(() => {
      if (!current()) return;
      renderWsBaseChips();
      renderRecentDirChips();
    });
  }
  void (async () => {
    if (!state.profiles.length) await refreshProfiles();
    if (!current() || provider !== state.newProvider) return;
    const profileId = activeProfile(provider, null);
    await ensureModelsLoaded(provider, { profileId });
    if (current() && provider === state.newProvider && profileId === activeProfile(provider, null)) {
      if (unconfirmedLaunch?.matches()) paintChips(controlContext("new"));
      else renderNewControlChips();
    }
  })();
}

function closeNewSheet() {
  if (showingOpening()) {
    $("newSheetBackdrop").dataset.fromOpening = "true";
    leaveOpening();
  }
  if (!newLaunch) newTaskVersion++;
  if (actionScope === "new") closeActionSheet();
  if (state.pickerMode?.startsWith("new-")) closePickerSheet();
  $("newSheetBackdrop").hidden = true;
}

async function handleCreateWorkspace() {
  const input = $("newWsNameInput");
  const btn = $("confirmCreateWsBtn");
  const name = String(input?.value || "").trim();
  if (!name) {
    showToast("请输入新工作区名称");
    return;
  }
  btn.disabled = true;
  try {
    const res = await apiPost("/api/fs/create-workspace", {
      parentDir: state.selectedWsParent || "",
      name,
    });
    if (res?.path) {
      chooseWorkspace(res.path);
      if (state.workspacesInfo?.folders) {
        state.workspacesInfo.folders.unshift({ name: res.name, path: res.path });
      }
      renderRecentDirChips();
      input.value = "";
      $("createWsBox").hidden = true;
      showToast(res.created ? `已创建工作区：${res.name}` : `已选中已有目录：${res.name}`);
    }
  } catch (err) {
    showToast(`创建失败：${err.message}`, 3200);
  } finally {
    btn.disabled = false;
  }
}

async function submitNewTask({ sendAgain = false } = {}) {
  const btn = $("submitNewTaskBtn");
  if (!btn || btn.disabled || $("newSheetBackdrop").hidden) return;
  const version = newTaskVersion;
  const view = viewVersion;
  const rawPrompt = String($("newPromptInput")?.value || "").trim();
  const cwd = String($("newCwdInput")?.value || "").trim();
  const attachSnapshot = state.newAttachments.slice();
  if (!rawPrompt && !attachSnapshot.length) {
    showToast("请先输入任务指令或添加附件");
    return;
  }
  const provider = state.newProvider;
  const model = state.newModel;
  const effort = state.newEffort;
  const serviceTier = state.newServiceTier;
  const permission = state.newPermissionMode;
  const draft = { text: rawPrompt, attachments: attachSnapshot };
  const sameContents = () => provider === state.newProvider &&
    model === state.newModel && effort === state.newEffort && serviceTier === state.newServiceTier && permission === state.newPermissionMode &&
    cwd === $("newCwdInput").value.trim() &&
    sameDraft(draft, $("newPromptInput").value.trim(), state.newAttachments);
  const unchanged = () => version === newTaskVersion && view === viewVersion &&
    !$("newSheetBackdrop").hidden && sameContents();

  // Check the exact earlier command before allowing a second copy of the
  // same draft. A changed draft is a separate user action.
  const previous = unconfirmedLaunch;
  if (previous?.matches() && !sendAgain) {
    btn.disabled = true;
    previous.current = unchanged;
    showLaunchWarning("正在核对上次发送的结果…");
    try {
      const pending = await recoverPendingCommands();
      if (previous === unconfirmedLaunch && unchanged()) {
        if (pending.has(previous.id)) showLaunchWarning("电脑已收到，正在创建会话。可以先返回列表。");
        else showLaunchWarning("未确认是否送达，再发可能重复。", true);
      }
    } finally {
      btn.disabled = false;
    }
    return;
  }
  if (sendAgain && ($("launchWarning").hidden || $("launchAgain").hidden || !previous?.matches())) return;
  $("launchWarning").hidden = true;
  btn.disabled = true;
  btn.setAttribute("aria-label", "发送中…");
  btn.classList.add("is-busy");
  let profileId;
  try {
    showLaunch(rawPrompt, attachSnapshot, provider, cwd, sameContents);
    const painted = attachSnapshot.length ? afterChatPaint() : null;
    if (!state.profiles.length) {
      setOpeningStatus("确认账号…");
      await refreshProfiles();
    }
    profileId = activeProfile(provider, null);
    if (!profileId) throw new Error("未确认可用账号，请刷新后再试");
    if (painted) await painted;
    if (!sameContents() || profileId !== activeProfile(provider, null)) {
      showToast("任务内容或账号已变化，本次未发送");
      return;
    }
    setOpeningStatus("发送中…");
    const { images, extraText, savedFiles } = await uploadAndPrepareAttachments("", attachSnapshot, { firstTurn: true });
    if (!sameContents() || profileId !== activeProfile(provider, null)) {
      showToast("任务内容或账号已变化，本次未启动，请核对后重试");
      return;
    }
    const basePrompt = rawPrompt || (images.length && !extraText ? "请查看我上传的图片。" : "请查看我上传的附件。");
    const prompt = `${basePrompt}${extraText}`.trim();
    setOpeningStatus("发送中…");
    unconfirmedLaunch = null;
    newLaunch.posted = true;
    newLaunch.prepared = { images, savedFiles };
    const res = await apiPost("/api/thread/new", {
      provider,
      profileId,
      cwd,
      text: prompt,
      images,
      model: model || "",
      effort: effort || "",
      ...(provider === "codex" && serviceTier ? { serviceTier } : {}),
      permissionMode: permission || "workspace",
    }, updateLaunchProgress);
    void nameCreatedThread((path,body)=>apiPost("/"+path,body),res,basePrompt,images.length>0);
    const newThread = res?.thread || null;
    const newId = newThread?.id || res?.threadId || res?.id || "";
    if (!unchanged()) {
      leaveOpening();
      if (newId && newId !== state.activeThreadId) {
        // Keep a cold reopen off the blocking history loader. Use only the
        // confirmed ID and local text, never a guess from the latest title.
        if (!state.pendingUserMessages.has(newId)) {
          addPendingUserMessage(newId, basePrompt, [], {
            displayText: rawPrompt,
            media: attachSnapshot.map(item => ({
              kind: "file", name: item.name, sizeLabel: formatAttachBytes(item.size),
            })),
          });
        }
        if (!state.threads.some(t => t.id === newId)) {
          const opened = newThread || {};
          state.threads.unshift({
            id: newId, provider, profileId, cwd: opened.cwd || cwd,
            name: opened.name || newLaunch.title, model, reasoningEffort: effort,
            updatedAt: opened.updatedAt || Math.floor(Date.now() / 1000),
            live: opened.live ?? true,
          });
          renderThreadList();
        }
      }
      saveOpeningNote(newId, newLaunch);
      scheduleRefreshThreads(50);
      if (sameContents()) {
        clearSubmittedDraft();
        showToast("新会话已创建，可从会话列表打开");
      } else showToast("已按提交时的内容启动，保留当前草稿");
      return;
    }
    if (newId && showingOpening()) {
      newLaunch.handoff = newId;
      newLaunch.noteSaved = true;
      leaveOpening(true);
    }
    clearSubmittedDraft();
    closeNewSheet();
    scheduleRefreshThreads(120);
    if (newId) {
      const optimisticMedia = openingMedia(newId, newLaunch.prepared);
      addPendingUserMessage(newId, basePrompt, [], {
        displayText: rawPrompt || (optimisticMedia.length ? "" : basePrompt),
        media: optimisticMedia,
      });
      state.livePhaseByThread.set(newId, `${providerName(provider)} 正在处理…`);
      state.liveFalseStreakByThread.delete(newId);
      state.liveStartedAtByThread.set(newId, newLaunch.started);
      trackRunningThread(newId, { provider, title: newThread?.name || newLaunch.title });
      await openThread(newId, {
        seedThread: newThread || {
          id: newId,
          provider,
          profileId,
          cwd,
          name: newLaunch.title,
          model: model || "",
          reasoningEffort: effort || "",
          ...(serviceTier ? { serviceTier } : {}),
          permissionMode: permission || "workspace",
          live: true,
          turns: [],
        },
      });
    } else {
      showToast("任务已发起");
    }
  } catch (err) {
    if (newLaunch?.posted && err.uncertain && err.clientRequestId) {
      leaveOpening();
      unconfirmedLaunch = {
        note: newLaunch.note, text: rawPrompt, title: newLaunch.title, prepared: newLaunch.prepared,
        seed: { provider, profileId, cwd, model, reasoningEffort: effort, serviceTier, permissionMode: permission },
        id: err.clientRequestId, current: unchanged,
        matches: () => profileId === activeProfile(provider, null) && sameContents(),
      };
      scheduleRefreshThreads(50);
      if (unchanged()) {
        showLaunchWarning();
        return;
      }
    }
    showToast(err.uncertain ? err.message : `发起失败：${err.message}`, 3500);
  } finally {
    finishLaunch();
    btn.disabled = false;
    if (!$("newSheetBackdrop").hidden) {
      resizeTextarea($("newPromptInput"));
      if (unconfirmedLaunch?.matches()) paintChips(controlContext("new"));
      else renderNewControlChips();
    }
    btn.setAttribute("aria-label", "开始任务");
    btn.classList.remove("is-busy");
  }
}

/* 额度与连接弹层 */
let balanceCheckTimer = 0;
let balancePanelVersion = 0;

// Reopening stale data is a fresh user request even inside the background
// cooldown. Limit failed reads to one automatic retry per visible attempt.
async function checkBalancePanel(force = false, retried = false) {
  const version = ++balancePanelVersion;
  clearTimeout(balanceCheckTimer);
  const current = () => quotaFor(state.quotas, "deepseek", activeProfile("deepseek"));
  const due = balanceDue(current(), readOnlyRefresh);
  const message = await refreshQuotas({ force: force || due });
  if (version !== balancePanelVersion || $("quotaSheetBackdrop").hidden) return message;
  const row = current();
  const delay = nextBalanceCheck(row, readOnlyRefresh, retried);
  if (delay) {
    const wasStale = balanceDue(row, readOnlyRefresh);
    balanceCheckTimer = setTimeout(() => {
      if (version !== balancePanelVersion || document.hidden || $("quotaSheetBackdrop").hidden) return;
      void checkBalancePanel(false, wasStale);
    }, delay);
  }
  return message;
}

function openQuotaSheet() {
  $("quotaSheetBackdrop").hidden = false;
  void mobileBalance.prepare();
  renderQuotaSheet();
  void checkBalancePanel();
}

function closeQuotaSheet() {
  balancePanelVersion++;
  clearTimeout(balanceCheckTimer);
  $("balanceBackdrop").hidden = true;
  $("quotaSheetBackdrop").hidden = true;
}

function renderBalanceDetail() {
  const q = quotaFor(state.quotas, "deepseek", activeProfile("deepseek"));
  const bucket = q?.buckets?.find(b => b.amountText || b.windowKind === "balance");
  const amount = q?.credits?.formatted || bucket?.amountText || "";
  const old = !amount || isOldBalance(q) || (q?.source === "dsh-snapshot" && q?.canRefreshBalance === undefined);
  const at = Number(q?.credits?.updatedAt ?? q?.updatedAt);
  const time = at && amount ? "上次成功同步 · " + balanceTime(at) : "暂无成功同步记录";
  const reason = balanceQuery ? "正在查询 DeepSeek 余额…" : amount ? "未取得新余额，保留上次成功同步的金额。" : "还没有读到余额，请检查电脑端 DeepSeek Harness 的连接。";
  $("balanceReadout").innerHTML = `<div class="amount-detail">
    <span>${old ? "上次余额" : "可用余额"}</span><strong>${escapeHtml(amount || "—")}</strong>
    <span>${escapeHtml(time)}</span>
    </div>${old || balanceQuery ? `<div class="quiet-warning">${icon("clock", 19)}
      <div><strong>${balanceQuery ? "正在刷新" : "余额暂未更新"}</strong><p>${reason}</p></div></div>` : ""}`;
  $("balanceRefresh").disabled = Boolean(balanceQuery);
}

function showBalance(mode) {
  const qr = mode === "qr";
  $("balanceHeading").textContent = qr ? "充值二维码" : "余额详情";
  $("balanceBody").hidden = qr;
  $("balanceTopUp").hidden = !qr;
  $("balanceBackdrop").hidden = false;
  renderBalanceDetail();
}


/* 手机通知系统（原生通知桥接 + PWA Web Notification + 电脑端直推配置） */
function mergeNotifyPrefs(raw = {}, base = DEFAULT_NOTIFY_PREFS) {
  const src = raw && typeof raw === "object" ? raw : {};
  const b = base && typeof base === "object" ? base : DEFAULT_NOTIFY_PREFS;
  const rawWh = src.webhook && typeof src.webhook === "object" ? src.webhook : {};
  const bWh = b.webhook && typeof b.webhook === "object" ? b.webhook : DEFAULT_NOTIFY_PREFS.webhook;
  const preset = WEBHOOK_PRESETS_UI.some((p) => p.id === rawWh.preset)
    ? rawWh.preset
    : (WEBHOOK_PRESETS_UI.some((p) => p.id === bWh.preset) ? bWh.preset : "serverchan");
  return {
    enabled: Boolean(src.enabled ?? b.enabled ?? false),
    onTaskCompleted: (src.onTaskCompleted ?? b.onTaskCompleted ?? true) !== false,
    onApprovalRequired: (src.onApprovalRequired ?? b.onApprovalRequired ?? true) !== false,
    onModelIssue: (src.onModelIssue ?? b.onModelIssue ?? true) !== false,
    onlyWhenBackground: (src.onlyWhenBackground ?? b.onlyWhenBackground ?? true) !== false,
    sound: (src.sound ?? b.sound ?? true) !== false,
    vibrate: (src.vibrate ?? b.vibrate ?? true) !== false,
    quotaLowThreshold: Number.isFinite(Number(src.quotaLowThreshold ?? b.quotaLowThreshold))
      ? Math.max(0, Math.min(50, Math.round(Number(src.quotaLowThreshold ?? b.quotaLowThreshold))))
      : 10,
    webhook: {
      enabled: Boolean(rawWh.enabled ?? bWh.enabled ?? false),
      preset,
      url: String(rawWh.url ?? bWh.url ?? "").trim(),
      secretConfigured: Boolean(rawWh.secretConfigured ?? bWh.secretConfigured ?? false),
    },
  };
}

function loadNotifyPrefsLocal() {
  try {
    const raw = localStorage.getItem(NOTIFY_STORAGE_KEY);
    if (raw) {
      state.notifyPrefs = mergeNotifyPrefs(JSON.parse(raw), DEFAULT_NOTIFY_PREFS);
    }
  } catch {}
  try {
    const rawRecent = localStorage.getItem(NOTIFY_RECENT_KEY);
    if (rawRecent) {
      const parsed = JSON.parse(rawRecent);
      if (Array.isArray(parsed)) {
        state.recentNotices = parsed.slice(0, 15);
      }
    }
  } catch {}
}

function saveNotifyPrefsLocal() {
  try {
    localStorage.setItem(NOTIFY_STORAGE_KEY, JSON.stringify(state.notifyPrefs));
  } catch {}
}

function saveRecentNoticesLocal() {
  try {
    localStorage.setItem(NOTIFY_RECENT_KEY, JSON.stringify(state.recentNotices.slice(0, 15)));
  } catch {}
}

function hasNativeNotificationBridge() {
  return Boolean(window.HarmonyBridge && typeof window.HarmonyBridge.showNotification === "function");
}

function isLegacyNativeShell() {
  return Boolean(window.HarmonyBridge && typeof window.HarmonyBridge.showNotification !== "function");
}

function trackRunningThread(threadId, meta = {}) {
  const tid = String(threadId || "").trim();
  if (!tid) return;
  const prev = state.runningThreadsSnapshot.get(tid);
  state.runningThreadsSnapshot.set(tid, {
    provider: String(meta.provider || prev?.provider || "").trim(),
    title: String(meta.title || prev?.title || "").trim(),
    startedAt: prev?.startedAt || Date.now(),
  });
}

function untrackRunningThread(threadId) {
  const tid = String(threadId || "").trim();
  if (!tid) return;
  state.runningThreadsSnapshot.delete(tid);
}

function triggerPollingTurnCompleted(threadId, meta = {}) {
  const tid = String(threadId || "").trim();
  if (!tid) return;
  untrackRunningThread(tid);
  const lastAt = state.lastCompletedNoticeAtByThread.get(tid) || 0;
  if (Date.now() - lastAt < 15_000) return;

  const pName = providerName(meta.provider || (state.activeThread?.id === tid ? state.activeThread.provider : ""));
  const titleLabel = resolveLocalThreadTitle(tid, meta.title);
  let rawMsg = "";
  if (state.activeThread?.id === tid && Array.isArray(state.activeThread.turns)) {
    const turns = state.activeThread.turns;
    for (let i = turns.length - 1; i >= 0 && !rawMsg; i -= 1) {
      const items = Array.isArray(turns[i]?.items) ? turns[i].items : [];
      for (let j = items.length - 1; j >= 0; j -= 1) {
        if (items[j]?.type === "agentMessage" && items[j].text) {
          rawMsg = String(items[j].text);
          break;
        }
      }
    }
  }
  const preview = rawMsg
    .replace(/```[\s\S]*?```/g, " [代码] ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 68);
  deliverMobileNotice({
    kind: "task_completed",
    severity: "normal",
    title: `任务已完成 · ${pName}`,
    body: `「${titleLabel}」${preview || "已执行完毕，点击查看结果"}`,
    threadId: tid,
    provider: String(meta.provider || ""),
    dedupeKey: `completed:${tid}:poll_${Math.floor(Date.now() / 12_000)}`,
    createdAtMs: Date.now(),
  });
}

function syncRunningThreadsFromList(threads = []) {
  const now = Date.now();
  const byId = new Map();
  for (const t of threads) {
    if (!t?.id) continue;
    byId.set(t.id, t);
    if (t.live) {
      trackRunningThread(t.id, { provider: t.provider, title: t.name });
    }
  }
  for (const [tid, prev] of Array.from(state.runningThreadsSnapshot.entries())) {
    const found = byId.get(tid);
    if (!found || found.live) continue;
    const hasPending = Boolean(state.pendingUserMessages.get(tid)?.length);
    if (hasPending || (now - Number(prev.startedAt || 0)) < 3_500) continue;
    if (tid !== state.activeThreadId && !isThreadSendProtected(tid)) clearLiveTrackingForThread(tid);
    if (["failed", "interrupted", "cancelled", "canceled"].includes(found.lastTurnStatus)) {
      untrackRunningThread(tid);
      continue;
    }
    triggerPollingTurnCompleted(tid, {
      provider: found.provider || prev.provider,
      title: found.name || prev.title,
    });
  }
}

function getDeviceNotificationPermission() {
  try {
    if (window.HarmonyBridge && typeof window.HarmonyBridge.getNotificationPermission === "function") {
      const res = String(window.HarmonyBridge.getNotificationPermission() || "").trim().toLowerCase();
      if (res === "granted" || res === "denied" || res === "prompt") return res;
    }
  } catch {}
  if (typeof Notification !== "undefined" && Notification) {
    const perm = String(Notification.permission || "default").toLowerCase();
    if (perm === "granted") return "granted";
    if (perm === "denied") return "denied";
    return "prompt";
  }
  return "in-app";
}

async function requestDeviceNotificationPermission() {
  try {
    if (window.HarmonyBridge && typeof window.HarmonyBridge.requestNotificationPermission === "function") {
      window.HarmonyBridge.requestNotificationPermission();
      setTimeout(() => renderNotifySheet(), 600);
      return getDeviceNotificationPermission();
    }
  } catch {}
  if (typeof Notification !== "undefined" && typeof Notification.requestPermission === "function") {
    try {
      const perm = await Notification.requestPermission();
      renderNotifySheet();
      return String(perm || "default").toLowerCase();
    } catch {
      return "in-app";
    }
  }
  return "in-app";
}

function registerNotificationServiceWorker() {
  if (hasNativeNotificationBridge()) return;
  if (!("serviceWorker" in navigator)) return;
  const isSecure = window.location.protocol === "https:"
    || window.location.hostname === "127.0.0.1"
    || window.location.hostname === "localhost";
  if (!isSecure) return;
  navigator.serviceWorker.register("./sw.js", { scope: "./" })
    .then((reg) => {
      state.swReg = reg;
    })
    .catch(() => {});
  navigator.serviceWorker.addEventListener("message", (event) => {
    const data = event?.data;
    if (data?.type === "looma_open_thread" && data.threadId) {
      window.LoomaOpenThread?.(String(data.threadId));
    }
  });
}

async function syncNotifyConfigFromServer() {
  try {
    const data = await apiGet("/api/notifications/config");
    state.notifyServerSupported = true;
    if (data?.config) {
      const srv = mergeNotifyPrefs(data.config, state.notifyPrefs);
      // 若本地已经开启但服务端仍是初次默认关闭态，以本地偏好同步回服务端
      if (state.notifyPrefs.enabled && !srv.enabled && !data.config.webhook?.url) {
        await persistNotifyConfig(state.notifyPrefs, { silent: true });
      } else {
        state.notifyPrefs = srv;
        saveNotifyPrefsLocal();
      }
      state.notifyLastWebhookStatus = data.config.lastWebhookStatus || null;
    }
    if (Array.isArray(data?.recentNotices) && data.recentNotices.length) {
      mergeRecentNotices(data.recentNotices);
    }
    renderNotifyTrigger();
    if (!$("notifySheetBackdrop")?.hidden) renderNotifySheet();
  } catch (err) {
    if (Number(err?.status) === 404) {
      state.notifyServerSupported = false;
    }
  }
}

async function persistNotifyConfig(patch = {}, { silent = false } = {}) {
  state.notifyPrefs = mergeNotifyPrefs(patch, state.notifyPrefs);
  saveNotifyPrefsLocal();
  renderNotifyTrigger();
  if (!$("notifySheetBackdrop")?.hidden) renderNotifySheet();

  if (!state.notifyServerSupported) return true;
  try {
    const payload = {
      enabled: state.notifyPrefs.enabled,
      onTaskCompleted: state.notifyPrefs.onTaskCompleted,
      onApprovalRequired: state.notifyPrefs.onApprovalRequired,
      onModelIssue: state.notifyPrefs.onModelIssue,
      onlyWhenBackground: state.notifyPrefs.onlyWhenBackground,
      sound: state.notifyPrefs.sound,
      vibrate: state.notifyPrefs.vibrate,
      quotaLowThreshold: state.notifyPrefs.quotaLowThreshold,
      webhook: {
        enabled: state.notifyPrefs.webhook.enabled,
        preset: state.notifyPrefs.webhook.preset,
        url: state.notifyPrefs.webhook.url,
        ...(patch?.webhook?.secret ? { secret: patch.webhook.secret } : {}),
        ...(patch?.webhook?.clearSecret ? { clearSecret: true } : {}),
      },
    };
    const res = await apiPost("/api/notifications/config", payload);
    if (res?.config) {
      state.notifyPrefs = mergeNotifyPrefs(res.config, state.notifyPrefs);
      state.notifyLastWebhookStatus = res.config.lastWebhookStatus || null;
      saveNotifyPrefsLocal();
      renderNotifyTrigger();
      if (!$("notifySheetBackdrop")?.hidden) renderNotifySheet();
    }
    return true;
  } catch (err) {
    if (Number(err?.status) === 404) {
      state.notifyServerSupported = false;
      return true;
    }
    if (!silent) showToast(`保存通知配置失败：${err.message}`, 3000);
    return false;
  }
}

function mergeRecentNotices(incoming = []) {
  const byKey = new Map();
  for (const n of [...incoming, ...state.recentNotices]) {
    if (!n || typeof n !== "object" || isLegacyQuotaNotice(n)) continue;
    const key = String(n.dedupeKey || n.id || "");
    if (!key || byKey.has(key) || Number(n.createdAtMs || 0) <= clearedThrough) continue;
    byKey.set(key, n);
  }
  state.recentNotices = [...byKey.values()]
    .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0))
    .slice(0, 15);
  const visible = new Set(state.recentNotices.map(noticeKey));
  for (const key of unreadNotices) if (!visible.has(key)) unreadNotices.delete(key);
  saveNoticeFlags();
  saveRecentNoticesLocal();
}

function rememberClientDedupeKey(key, ttlMs = 30 * 60_000) {
  if (!key) return true;
  const now = Date.now();
  for (const [k, exp] of state.seenNoticeKeys.entries()) {
    if (exp <= now) state.seenNoticeKeys.delete(k);
  }
  if (state.seenNoticeKeys.has(key)) return false;
  state.seenNoticeKeys.set(key, now + ttlMs);
  while (state.seenNoticeKeys.size > 250) {
    const oldest = state.seenNoticeKeys.keys().next().value;
    if (oldest === undefined) break;
    state.seenNoticeKeys.delete(oldest);
  }
  return true;
}

function resolveLocalThreadTitle(threadId = "", fallback = "") {
  if (threadId) {
    if (state.activeThread?.id === threadId && state.activeThread.name) {
      return String(state.activeThread.name).slice(0, 26);
    }
    const found = state.threads.find((t) => t.id === threadId);
    if (found?.name) return String(found.name).slice(0, 26);
  }
  const clean = String(fallback || "").trim();
  return clean ? clean.slice(0, 26) : "当前任务";
}

function isNotifyKindAllowed(kind = "") {
  const prefs = state.notifyPrefs;
  if (!prefs.enabled) return false;
  if (kind === "task_completed") return prefs.onTaskCompleted !== false;
  if (kind === "approval_required") return prefs.onApprovalRequired !== false;
  if (kind === "model_issue") return prefs.onModelIssue !== false;
  if (kind === "test") return true;
  return false;
}

function playNoticeTone(kind = "task_completed") {
  if (!state.notifyPrefs.sound) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!notifyAudioCtx) notifyAudioCtx = new AudioCtx();
    if (notifyAudioCtx.state === "suspended") {
      void notifyAudioCtx.resume().catch(() => {});
    }
    const now = notifyAudioCtx.currentTime;
    const notes = kind === "model_issue"
      ? [{ f: 420, t: 0, d: 0.14 }, { f: 340, t: 0.16, d: 0.18 }]
      : (kind === "approval_required"
        ? [{ f: 660, t: 0, d: 0.11 }, { f: 880, t: 0.14, d: 0.14 }]
        : [{ f: 587, t: 0, d: 0.10 }, { f: 784, t: 0.11, d: 0.15 }]);
    for (const n of notes) {
      const osc = notifyAudioCtx.createOscillator();
      const gain = notifyAudioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(n.f, now + n.t);
      gain.gain.setValueAtTime(0.0001, now + n.t);
      gain.gain.exponentialRampToValueAtTime(0.09, now + n.t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);
      osc.connect(gain);
      gain.connect(notifyAudioCtx.destination);
      osc.start(now + n.t);
      osc.stop(now + n.t + n.d + 0.02);
    }
  } catch {}
}

function vibrateNotice(kind = "task_completed") {
  if (!state.notifyPrefs.vibrate) return;
  try {
    if (typeof navigator.vibrate === "function") {
      if (kind === "approval_required" || kind === "model_issue") {
        navigator.vibrate([120, 70, 140]);
      } else {
        navigator.vibrate(90);
      }
    }
  } catch {}
}

function traceNotice(stage) {
  try { window.HarmonyBridge?.recordNoticeStage?.(stage); } catch {}
}

function dispatchSystemNotification(notice, via = "local") {
  const payload = {
    id: notice.id || `ntf_${Date.now()}`,
    kind: notice.kind || "task_completed",
    severity: notice.severity || "normal",
    title: notice.title || "Cantor 通知",
    body: notice.body || "",
    threadId: notice.threadId || "",
    via,
    sound: Boolean(state.notifyPrefs.sound),
    vibrate: Boolean(state.notifyPrefs.vibrate),
  };

  // 1. 优先走鸿蒙 / 安卓原生系统通知桥接
  if (hasNativeNotificationBridge()) {
    try {
      // Older shells return void. Only an explicit rejection is a failure.
      return window.HarmonyBridge.showNotification(JSON.stringify(payload)) !== false;
    } catch { return false; }
  }

  // 2. 浏览器 / PWA 系统通知
  if (typeof Notification !== "undefined" && Notification.permission === "granted") {
    const opts = {
      body: payload.body,
      icon: connectionBase + "/icon-192.png",
      badge: connectionBase + "/icon-192.png",
      tag: notice.dedupeKey || payload.id,
      renotify: true,
      silent: !payload.sound,
      data: { threadId: payload.threadId, kind: payload.kind },
    };
    if (state.swReg && typeof state.swReg.showNotification === "function") {
      void state.swReg.showNotification(payload.title, opts).catch(() => {});
      return true;
    }
    try {
      const n = new Notification(payload.title, opts);
      n.onclick = () => {
        try { window.focus(); } catch {}
        if (payload.threadId) window.LoomaOpenThread?.(payload.threadId);
        n.close();
      };
      return true;
    } catch {}
  }
  return false;
}

function deliverMobileNotice(rawNotice, { force = false, via = "local", inboxOnly = false } = {}) {
  if (!rawNotice || typeof rawNotice !== "object") return false;
  const kind = String(rawNotice.kind || "task_completed");
  if (!force && isLegacyQuotaNotice(rawNotice)) {
    state.lastNoticePollMs = Math.max(state.lastNoticePollMs, Number(rawNotice.createdAtMs) || 0);
    return false;
  }
  if (!force && (!isNotifyKindAllowed(kind) ||
      (kind === "model_issue" && !issueEnabled(noticeType(rawNotice))))) {
    state.lastNoticePollMs = Math.max(state.lastNoticePollMs, Number(rawNotice.createdAtMs) || 0);
    return false;
  }

  const dedupeKey = String(rawNotice.dedupeKey || `${kind}:${rawNotice.id || Date.now()}`);
  if (!force && !rememberClientDedupeKey(dedupeKey)) return false;

  const nowMs = Number(rawNotice.createdAtMs || Date.now());
  const notice = {
    id: String(rawNotice.id || `ntf_${nowMs}_${Math.random().toString(36).slice(2, 6)}`),
    kind,
    severity: rawNotice.severity === "urgent" ? "urgent" : "normal",
    title: String(rawNotice.title || "Cantor 通知").trim(),
    body: String(rawNotice.body || "").trim(),
    threadId: String(rawNotice.threadId || "").trim(),
    provider: String(rawNotice.provider || "").trim(),
    requestId: String(rawNotice.requestId || "").trim(),
    dedupeKey,
    createdAtMs: nowMs,
  };

  // A Dot event must never skip older Codex messages on the history cursor.
  if (kind !== "attention" && kind !== "local_alert") {
    state.lastNoticePollMs = Math.max(state.lastNoticePollMs, nowMs);
  }
  if (kind === "task_completed" && notice.threadId) {
    state.lastCompletedNoticeAtByThread.set(notice.threadId, nowMs);
    untrackRunningThread(notice.threadId);
  }
  if (kind !== "test") {
    mergeRecentNotices([notice]);
  }

  const isVisible = document.visibilityState === "visible";
  const isViewingSameThread = isVisible && Boolean(notice.threadId) && notice.threadId === state.activeThreadId;
  const approvalInView = kind === "approval_required" && isViewingSameThread &&
    !$("approvalSheet").hidden && !$("approvalSheet").closest("[hidden]");
  const suppressForActiveChat = !force && (approvalInView || mutedThreads.has(notice.threadId) ||
    (state.notifyPrefs.onlyWhenBackground && isViewingSameThread && kind === "task_completed"));

  if (!suppressForActiveChat && kind !== "test" && nowMs > clearedThrough) {
    unreadNotices.add(dedupeKey);
    saveNoticeFlags();
  }
  renderNotifyTrigger();
  if (!$("notifySheetBackdrop")?.hidden) renderNotifyRecentList();

  if (suppressForActiveChat || (!force && focusDesk?.quiet(notice))) return false;
  if (inboxOnly) return true;

  const shouldSendSystem = force || !isVisible || !state.notifyPrefs.onlyWhenBackground || !isViewingSameThread;
  if (shouldSendSystem) {
    const accepted = dispatchSystemNotification(notice, via);
    if (!accepted && !isVisible) {
      state.seenNoticeKeys.delete(dedupeKey);
      return false;
    }
  }
  if (isVisible) {
    playNoticeTone(kind);
    vibrateNotice(kind);
  }
  return true;
}

function buildFallbackApprovalNotice(req) {
  if (!req?.id) return null;
  const pName = providerName(req.provider);
  const titleLabel = resolveLocalThreadTitle(req.threadId, req.threadTitle);
  const isUserInput = req.kind === "userInput";
  const parts = [];
  if (req.title) parts.push(String(req.title).trim());
  if (req.command) parts.push(`命令：${summarizeCommand(req.command)}`);
  else if (req.filePath) parts.push(`文件：${shortenLocalPathLabel(req.filePath)}`);
  else if (req.reason) parts.push(String(req.reason).trim().slice(0, 56));
  const detail = parts.filter(Boolean).join(" · ") || (isUserInput ? "请打开确认你的选项" : "需要你授权后才能继续执行");
  return {
    kind: "approval_required",
    severity: "urgent",
    title: `${isUserInput ? "需要你的确认" : "权限待审批"} · ${pName}`,
    body: `「${titleLabel}」${detail}`,
    threadId: String(req.threadId || ""),
    provider: String(req.provider || ""),
    requestId: String(req.id),
    dedupeKey: `approval:${req.id}`,
    createdAtMs: Date.now(),
  };
}

function classifyClientModelErrorTitle(errText = "", pName = "AI") {
  const s = String(errText || "");
  if (/(?:429|rate[_\s-]?limit|usage[_\s-]?limit|too many requests|quota|overloaded|限额|额度|限流|频控)/i.test(s)) {
    return `模型限流/额度不足 · ${pName}`;
  }
  if (/only allows codex official clients/i.test(s)) {
    return `模型受客户端限制 · ${pName}`;
  }
  if (/(?:401|403|unauthorized|forbidden|invalid[_\s-]?api[_\s-]?key|token expired|鉴权|未登录|认证失败)/i.test(s)) {
    return `模型鉴权失效 · ${pName}`;
  }
  if (/(?:单回合.*(?:无新响应|超过上限)|ACP 请求超时 \(session\/prompt\)|\bturn_timeout\b)/i.test(s)) {
    return `任务执行超时 · ${pName}`;
  }
  if (/(?:502|503|504|timeout|econnrefused|fetch failed|bad gateway|线路|网络|超时)/i.test(s)) {
    return `模型线路异常 · ${pName}`;
  }
  return `模型执行异常 · ${pName}`;
}

function extractClientErrText(err) {
  if (!err) return "";
  if (typeof err === "string") return err.trim();
  return String(err.shortError || err.additionalDetails || err.message || err.reason || err.error?.message || "").trim();
}

function isIgnorableClientErrText(errText = "") {
  return /already has an active writer|\bactive writer\b|会话锁/i.test(String(errText || ""));
}

function triggerClientModelIssue({ threadId = "", provider = "", error = null, turnId = "", fallbackTitle = "" }) {
  const errText = extractClientErrText(error);
  if (isIgnorableClientErrText(errText)) return;
  const now = Date.now();
  if (threadId) {
    const prevAt = state.lastThreadIssueAt.get(threadId) || 0;
    if (now - prevAt < 8_000) return;
    state.lastThreadIssueAt.set(threadId, now);
  }
  const pName = providerName(provider);
  const titleLabel = threadId ? resolveLocalThreadTitle(threadId, fallbackTitle) : "";
  const cleanDetail = (errText || "模型响应异常，请查看详情").slice(0, 90);
  deliverMobileNotice({
    kind: "model_issue",
    severity: "urgent",
    title: classifyClientModelErrorTitle(errText, pName),
    body: titleLabel ? `「${titleLabel}」${cleanDetail}` : cleanDetail,
    threadId,
    provider: String(provider || ""),
    dedupeKey: `issue:${threadId || provider}:${turnId || "err"}:${Math.floor(now / 10_000)}`,
    createdAtMs: now,
  });
}

function triggerClientTurnCompleted(evt, isCodex = false) {
  const tid = String(evt?.threadId || "").trim();
  if (!tid) return;
  const turn = isCodex ? (evt.params?.turn || {}) : (evt.turn || {});
  const status = String(isCodex ? (turn.status || "completed") : (evt.status || "completed")).toLowerCase();
  if (status === "interrupted" || status === "cancelled" || status === "canceled") return;
  const turnId = String(isCodex ? (turn.id || evt.params?.turnId || "") : (evt.turnId || turn.id || "")).trim();
  if (status === "failed") {
    const rawErr = isCodex ? (turn.error || evt.params?.error || "执行失败") : (evt.error || "执行失败");
    triggerClientModelIssue({
      threadId: tid,
      provider: evt.provider || (isCodex ? "codex" : ""),
      error: rawErr,
      turnId,
      fallbackTitle: evt.title,
    });
    return;
  }
  const pName = providerName(evt.provider || (isCodex ? "codex" : ""));
  const titleLabel = resolveLocalThreadTitle(tid, evt.title);
  let rawMsg = "";
  if (isCodex) {
    const items = Array.isArray(turn.items) ? turn.items : [];
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (items[i]?.type === "agentMessage" && items[i].text) {
        rawMsg = items[i].text;
        break;
      }
    }
  } else {
    rawMsg = String(evt.lastAgentMessage || "");
  }
  const preview = rawMsg
    .replace(/```[\s\S]*?```/g, " [代码] ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 68);
  deliverMobileNotice({
    kind: "task_completed",
    severity: "normal",
    title: `任务已完成 · ${pName}`,
    body: `「${titleLabel}」${preview || "已执行完毕，点击查看结果"}`,
    threadId: tid,
    provider: String(evt.provider || (isCodex ? "codex" : "")),
    dedupeKey: `completed:${tid}:${turnId || Math.floor(Date.now() / 4000)}`,
    createdAtMs: Date.now(),
  });
}

// Only needed until the desktop can emit episode-based quota notices.
function checkClientQuotaLowAlerts(quotas) {
  for (const q of quotas) {
    const warning = state.checkQuota(q, state.notifyPrefs.quotaLowThreshold ?? 10);
    if (!warning) continue;
    deliverMobileNotice({
      kind: "model_issue",
      severity: "urgent",
      ...quotaWarningText(warning, providerName(q.provider), q.summaryText),
      provider: q.provider,
      dedupeKey: `quota:v2:local:${q.provider}:${Date.now()}:${Math.random()}`,
    });
  }
}

function renderNotifyTrigger() {
  const enabled = Boolean(state.notifyPrefs.enabled);
  try { window.HarmonyBridge?.syncNoticesEnabled?.(enabled); } catch {}
  const hasUnread = state.unreadNoticeCount > 0;
  for (const [btnId, dotId] of [["notifyBtn", "notifyBadgeDot"], ["chatNotifyBtn", "chatNotifyBadgeDot"]]) {
    const btn = $(btnId);
    const dot = $(dotId);
    if (!btn || !dot) continue;
    btn.classList.toggle("is-enabled", enabled);
    btn.classList.toggle("has-unread", hasUnread);
    dot.hidden = !hasUnread;
  }
}

let noticePage = "inbox";
let unreadOnly = false;
const noticeFlagsKey = "cantor-inbox-v1" + connectionBase;
const noticeKey = n => String(n?.dedupeKey || n?.id || "");
let noticeFlags = {};
try { noticeFlags = JSON.parse(localStorage.getItem(noticeFlagsKey) || "{}") || {}; } catch {}
const unreadNotices = new Set(Array.isArray(noticeFlags.unread) ? noticeFlags.unread : []);
let clearedThrough = Number(noticeFlags.clearedThrough) || 0;
let issueTypes = noticeFlags.issues || null;
function saveNoticeFlags() {
  state.unreadNoticeCount = unreadNotices.size;
  try {
    localStorage.setItem(noticeFlagsKey, JSON.stringify({ unread: [...unreadNotices], issues: issueTypes, clearedThrough }));
  } catch {}
}

function noticeType(notice) {
  const key = noticeKey(notice);
  if (/^quota[:_]/.test(key)) return "quota";
  if (/^host_(offline|online):/.test(key)) return "connection";
  return "model";
}

function issueEnabled(key) {
  return state.notifyPrefs.onModelIssue !== false && issueTypes?.[key] !== false;
}

function setIssueEnabled(key, enabled) {
  const next = { model: issueEnabled("model"), quota: issueEnabled("quota"), connection: issueEnabled("connection") };
  next[key] = enabled;
  issueTypes = next;
  saveNoticeFlags();
  // The shared server has a single model_issue subscription. Filter its
  // subtypes on this phone and keep the umbrella enabled for remaining kinds.
  const any = Object.values(next).some(Boolean);
  if (any !== state.notifyPrefs.onModelIssue) void persistNotifyConfig({ onModelIssue: any });
  else renderNotifySheet();
  if (!$("connSheetBackdrop").hidden) renderConnection();
}

let attentionPage;
const attentionApi = attentionTransport(apiGet,apiPost);
function showNotifyPage(page) {
  const initial = $("notifySheetBackdrop").hidden;
  noticePage = page;
  $("noticeInbox").hidden = page !== "inbox";
  $("attentionPage").hidden = page !== "attention";
  if (page === "attention") attentionPage.open();
  else attentionPage?.close();
  $("noticeSettings").hidden = page !== "settings";
  $("notifyWebhookDetails").hidden = page !== "webhook";
  $("noticeManage").hidden = page !== "inbox";
  $("noticeDone").hidden = page === "inbox";
  $("noticeDone").textContent = page === "webhook" ? "关闭" : "完成";
  $("noticePageTitle").textContent = { inbox: "通知中心", settings: "通知设置", webhook: "电脑端推送", attention: "置顶关注" }[page];
  $("notifySheetBackdrop").hidden = false;
  renderNotifySheet();
  if (initial) void syncNotifyConfigFromServer();
}

function readNotice(key) {
  if (key) unreadNotices.delete(key);
  else unreadNotices.clear();
  saveNoticeFlags();
  renderNotifyTrigger();
  renderNotifyRecentList();
}

function bindNoticePages() {
  attentionPage = createAttentionPage({
    root:$("attentionPage"), ...attentionApi, escape:escapeHtml, toast:showToast, copy:copyMobileText,
    active:()=>noticePage==="attention" && !$("notifySheetBackdrop").hidden,
    enabled:()=>state.notifyPrefs.enabled,
  });
  $("openAttention").onclick = () => showNotifyPage("attention");
  $("noticeManage").onclick = $("noticePreferences").onclick = () => showNotifyPage("settings");
  $("openWebhook").onclick = () => showNotifyPage("webhook");
  $("noticeDone").onclick = closeNotifySheet;
  $("noticeMarkAll").onclick = () => readNotice();
  $("noticeQuota").onchange = e => setIssueEnabled("quota", e.target.checked);
  $("noticeConnection").onchange = e => setIssueEnabled("connection", e.target.checked);
  $("notifyWebhookUrlInput").oninput = e => { e.target.dataset.editing = "true"; };
  document.querySelectorAll("[data-notice-filter]").forEach(btn => {
    btn.onclick = () => {
      unreadOnly = btn.dataset.noticeFilter === "unread";
      renderNotifyRecentList();
    };
  });
}

function renderNotifyRecentList() {
  const list = $("notifyRecentList");
  const items = state.recentNotices.filter(n => !unreadOnly || unreadNotices.has(noticeKey(n)));
  $("noticePreferences").querySelector("small").textContent = state.notifyPrefs.enabled ? "已开启" : "已关闭";
  $("noticeMarkAll").disabled = !unreadNotices.size;
  document.querySelectorAll("[data-notice-filter]").forEach(btn => {
    const unread = btn.dataset.noticeFilter === "unread";
    btn.classList.toggle("is-active", unread === unreadOnly);
    btn.setAttribute("aria-pressed", String(unread === unreadOnly));
    if (unread) btn.textContent = "未读 " + unreadNotices.size;
  });
  $("notifyClearRecentBtn").hidden = !items.length || unreadOnly;
  list.innerHTML = items.map(n => {
    const key = noticeKey(n);
    const unixSec = Math.floor(Number(n.createdAtMs || Date.now()) / 1000);
    const type = noticeType(n);
    const info = n.kind === "attention" ? "置顶关注" : n.kind === "local_alert" ? "电脑提醒" :
      n.kind === "approval_required" ? "待处理" : n.kind === "task_completed" ? "已完成" :
      type === "quota" ? "额度提醒" : type === "connection" ? "设备连接" : "模型异常";
    const tag = ALLOWED_PROVIDERS.has(n.provider) ? providerName(n.provider) : "";
    const unread = unreadNotices.has(key);
    return `<button type="button" class="notice-entry" data-notice-thread="${escapeHtml(n.threadId || "")}"
      data-notice-key="${escapeHtml(key)}" data-kind="${escapeHtml(n.kind)}">
      <span class="notice-avatar">${tag ? brandIconHtml(n.provider, "list-engine") : icon("desktop", 18)}${unread ? '<i aria-label="未读"></i>' : ""}</span>
      <span class="notice-copy">
        <span class="notice-kind">${tag ? escapeHtml(tag) + " · " : ""}<b>${info}</b><time>${escapeHtml(formatRelativeTime(unixSec))}</time></span>
        <strong>${escapeHtml(n.title || "Cantor 通知")}</strong>
        ${n.body ? `<span>${escapeHtml(n.body)}</span>` : ""}
      </span>
    </button>`;
  }).join("") || `<div class="notice-empty">${icon("bell", 26)}<span>${unreadOnly ? "没有未读提醒" : "还没有通知"}</span></div>`;
}

function renderNotifyWebhookMeta() {
  const wh = state.notifyPrefs.webhook || DEFAULT_NOTIFY_PREFS.webhook;
  const preset = WEBHOOK_PRESETS_UI.find((p) => p.id === wh.preset) || WEBHOOK_PRESETS_UI[0];
  const row = $("notifyWebhookPresetRow");
  if (row) {
    row.innerHTML = WEBHOOK_PRESETS_UI.map((p) => (
      `<button type="button" class="dir-chip ${p.id === preset.id ? "is-active" : ""}" data-wh-preset="${escapeHtml(p.id)}">${escapeHtml(p.label)}</button>`
    )).join("");
  }
  const urlInput = $("notifyWebhookUrlInput");
  if (urlInput) {
    urlInput.placeholder = preset.placeholder;
    if (!urlInput.dataset.editing && document.activeElement !== urlInput) urlInput.value = wh.url || "";
  }
  const hint = $("notifyWebhookHint");
  if (hint) hint.textContent = preset.hint;
  const secretInput = $("notifyWebhookSecretInput");
  if (secretInput) {
    secretInput.placeholder = wh.secretConfigured
      ? "已保存密钥（留空保持不变，输入新值可覆盖）"
      : preset.secretHint;
  }
  const tag = $("notifyWebhookStateTag");
  if (tag) {
    const active = Boolean(wh.enabled && wh.url);
    tag.textContent = active ? `已启用 · ${preset.label}` : "未启用";
    tag.classList.toggle("is-on", active);
  }
  const statusEl = $("notifyWebhookStatusLine");
  if (statusEl) {
    const st = state.notifyLastWebhookStatus;
    if (!state.notifyServerSupported) {
      statusEl.hidden = false;
      statusEl.className = "notify-webhook-status";
      statusEl.textContent = "提示：远程直推需在电脑端重启 Cantor 守护服务后生效（应用内/系统通知已立即可用）。";
    } else if (st) {
      statusEl.hidden = false;
      statusEl.className = `notify-webhook-status ${st.ok ? "is-ok" : "is-err"}`;
      statusEl.textContent = st.ok
        ? `最近远程推送成功（${st.detail || "OK"}）`
        : `最近远程推送失败：${st.detail || "请检查地址与密钥"}`;
    } else {
      statusEl.hidden = true;
    }
  }
}

function renderNotifySheet() {
  const p = state.notifyPrefs;
  const master = $("notifyMasterSwitch");
  if (master) master.checked = Boolean(p.enabled);
  const sDone = $("notifyTaskCompletedSwitch");
  if (sDone) sDone.checked = p.onTaskCompleted !== false;
  const sApr = $("notifyApprovalSwitch");
  if (sApr) sApr.checked = p.onApprovalRequired !== false;
  const sErr = $("notifyModelIssueSwitch");
  if (sErr) sErr.checked = issueEnabled("model");
  $("noticeQuota").checked = issueEnabled("quota");
  $("noticeConnection").checked = issueEnabled("connection");
  const sBg = $("notifyOnlyBgSwitch");
  if (sBg) sBg.checked = p.onlyWhenBackground !== false;
  const sWh = $("notifyWebhookSwitch");
  if (sWh) sWh.checked = Boolean(p.webhook?.enabled);

  const eventsCard = $("notifyEventsCard");
  if (eventsCard) eventsCard.classList.toggle("is-muted", !p.enabled);

  const soundChip = $("notifySoundChip");
  if (soundChip) {
    soundChip.classList.toggle("is-active", p.sound !== false);
    soundChip.setAttribute("aria-pressed", p.sound !== false ? "true" : "false");
  }
  const vibChip = $("notifyVibrateChip");
  if (vibChip) {
    vibChip.classList.toggle("is-active", p.vibrate !== false);
    vibChip.setAttribute("aria-pressed", p.vibrate !== false ? "true" : "false");
  }

  const perm = getDeviceNotificationPermission();
  const permBar = $("notifyPermBar");
  const permBadge = $("notifyPermBadge");
  const grantBtn = $("notifyGrantBtn");
  if (permBar && permBadge && grantBtn) {
    permBar.classList.remove("is-ok", "is-warn");
    if (!p.enabled) {
      permBar.hidden = true;
    } else if (perm === "granted") {
      permBar.hidden = false;
      permBar.classList.add("is-ok");
      permBadge.textContent = hasNativeNotificationBridge()
        ? "系统通知权限已开启，横幅由系统设置控制。"
        : "已允许浏览器发送系统通知。";
      grantBtn.hidden = true;
    } else if (perm === "denied") {
      permBar.hidden = false;
      permBar.classList.add("is-warn");
      permBadge.textContent = "系统通知已关闭。仍可在 Cantor 通知中心查看记录。";
      grantBtn.hidden = true;
    } else if (perm === "prompt") {
      permBar.hidden = false;
      permBar.classList.add("is-warn");
      permBadge.textContent = "允许系统通知后，可在手机通知栏查看提醒。";
      grantBtn.hidden = false;
    } else if (isLegacyNativeShell()) {
      permBar.hidden = false;
      permBar.classList.add("is-warn");
      permBadge.textContent = "当前版本不支持系统通知，请更新 Cantor。提醒仍会保留在通知中心。";
      grantBtn.hidden = true;
    } else {
      permBar.hidden = false;
      permBadge.textContent = "当前环境不支持系统通知。请在 Cantor 通知中心查看提醒。";
      grantBtn.hidden = true;
    }
  }

  renderNotifyWebhookMeta();
  renderNotifyRecentList();
}

function openNotifySheet() {
  unreadOnly = false;
  showNotifyPage("inbox");
}

function backNotifyPage() {
  if (noticePage === "inbox") closeNotifySheet();
  else showNotifyPage(noticePage === "webhook" ? "settings" : "inbox");
}

function closeNotifySheet() {
  attentionPage?.close();
  $("notifySheetBackdrop").hidden = true;
  $("notifyWebhookSecretInput").value = "";
  delete $("notifyWebhookUrlInput").dataset.editing;
}

function initNotifications() {
  loadNotifyPrefsLocal();
  mergeRecentNotices();
  renderNotifyTrigger();
  registerNotificationServiceWorker();
  window.LoomaOpenThread = (threadId) => {
    const tid = String(threadId || "").trim();
    if (!tid) return;
    const dotId=parseDotNotice(tid);
    if (dotId!==null) return openDotNotice(dotId);
    if (tid.startsWith("cantor-dot:")) return false;
    closeNotifySheet();
    void openThread(tid);
  };
  window.LoomaNotificationPermissionChanged = (perm) => {
    renderNotifySheet();
    if (String(perm || "").toLowerCase() === "granted") {
      showToast("系统通知权限已开启");
    }
  };
  void syncNotifyConfigFromServer();
}

let realtimeControl;
let connectedAt = 0;
let probeDuration = 0;
function renderConnection() {
  const bridge = window.HarmonyBridge;
  const online = state.sseConnected;
  const offline = $("connDot").classList.contains("is-error");
  $("nativeScanBtn").hidden = typeof bridge?.openScanner !== "function";
  $("nativeLinesBtn").hidden = typeof bridge?.openLineManager !== "function";
  let line = connectionBase ? "中继线路" : "直连线路";
  try { line = bridge?.getActiveLabel?.() || line; } catch {}
  $("lineLabel").textContent = line;
  $("connectionTitle").textContent = online ? "工作电脑已连接" : offline ? "连接已中断" : "正在恢复实时连接";
  $("connectionSignal").innerHTML = icon(online ? "check" : offline ? "warn" : "refresh", 19);
  $("connectionDiagram").classList.toggle("offline", !online);
  const sync = connectedAt ? "上次同步 " + new Date(connectedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : "";
  $("connSheetInfo").textContent = [line, online && probeDuration ? "最近检测 " + probeDuration + " ms" : "", sync].filter(Boolean).join(" · ");
  $("connectionCaution").hidden = online;
  $("connectionNotify").checked = issueEnabled("connection") && state.notifyPrefs.enabled;
  $("refreshAllBtn").className = online ? "secondary-full-btn" : "primary-full-btn";
  $("refreshAllBtn").innerHTML = icon("refresh", 16) + (online ? " 同步最新状态" : " 重新连接");
}

function openConnSheet() {
  renderConnection();
  $("connSheetBackdrop").hidden = false;
}

function closeConnSheet() {
  $("connSheetBackdrop").hidden = true;
}

/* 导入微信需求 / 合并聊天记录（文件传输助手一键抓取 + 鸿蒙系统分享接收） */
// The desktop receipt and the mobile draft use the same parser.
const WX_DEFAULT_PROMPT = "以下是从微信转发/导入的客户聊天记录与附带素材，请先通读文字与全部图片/文档，提炼一份清晰的结构化需求清单（项目目标、核心内容与硬性要求、交付物格式、时间节点、尚待与客户确认的模糊点）：";

function parseWeChatTextClient(rawText = "") {
  const parsed = parseWeChatChatText(rawText);
  return { ...parsed, mediaCount: parsed.mediaMentions.length };
}

function setWxCaptureStatus(text = "", tone = "") {
  const el = $("wxCaptureStatus");
  if (!el) return;
  if (!text) {
    el.hidden = true;
    el.textContent = "";
    el.className = "wx-capture-status";
    return;
  }
  el.hidden = false;
  el.textContent = text;
  el.className = `wx-capture-status${tone ? ` is-${tone}` : ""}`;
}

function syncWxReviewButton() {
  const empty = !$("wxRawTextInput").value.trim() &&
    !state.wxAttachments.length && !state.wxCapturedFiles.length;
  $("wxReviewBtn").hidden = empty;
  $("wxSubmitRow").hidden = empty;
  $("wxClearBtn").hidden = empty;
  $("wxFormatChip").hidden = empty;
  $("wxTargetField").hidden = empty || !state.activeThreadId;
}

let wxReviewSnapshot;
function closeWxReview() {
  $("wxReview").hidden = true;
  $("wxReviewContent").replaceChildren();
  wxReviewSnapshot = null;
}

function openWxReview() {
  if (wxCaptureRequestId || $("wechatImportBackdrop").hidden) return;
  const raw = $("wxRawTextInput").value.trim();
  const parsed = parseWeChatTextClient(raw);
  const formatted = parsed.isStructured && state.wxAutoFormat;
  const entries = !raw ? [] : formatted ? parsed.messages : [{ sender: "原文", body: raw }];
  const files = [...state.wxCapturedFiles, ...state.wxAttachments];
  if (!entries.length && !files.length) return;
  wxReviewSnapshot = { prompt: buildWeChatComposedPrompt(), target: state.wxTarget, files };
  const meta = [];
  if (raw) meta.push(formatted ? `${entries.length} 条消息` : `${raw.split("\n").length} 行文字`);
  if (formatted && parsed.senders.length) meta.push(`${parsed.senders.length} 人`);
  if (files.length) meta.push(`${files.length} 个附件`);
  const content = $("wxReviewContent");
  content.innerHTML = `<div class="wx-summary">${icon("wx", 24)}<div>${formatted ? "聊天记录" : "微信内容"}
    <small>${meta.join(" · ")}</small></div></div>` + entries.map(item => `
    <article><header>${escapeHtml(item.sender || "消息")}<time>${escapeHtml(item.time || "")}</time></header>
    <p>${escapeHtml(item.body)}</p></article>`).join("") + files.map((file, idx) => {
      const src = idx < state.wxCapturedFiles.length
      ? ((file.isImage || file.kind === "screenshot") ? resolveWxCapturedPreviewUrl(file, 460) : "") :
        file.isImage && file.previewUrl?.startsWith("blob:") ? file.previewUrl : "";
      const thumb = src && (src.startsWith("blob:") || src.startsWith(connectionBase + "/api/wechat/file?"))
        ? `<img loading="lazy" decoding="async" alt="" src="${escapeHtml(src)}" />` : icon("file");
      return `<div class="wx-review-item">${thumb}${escapeHtml(file.name || "附件 " + (idx + 1))}</div>`;
    }).join("");
  $("wxReviewConfirm").textContent = state.wxTarget === "chat" ? "填入当前会话草稿" : "填入新任务草稿";
  $("wxReview").hidden = false;
  content.scrollTop = 0;
}

function confirmWxReview() {
  const previous = wxReviewSnapshot;
  if (!previous || wxCaptureRequestId) return;
  const files = [...state.wxCapturedFiles, ...state.wxAttachments];
  if (previous.target !== state.wxTarget || previous.prompt !== buildWeChatComposedPrompt() ||
      files.length !== previous.files.length || files.some((file, i) => file !== previous.files[i])) {
    closeWxReview();
    showToast("导入内容已变更，请重新预览");
    return;
  }
  void applyWeChatImport({ autoSend: false });
}

function renderWxParseMeta() {
  syncWxReviewButton();
  const metaEl = $("wxParseMeta");
  const raw = String($("wxRawTextInput")?.value || "");
  if (!metaEl) return;
  const parsed = parseWeChatTextClient(raw);
  if (!raw.trim()) {
    metaEl.hidden = true;
    metaEl.textContent = "";
    return;
  }
  const bits = [];
  if (parsed.isStructured) {
    bits.push(`已识别 ${parsed.messageCount} 条聊天消息`);
    if (parsed.senders.length) bits.push(`${parsed.senders.length} 位发送者`);
  } else {
    bits.push(`共 ${parsed.messageCount} 行文本`);
  }
  if (parsed.mediaCount > 0) bits.push(`提及 ${parsed.mediaCount} 处图片/文件`);
  metaEl.hidden = state.wxCapturedFiles.length > 0;
  metaEl.textContent = bits.join(" · ");
}

function renderWxBadge() {
  const btn = $("wechatImportBtn");
  const dot = $("wxInboxBadgeDot");
  if (!btn || !dot) return;
  const unread = state.wxInboxItems.filter((it) => !it.imported).length || Number(state.wxConfig?.unreadCount || 0);
  btn.classList.remove("is-enabled");
  btn.classList.toggle("has-unread", unread > 0);
  dot.hidden = unread <= 0;
}

function renderWxConfigUi() {
  const cfg = state.wxConfig || {};
  const shotBtn = $("wxShotToggleChip");
  const shotOn = cfg.captureScreenshots !== false;
  if (shotBtn) {
    shotBtn.classList.toggle("is-active", shotOn);
    shotBtn.setAttribute("aria-pressed", shotOn ? "true" : "false");
  }
  renderWxBadge();
}

function renderWxInboxList() {
  const sec = $("wxInboxSection");
  const listEl = $("wxInboxList");
  if (!sec || !listEl) return;
  const items = state.wxInboxItems;
  if (!items.length) {
    sec.hidden = true;
    listEl.innerHTML = "";
    return;
  }
  sec.hidden = false;
  $("wxHistoryCount").textContent = String(items.length);
  listEl.innerHTML = items.map((it) => {
    const title = it.recordTitle || it.sourceWindow || "微信转发记录";
    const preview = String(it.text || "").replace(/\s+/g, " ").trim().slice(0, 92)
      || (it.files?.length ? `包含 ${it.files.length} 个截图/文件` : "点击载入查看");
    const count = wxArchiveCount(it) || it.files?.length;
    const fileTag = count ? ` · ${count} 附件` : "";
    const unixSec = Math.floor(Number(it.createdAtMs || Date.now()) / 1000);
    const timeLabel = formatRelativeTime(unixSec) || "刚刚";
    return `
      <button type="button" class="wx-inbox-item ${it.imported ? "" : "is-unread"}" data-load-wx-inbox="${escapeHtml(it.id)}">
        <span class="wx-inbox-dot" aria-hidden="true"></span>
        <div class="wx-inbox-body">
          <div class="wx-inbox-head">
            <span class="wx-inbox-title">${escapeHtml(title)}${escapeHtml(fileTag)}</span>
            <span class="wx-inbox-time">${escapeHtml(timeLabel)}</span>
          </div>
          <div class="wx-inbox-preview">${escapeHtml(preview)}</div>
        </div>
      </button>
    `;
  }).join("");
}

let wxInboxVersion = 0;
let wxInboxRead = null;
function readCurrentWechatInbox() {
  // Opening the sheet and immediately tapping Capture share one in-flight
  // capability read. Never cache a result or share request-specific receipts.
  if (wxInboxRead?.version === wxInboxVersion) return wxInboxRead.promise;
  const read = { version: wxInboxVersion };
  read.promise = apiGet("/api/wechat/inbox").finally(() => {
    if (wxInboxRead === read) wxInboxRead = null;
  });
  wxInboxRead = read;
  return read.promise;
}
async function syncWeChatInboxFromServer() {
  const version = wxInboxVersion;
  try {
    const res = await readCurrentWechatInbox();
    if (version !== wxInboxVersion) return;
    state.wxTargetSelection = res?.capabilities?.targetSelection === true;
    if (res?.config) state.wxConfig = { ...state.wxConfig, ...res.config };
    if (Array.isArray(res?.items)) state.wxInboxItems = res.items;
    if (res?.activeProgress?.active && (!wxCaptureRequestId || res.activeProgress.captureRequestId === wxCaptureRequestId)) {
      applyServerWxProgress(res.activeProgress);
    }
    renderWxConfigUi();
    renderWxInboxList();
  } catch {}
}

async function updateWeChatWatchConfig(patch = {}) {
  state.wxConfig = { ...state.wxConfig, ...patch };
  renderWxConfigUi();
  try {
    const res = await apiPost("/api/wechat/config", patch);
    if (res?.config) {
      state.wxConfig = { ...state.wxConfig, ...res.config };
      renderWxConfigUi();
    }
    return true;
  } catch (err) {
    showToast(Number(err?.status) === 404 ? "请先重启电脑端 Cantor 服务以启用自动监听" : `保存失败：${err.message}`, 3000);
    return false;
  }
}

// A running older host can list only ten files. New receipts use a batch-local
// index of originals. Keep the previous ZIP reader for existing history.
function wxArchiveCount(item) {
  if (item?.files?.length !== 10) return 0;
  const indexed = wxOriginalIndexNote(item);
  if (indexed) return indexed.count;
  const zip = item.files[9];
  const match = /^微信原件_10-(\d+)_[0-9a-f]{16}\.zip$/.exec(zip?.name || "");
  const count = Number(match?.[1]);
  return Number.isSafeInteger(count) && count > 10 &&
    item.warning?.includes("已收齐 " + count + " 个原件，第 10 个起另有 ZIP 备份。") ? count : 0;
}

function wxOriginalIndexNote(item) {
  const match = /已收齐 (\d+) 个原件，若只看到前 10 个，请刷新手机页面并重新载入这条记录。/.exec(item?.warning || "");
  const count = Number(match?.[1]);
  return Number.isSafeInteger(count) && count > 10 ? { count, note: match[0] } : null;
}

async function expandWxArchive(item) {
  const indexed = wxOriginalIndexNote(item);
  const count = wxArchiveCount(item);
  // Never replace a draft with just the first ten files. Historical ZIP
  // receipts already include the remaining bytes and still work offline.
  const failed = () => indexed ? { ...item, ok: false, incomplete: true, files: [],
    warning: "整批 " + indexed.count + " 个原件尚未载入，已保留草稿。请从抓取记录重新载入。" } : item;
  if (!count) return failed();
  const last = item.files[9];
  const batch = String(last?.batchId || "");
  const path = String(last?.path || "");
  if (!/^[0-9a-zA-Z_-]{10,48}$/.test(batch) ||
      !path.replaceAll("\\", "/").endsWith("/" + batch + "/" + last.name)) return failed();
  const base = path.slice(0, -last.name.length);
  const url = name => "/api/wechat/file?batch=" + encodeURIComponent(batch) + "&name=" + encodeURIComponent(name);
  try {
    const indexUrl = url(indexed ? "wechat-originals-" + batch + ".json" : last.name + ".json");
    let data;
    try {
      data = await apiGet(indexUrl);
    } catch (error) {
      // A dropped index request must not trigger another desktop capture.
      if (!indexed || !isWeChatCaptureNetworkError(error)) throw error;
      await new Promise(resolve => setTimeout(resolve, 400));
      data = await apiGet(indexUrl);
    }
    if (data?.version !== (indexed ? 2 : 1) || data.batch !== batch || !Array.isArray(data.files) ||
        data.files.length !== (indexed ? count : count - 9)) return failed();
    const files = indexed ? [] : item.files.slice(0, 9);
    const seen = new Set(indexed ? [] : item.files.map(file => file.name.toLowerCase()));
    for (const row of data.files) {
      const { name, size } = row || {};
      if (typeof name !== "string" || !name || name.trim() !== name || name.endsWith(".")
          || /[<>:"/\\|?*\u0000-\u001f]/.test(name) || seen.has(name.toLowerCase())
          || !Number.isSafeInteger(size) || size <= 0) return failed();
      if (indexed && files.length < 10) {
        const original = item.files[files.length];
        if (original.batchId !== batch || original.path !== base + name ||
            original.name !== name || original.size !== size || original.kind !== "file") return failed();
      }
      seen.add(name.toLowerCase());
      files.push({ name, size, sizeLabel: formatAttachBytes(size), path: base + name,
        kind: "file", isImage: /\.(png|jpe?g|webp|gif|bmp)$/i.test(name), batchId: batch, previewUrl: url(name) });
    }
    const note = indexed?.note || "已收齐 " + count + " 个原件，第 10 个起另有 ZIP 备份。";
    return { ...item, files, warning: item.warning.replace(note, "").trim() };
  } catch {
    return failed();
  }
}

let wxHistoryLoad = 0;
async function loadWeChatInboxEntry(itemId) {
  const ticket = ++wxHistoryLoad;
  const version = wxDraftVersion;
  let item = state.wxInboxItems.find((x) => x.id === itemId);
  if (!item || wxCaptureRequestId) return;
  if (wxArchiveCount(item) || wxOriginalIndexNote(item)) {
    setWxCaptureStatus("正在读取整批原件…");
    item = await expandWxArchive(item);
    if (ticket !== wxHistoryLoad || wxCaptureRequestId || $("wechatImportBackdrop").hidden ||
        !state.wxInboxItems.some(row => row.id === itemId)) return;
    if (item.incomplete || item.ok === false) {
      setWxCaptureStatus(item.warning || "未读取到完整原件，已保留草稿。", "warn");
      return;
    }
    if (version !== wxDraftVersion) {
      setWxCaptureStatus("已保留刚编辑的内容，如需载入请重新选择记录。", "warn");
      return;
    }
  }
  const textarea = $("wxRawTextInput");
  ++wxDraftVersion;
  if (textarea) textarea.value = String(item.text || "").trim();
  state.wxCapturedFiles = Array.isArray(item.files) ? item.files.slice() : [];
  renderWxCapturedFiles();
  renderWxParseMeta();
  const title = item.recordTitle || item.sourceWindow || "文件传输助手";
  setWxCaptureStatus(item.warning || `已载入：${title}`, item.warning ? "warn" : "ok");
  $("wxInboxSection").open = false;
  state.wxPendingAckId = !item.imported ? item.id : "";
  revealWxFiles();
}

function resolveWxCapturedPreviewUrl(file, width = 720) {
  const raw = String(file?.previewUrl || "").trim();
  if (!raw) return "";
  const full = raw.startsWith("/api/") ? connectionBase + raw : raw;
  if (width > 0 && width < 1600 && full.includes("/api/wechat/file?") && !/[?&]w=/.test(full)) {
    return `${full}&w=${Math.round(width)}`;
  }
  return full;
}

function syncWxMediaFieldVisibility() {
  syncWxReviewButton();
  const field = $("wxMediaField");
  if (!field) return;
  const count = state.wxAttachments.length + state.wxCapturedFiles.length;
  field.hidden = !count;
  const shots = state.wxCapturedFiles.filter(f => f.kind === "screenshot").length;
  $("wxMediaSummary").textContent = shots
    ? `本次附件 · ${count > shots ? (count - shots) + " 个原件、" : ""}${shots} 张截屏`
    : `本次附件 · ${count} 个`;
}

function revealWxFiles() {
  if (!state.wxCapturedFiles.length) return;
  requestAnimationFrame(() => {
    const panel = $("wechatImportBackdrop").querySelector(".sheet-panel");
    const field = $("wxMediaField");
    if (field.hidden || !panel.clientHeight) return;
    const top = panel.getBoundingClientRect().top;
    const end = field.getBoundingClientRect().bottom;
    const start = $("wxCaptureStatus").getBoundingClientRect().top;
    if (end > top + panel.clientHeight - 8 || start < top) {
      panel.scrollTop += start - top - 18;
    }
  });
}

function renderWxCapturedFiles() {
  const listEl = $("wxCapturedFilesList");
  if (!listEl) return;
  if (!state.wxCapturedFiles.length) {
    listEl.hidden = true;
    listEl.innerHTML = "";
    syncWxMediaFieldVisibility();
    return;
  }
  listEl.hidden = false;
  listEl.innerHTML = state.wxCapturedFiles.map((f, idx) => {
    const isImg = Boolean(f.isImage || f.kind === "screenshot");
    const meta = getFileTypeMeta(f.name || "");
    const isVid = /\.(?:mp4|mov|mkv|avi|webm|m4v)$/i.test(f.name || "");
    const isAud = /\.(?:mp3|m4a|wav|aac|flac|ogg)$/i.test(f.name || "");
    const kindLabel = f.kind === "screenshot"
      ? "记录内嵌截屏"
      : (isImg ? "微信图片原件" : (isVid ? "微信视频原件" : (isAud ? "微信音频原件" : "微信文件原件")));
    const resolvedThumb = isImg ? resolveWxCapturedPreviewUrl(f, 720) : "";
    const thumbHtml = isImg && resolvedThumb
      ? `<img class="wx-captured-thumb" src="${escapeHtml(resolvedThumb)}" alt="${escapeHtml(f.name || "截屏")}" data-preview-wx-img="${idx}" />`
      : `<span class="file-badge is-sm tone-${escapeHtml(meta.tone)}">${escapeHtml(meta.badge)}</span>`;
    return `
      <div class="wx-captured-item">
        <div class="wx-captured-left">
          ${thumbHtml}
          <div class="wx-captured-info">
            <span class="wx-captured-name">${escapeHtml(f.name || "已采集文件")}</span>
            <span class="wx-captured-size">${kindLabel} · ${escapeHtml(f.sizeLabel || formatAttachBytes(f.size || 0))}</span>
          </div>
        </div>
        <button type="button" class="wx-captured-rm" data-rm-wx-captured="${idx}" aria-label="移除已采集文件">×</button>
      </div>
    `;
  }).join("");
  syncWxMediaFieldVisibility();
}

function renderWxImportControls() {
  const hasChat = Boolean(state.activeThreadId);
  if (!hasChat) state.wxTarget = "new";
  const targetField = $("wxTargetField");
  if (targetField) targetField.hidden = !hasChat;
  $("wxTargetSeg")?.querySelectorAll("[data-wx-target]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.wxTarget === state.wxTarget);
  });
  const fmtChip = $("wxFormatChip");
  if (fmtChip) {
    fmtChip.classList.toggle("is-active", state.wxAutoFormat);
    fmtChip.setAttribute("aria-pressed", state.wxAutoFormat ? "true" : "false");
  }
  const fillBtn = $("wxFillDraftBtn");
  const submitBtn = $("wxSubmitBtn");
  if (state.wxTarget === "chat" && hasChat) {
    if (fillBtn) fillBtn.hidden = false;
    if (submitBtn) {
      submitBtn.className = "secondary-full-btn";
      submitBtn.textContent = "立即发送";
    }
  } else {
    if (fillBtn) fillBtn.hidden = true;
    if (submitBtn) {
      submitBtn.className = "primary-full-btn";
      submitBtn.textContent = "导入到新建任务";
    }
  }
  renderWxConfigUi();
  renderWxInboxList();
  renderAttachStrip("wx");
  renderWxCapturedFiles();
  renderWxParseMeta();
}

function openWechatImportSheet({ preferredTarget = "" } = {}) {
  if (preferredTarget === "new" || (preferredTarget === "chat" && state.activeThreadId)) {
    state.wxTarget = preferredTarget;
  } else {
    state.wxTarget = state.activeThreadId ? "chat" : "new";
  }
  state.wxTargetThread = state.wxTarget === "chat" ? state.activeThreadId : "";
  if (!wxCaptureRequestId) {
    state.wxSelection = "latest";
    $("wxTargetKeyword").value = "";
    $("wxOptions").open = false;
    $("wxInboxSection").open = false;
  }
  renderCaptureOptions();
  renderWxImportControls();
  $("wechatImportBackdrop").hidden = false;
  $("wechatImportBackdrop").querySelector(".sheet-panel").scrollTop = 0;
  void syncWeChatInboxFromServer();
}

function closeWechatImportSheet() {
  ++wxHistoryLoad;
  closeWxReview();
  $("wechatImportBackdrop").hidden = true;
}

function buildWeChatComposedPrompt() {
  const raw = String($("wxRawTextInput")?.value || "").trim();
  const parsed = parseWeChatTextClient(raw);
  const body = state.wxAutoFormat ? parsed.formatted : raw;
  const header = WX_DEFAULT_PROMPT;
  const sections = [];
  if (body || state.wxAttachments.length || state.wxCapturedFiles.length) {
    sections.push(header);
  }
  if (body) {
    sections.push(body);
  }
  if (state.wxCapturedFiles.length) {
    const lines = state.wxCapturedFiles.map((f) => {
      const nm = f.name || "";
      const tag = (f.kind === "screenshot" || f.isImage)
        ? "电脑微信采集图片"
        : (/\.(?:mp4|mov|mkv|avi|webm|m4v)$/i.test(nm)
          ? "电脑微信采集视频"
          : (/\.(?:mp3|m4a|wav|aac|flac|ogg)$/i.test(nm) ? "电脑微信采集音频" : "电脑微信采集文件"));
      return `[${tag}] ${nm} (${f.sizeLabel || formatAttachBytes(f.size || 0)}) -> ${f.path}`;
    });
    sections.push(lines.join("\n"));
  }
  return sections.join("\n\n").trim();
}

async function handleWxAddLocalFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  await addAttachments("wx", files);
  const textarea = $("wxRawTextInput");
  if (textarea && !textarea.value.trim()) {
    const textDoc = files.find((f) => f.size > 0 && f.size <= 262_144 && /\.(?:txt|md|markdown|html?|eml|csv|log)$/i.test(f.name || ""));
    if (textDoc) {
      try {
        let content = await textDoc.text();
        if (/\.html?$/i.test(textDoc.name || "")) {
          content = content
            .replace(/<script[\s\S]*?<\/script>/gi, "")
            .replace(/<style[\s\S]*?<\/style>/gi, "")
            .replace(/<br\s*\/?>/gi, "\n")
            .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, "\n")
            .replace(/<[^>]+>/g, "")
            .replace(/\n{3,}/g, "\n\n")
            .trim();
        }
        if (content.trim() && !textarea.value.trim() && state.wxAttachments.some(item => item.file === textDoc)) {
          textarea.value = content.trim().slice(0, 24_000);
          renderWxParseMeta();
          showToast(`已自动提取 ${textDoc.name} 文本`);
        }
      } catch {}
    }
  }
}

let wxProgressLabelBase = "";
let wxProgressHideTimer = null;
let wxCurrentProgressPct = 0;
let wxPhaseAt = 0;
let wxProgressTick = null;

function stopWxProgressTimers() {
  clearInterval(wxProgressTick);
  clearTimeout(wxProgressHideTimer);
  wxProgressTick = null;
  wxProgressHideTimer = null;
}

function renderWxProgressBar(pct, label = "", { error = false, monotonic = false } = {}) {
  const wrap = $("wxProgressWrap");
  const fill = $("wxProgressFill");
  const pctEl = $("wxProgressPct");
  const lblEl = $("wxProgressLabel");
  if (!wrap || !fill || !pctEl || !lblEl) return;
  const clamped = Math.max(0, Math.min(100, Math.round(Number(pct || 0))));
  const nextPct = monotonic ? Math.max(wxCurrentProgressPct, clamped) : clamped;
  if (nextPct !== wxCurrentProgressPct || !wxPhaseAt) wxPhaseAt = Date.now();
  wxCurrentProgressPct = nextPct;
  wrap.hidden = false;
  wrap.classList.toggle("is-error", Boolean(error));
  wrap.setAttribute("aria-valuenow", String(nextPct));
  fill.style.width = `${nextPct}%`;
  pctEl.textContent = nextPct ? `${nextPct}%` : "";
  if (label) {
    wxProgressLabelBase = label;
    lblEl.textContent = wxProgressText();
  }
}

function wxProgressText() {
  const seconds = Math.floor((Date.now() - wxPhaseAt) / 1000);
  if (seconds < 5 || !wxProgressTick) return wxProgressLabelBase;
  return wxProgressLabelBase.replace(/[…。.]+$/, "") + " · 已等 " + seconds + " 秒";
}

function applyServerWxProgress(prog) {
  if (!prog || !prog.active) return;
  if (wxCaptureRequestId && prog.captureRequestId !== wxCaptureRequestId) return;
  // Older hosts sent this staging event even when the worker had failed.
  if (prog.pct === 96 && !prog.stage && prog.label === "正在整理聊天文本与附件…") return;
  const allowDown = prog.stage === "downloading";
  renderWxProgressBar(prog.pct, prog.label || "正在抓取…", { error: false, monotonic: !allowDown });
  const btn = $("wxCaptureTransferBtn");
  if (btn && wxCaptureRequestId) {
    if (prog.stage === "downloading" && Number.isFinite(Number(prog.filePct))) {
      btn.textContent = `正在下载附件 ${Math.round(Number(prog.filePct))}%…`;
    } else if (prog.pct >= 40) {
      btn.textContent = `正在抓取 ${Math.round(Number(prog.pct))}%…`;
    }
  }
}

function startWxProgressBar(initialLabel = "正在启动「文件传输助手」采集…") {
  stopWxProgressTimers();
  wxCurrentProgressPct = 0;
  wxProgressLabelBase = "";
  wxPhaseAt = Date.now();
  renderWxProgressBar(0, initialLabel);
  // Count waiting time honestly. Only the host may advance a percentage.
  wxProgressTick = setInterval(() => {
    const label = $("wxProgressLabel");
    const text = wxProgressText();
    if (label) setPhase(label,text);
  }, 1000);
}

function finishWxProgressBar({ ok = true, label = "" } = {}) {
  stopWxProgressTimers();
  if (!ok) {
    wxCurrentProgressPct = 0;
    const wrap = $("wxProgressWrap");
    if (wrap) {
      wrap.hidden = true;
      wrap.removeAttribute("aria-valuenow");
    }
    if ($("wxProgressPct")) $("wxProgressPct").textContent = "";
    if ($("wxProgressFill")) $("wxProgressFill").style.width = "0%";
    return;
  }
  renderWxProgressBar(100, label || "抓取完成");
  wxProgressHideTimer = setTimeout(() => {
    const wrap = $("wxProgressWrap");
    if (wrap) wrap.hidden = true;
    wxCurrentProgressPct = 0;
  }, ok ? 1400 : 2800);
}

let wxCaptureRequestId = "";
let wxDraftVersion = 0;

function renderCaptureOptions() {
  const busy = Boolean(wxCaptureRequestId);
  const choice = state.wxSelection;
  $("wxSelection")?.querySelectorAll("[data-wx-selection]").forEach(btn => {
    const active = btn.dataset.wxSelection === choice;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
    btn.disabled = busy;
  });
  const input = $("wxTargetKeyword");
  if (input) {
    input.disabled = busy;
    input.placeholder = choice === "record" ? "可选，输入卡片标题或摘要关键词" : "可选，按可见消息关键词查找";
  }
  const keyword = Boolean(input?.value.trim());
  const label = choice === "record" ? (keyword ? "抓取匹配的合并记录" : "一键抓取最新合并记录")
    : keyword ? "抓取最近匹配的一条" : choice === "latest" ? "抓取最新一条" : "抓取最近一组消息";
  const button = $("wxCaptureTransferBtn");
  if (button) button.textContent = busy ? "正在抓取…" : label;
  for (const id of ["wxCaptureTransferBtn", "wxShotToggleChip", "wxSubmitBtn", "wxFillDraftBtn", "wxReviewBtn", "wxReviewConfirm", "wxClearInboxBtn"]) {
    if ($(id)) $(id).disabled = busy;
  }
}

function applyWeChatCaptureResult(res, { recovered = false, initialDraft } = {}) {
  ++wxInboxVersion;
  if (res?.config) state.wxConfig = { ...state.wxConfig, ...res.config };
  if (Array.isArray(res?.items)) state.wxInboxItems = res.items;
  renderWxConfigUi();
  renderWxInboxList();

  const incomingText = String(res?.text || "").trim();
  const textarea = $("wxRawTextInput");
  const incomingFiles = Array.isArray(res?.files) ? res.files : [];
  const merged = initialDraft?.selection === "record";
  if (!res || res.captureRequestId !== wxCaptureRequestId || res.selection !== initialDraft?.selection) {
    throw new Error("返回的抓取目标不匹配，已保留原内容");
  }
  if (res.ok !== true || res.incomplete || (merged && (!res.isMergedRecord || !incomingText)) ||
      (!incomingText && !incomingFiles.length)) {
    throw new Error(res.warning || (merged ? "未读取到完整的合并记录，已保留原内容" : "未读到目标消息，已保留原内容"));
  }
  if (incomingText || incomingFiles.length) {
    if (initialDraft && (initialDraft.version !== wxDraftVersion ||
        initialDraft.attachments.length !== state.wxAttachments.length ||
        initialDraft.attachments.some((file, i) => file !== state.wxAttachments[i]) ||
        initialDraft.text !== textarea?.value ||
        initialDraft.files.length !== state.wxCapturedFiles.length ||
        initialDraft.files.some((file, index) => file !== state.wxCapturedFiles[index]))) {
      finishWxProgressBar({ ok: true, label: "已保存在抓取记录中" });
      setWxCaptureStatus("已保留你刚编辑的内容。点下方记录可载入新批次。", "ok");
      return;
    }
    if (textarea) textarea.value = incomingText;
    state.wxPendingAckId = "";
    $("wxOptions").open = false;
    state.wxCapturedFiles = incomingFiles.slice();
  }
  renderWxCapturedFiles();
  renderWxParseMeta();
  const parts = [];
  if (recovered) parts.push("已核对本次抓取记录");
  if (res.recordTitle) parts.push(res.recordTitle);
  else if (res.sourceWindow) parts.push(res.sourceWindow);
  if (!incomingFiles.length && !parts.length && incomingText) parts.push("已抓取文字");
  const hasData = Boolean(incomingText || incomingFiles.length);
  finishWxProgressBar({
    ok: hasData,
    label: hasData ? (recovered ? "已自动回查并载入结果" : "抓取完成") : "未获取到新内容",
  });
  if (incomingFiles.length) {
    $("wxProgressWrap").hidden = true;
    revealWxFiles();
  }
  if (res?.warning) {
    setWxCaptureStatus(parts.length ? `${parts.join(" · ")}。${res.warning}` : res.warning, "warn");
  } else if (hasData) {
    setWxCaptureStatus(parts.join(" · ") || "抓取完成", "ok");
  } else {
    setWxCaptureStatus("未获取到新内容，请先在手机微信转发到「文件传输助手」后再试。", "warn");
  }
}

async function triggerPcWeChatCapture() {
  if (wxCaptureRequestId) return;
  ++wxHistoryLoad;
  wxCaptureRequestId = createId();
  $("wxInboxSection").open = false;
  const initialDraft = { text: $("wxRawTextInput")?.value, files: [...state.wxCapturedFiles],
    attachments: [...state.wxAttachments], version: wxDraftVersion, selection: state.wxSelection };
  renderCaptureOptions();
  startWxProgressBar("正在连接电脑并唤起微信…");
  setWxCaptureStatus("");
  const payload = {
    captureRequestId: wxCaptureRequestId,
    mode: "transfer",
    selection: initialDraft.selection,
    targetKeyword: $("wxTargetKeyword")?.value.trim() || "",
    recentCount: initialDraft.selection === "record" ? 20 : state.wxConfig.recentCount,
    captureScreenshots: state.wxConfig?.captureScreenshots !== false,
  };
  try {
    if (!state.wxTargetSelection) {
      const check = await readCurrentWechatInbox();
      if (!check?.capabilities?.targetSelection) throw new Error("电脑端尚未启用精准抓取，请先更新电脑服务");
      state.wxTargetSelection = true;
    }
    const { res, recovered } = await watchWeChatCapture({
      captureRequestId: payload.captureRequestId,
      send: () => apiPost("/api/wechat/capture", payload),
      fetchInbox: () => apiGet("/api/wechat/inbox?captureRequestId=" + encodeURIComponent(payload.captureRequestId)),
      onProgress: applyServerWxProgress,
      currentPercent: () => wxCurrentProgressPct,
      onWaiting: ({ live, pending, launched }) => {
        const label = live ? "电脑正在初始化采集程序" : pending
          ? "电脑已接收，正在核对这批记录"
          : launched ? "正在核对电脑端进度" : "等待电脑确认请求";
        renderWxProgressBar(wxCurrentProgressPct, label);
      },
    });
    if (res?.captureRequestId && res.captureRequestId !== payload.captureRequestId) {
      throw new Error("批次不匹配，已保留原内容，请核对抓取记录");
    }
    applyWeChatCaptureResult(await expandWxArchive(res), { recovered, initialDraft });
  } catch (err) {
    finishWxProgressBar({ ok: false, label: err?.isRecoveredTimeout ? "已停止等待" : "抓取失败" });
    if (Number(err?.status) === 404) {
      setWxCaptureStatus("电脑端暂未提供微信采集接口，请检查电脑端版本。", "warn");
    } else if (err?.isRecoveredTimeout) {
      setWxCaptureStatus(err.message, "warn");
    } else {
      setWxCaptureStatus(`采集失败：${err.message}`, "warn");
    }
  } finally {
    wxCaptureRequestId = "";
    renderCaptureOptions();
  }
}

function transferWxAttachmentsTo(target) {
  const dest = getAttachList(target);
  const MAX_FILES = 10;
  let moved = 0;
  while (state.wxAttachments.length && dest.length < MAX_FILES) {
    const file = state.wxAttachments.shift();
    if (file.isImage && file.size + dest.reduce((n, a) => n + (a.isImage ? a.size : 0), 0) > inlineImageBudget) {
      file.isImage = false;
    }
    dest.push(file);
    moved += 1;
  }
  if (state.wxAttachments.length) {
    showToast(`目标附件已满 ${MAX_FILES} 个，剩余保留在导入面板中`, 2800);
  }
  renderAttachStrip("wx");
  renderAttachStrip(target);
  return moved;
}

async function applyWeChatImport({ autoSend = true } = {}) {
  if (wxCaptureRequestId) return;
  const composed = buildWeChatComposedPrompt();
  if (!composed && !state.wxAttachments.length) {
    showToast("请先点上方抓取「文件传输助手」或输入内容");
    return;
  }
  const target = (state.wxTarget === "chat" && state.activeThreadId) ? "chat" : "new";
  if (state.wxTarget === "chat" && (!state.activeThreadId || state.wxTargetThread !== state.activeThreadId)) {
    showToast("会话已变化，请重新选择导入目标");
    return;
  }
  if (!fitsShare(getAttachList(target), state.wxAttachments)) {
    showToast("合并后超过 10 个附件或文件大小无效，已保留全部草稿", 3200);
    return;
  }
  const ackId = String(state.wxPendingAckId || "").trim();
  if (ackId) {
    state.wxPendingAckId = "";
    const ackItem = state.wxInboxItems.find((x) => x.id === ackId);
    if (ackItem && !ackItem.imported) {
      ackItem.imported = true;
      renderWxInboxList();
      renderWxBadge();
    }
    void apiPost("/api/wechat/inbox/ack", { action: "imported", id: ackId }).catch(() => {});
  }
  transferWxAttachmentsTo(target);
  state.wxCapturedFiles = [];
  if ($("wxRawTextInput")) $("wxRawTextInput").value = "";
  setWxCaptureStatus("");
  renderWxCapturedFiles();
  renderWxParseMeta();
  closeWechatImportSheet();

  if (target === "chat") {
    const input = $("promptInput");
    if (input) {
      const prev = input.value.trim();
      input.value = prev ? `${prev}\n\n${composed}` : composed;
      resizeTextarea(input);
      updateComposerButtons();
    }
    if (autoSend) {
      await handleSendPrompt();
    } else {
      input?.focus();
      showToast("已填入输入框，检查后点击发送");
    }
  } else {
    openNewSheet();
    const newInput = $("newPromptInput");
    if (newInput) {
      const prev = newInput.value.trim();
      newInput.value = prev ? `${prev}\n\n${composed}` : composed;
      resizeTextarea(newInput);
      syncNewSend();
      newInput.focus();
    }
    showToast("已导入到新建任务，确认工作区与模型后启动", 2600);
  }
}

// A native line switch replaces this page. Expose only a synchronous yes/no,
// including drafts on other threads and detached answer cards retained by the UI.
window.LoomaCanSwitchLine = (manual = false) => {
  if (dotPage?.protected()) return false;
  if (focusDesk?.protected()) return false;
  if (manual !== true && state.sseConnected) return false;
  if (mobileApi.hasOutstanding?.() !== false || draftOperations || wxCaptureRequestId ||
      chatSends.size || approvalsInFlight.size || queueActions.size || preferenceSaves.size ||
      $("submitNewTaskBtn")?.disabled) return false;
  if ($("openingNote").value || chatDrafts.size || heldDrafts.size || state.lockConflict || wxReviewSnapshot ||
      state.chatAttachments.length || state.newAttachments.length ||
      state.wxAttachments.length || state.wxCapturedFiles.length) return false;
  if ($("promptInput")?.value !== "" || $("newPromptInput")?.value !== "" || $("wxRawTextInput")?.value !== "" ||
      $("newWsNameInput")?.value || $("notifyWebhookSecretInput")?.value ||
      $("notifyWebhookUrlInput")?.dataset?.editing ||
      ($("threadDialog")?.open && !$("renameForm")?.hidden) ||
      (!$("wechatImportBackdrop")?.hidden && $("wxTargetKeyword")?.value) ||
      (!$("newSheetBackdrop")?.hidden && $("newCwdInput")?.value)) return false;
  for (const card of approvalCards.values()) {
    if (card.querySelector("input:checked")) return false;
    for (const field of card.querySelectorAll("[data-q-free]")) {
      if (field.value) return false;
    }
  }
  return true;
};

let shareImports = Promise.resolve();
function consumeNativeSharedPayload() {
  const view = viewVersion;
  shareImports = holdLineFor(shareImports.then(() => importShare(view))).catch(() => {
    showToast("读取系统分享失败，请重试");
  });
  return shareImports;
}

async function importShare(view) {
  const bridge = window.HarmonyBridge;
  if (!bridge || typeof bridge.consumePendingShare !== "function") return;
  const rawJson = String(bridge.consumePendingShare() || "").trim();
  if (!rawJson) return;
  const { text, files, skipped } = await unpackShare(bridge, JSON.parse(rawJson), state.wxAttachments);
  if (!text && !files.length) {
    if (skipped) showToast(`${skipped} 个文件未能读取或超出限制，请重新分享`, 3200);
    return;
  }
  const textarea = $("wxRawTextInput");
  if (text && textarea) textarea.value = [textarea.value.trim(), text].filter(Boolean).join("\n\n");
  if (files.length) {
    await handleWxAddLocalFiles(files);
    syncWxMediaFieldVisibility();
  }
  const accepted = files.filter(file => state.wxAttachments.some(item => item.file === file)).length;
  const lost = skipped + files.length - accepted;
  openWechatImportSheet({ preferredTarget: view === viewVersion ? "" : "new" });
  const summary = [accepted ? `${accepted} 个文件` : "", text ? "文本内容" : ""].filter(Boolean);
  const ok = summary.length ? `已接收${summary.join("与")}` : "";
  const failed = lost ? `${lost} 个文件未接收，请重新分享` : "";
  showToast([ok, failed].filter(Boolean).join("，"), 3200);
}

let activityPollTimer = null;
let activityPollInFlight = false;
let activityPollTick = 0;

/* 超轻量实时同步心跳：兜底 SSE 丢包/代理缓冲与电脑端直接执行时的进度同步 */
function startLiveActivityPolling() {
  if (activityPollTimer) return;
  void desktopSessions.poll();
  activityPollTimer = setInterval(async () => {
    if (document.visibilityState === "hidden") return;
    void desktopSessions.poll();
    if (!$("homeView").hidden) {
      $("threadListRoot").querySelectorAll(".thread-time[data-start]").forEach(node => {
        node.textContent = formatElapsedCompact(Date.now() - Number(node.dataset.start));
      });
    }
    // Keep the timer moving even when an activity read is still in flight.
    if (state.receipt?.threadId === state.activeThreadId) updateWorkingElapsedDom();
    if (activityPollInFlight) return;
    activityPollInFlight = true;
    activityPollTick += 1;
    try {
      const targetId = state.activeThreadId;
      if (targetId && !state.loadingThreadId) {
        const wasRunning = isThreadRunning(state.activeThread);
        const hasPending = Boolean(state.pendingUserMessages.get(targetId)?.length);
        const hasQueued = (state.queuedTurns || []).length > 0;
        const shouldPoll = wasRunning || hasPending || hasQueued || !state.sseConnected || (activityPollTick % 4 === 0);
        if (shouldPoll) {
          const version = snapshotVersion;
          const cursorQs = state.activityCursor ? `&cursor=${encodeURIComponent(state.activityCursor)}` : "";
          const raw = await apiGet(`/api/thread/activity?id=${encodeURIComponent(targetId)}${cursorQs}`).catch(() => null);
          const act = desktopSessions.activity(targetId, raw, state.activityCursor);
          if (act && version === snapshotVersion && state.activeThreadId === targetId) {
            if (previousCodexTurn(targetId, act.activity?.turnId || act.streaming?.turnId)) return;
            if (previousCodexTurn(targetId, act.streaming?.turnId)) act.streaming = null;
            const prevLive = Boolean(state.activeThread?.live);
            if (act.cursor) state.activityCursor = act.cursor;
            if (Array.isArray(act.queuedTurns)) {
              applyQueueSnapshot(act.queuedTurns);
              renderQueuedStrip();
            }

            const pName = providerName(state.activeThread?.provider);
            const sendProtected = isThreadSendProtected(targetId, { windowMs: 45_000 });

            if (act.live) {
              state.liveFalseStreakByThread.delete(targetId);
              if (state.activeThread) {
                state.activeThread.live = true;
                state.activeThread.desktopLive = Boolean(act.desktopLive);
              }
              ensureLiveStartedAt(targetId, act.activity?.startedAt);
              trackRunningThread(targetId, {
                provider: state.activeThread?.provider,
                title: state.activeThread?.name,
              });
              if (raw) noteReceipt(targetId, act.activity);
              const rawPhaseText = String(act.activity?.phase || "").trim();
              const phaseText = rawPhaseText ? formatLivePhaseLabel(rawPhaseText, state.activeThread?.provider) : "";
              const prevPhase = state.livePhaseByThread.get(targetId) || "";
              if (phaseText) {
                state.livePhaseByThread.set(targetId, phaseText);
              } else if (!state.livePhaseByThread.has(targetId)) {
                state.livePhaseByThread.set(targetId, `${pName} 正在处理…`);
              }
              const phaseChanged = Boolean(phaseText && phaseText !== prevPhase);

              // 兜底流式文本/思考：即使 SSE 丢包或由电脑端直接发起，也能实时看到输出
              const srvText = typeof act.streaming?.text === "string" ? act.streaming.text : "";
              const srvThought = typeof act.streaming?.thought === "string" ? act.streaming.thought : "";
              let streamUpdated = false;
              const effectiveTurns = dedupeSyntheticTrailingTurns(state.activeThread?.turns || [], targetId);
              if (srvText && !isSteerReplay(targetId, "text", srvText, act.streaming?.itemId) &&
                  !isTextAlreadyPersistedInTurns(effectiveTurns, srvText)) {
                if (state.retiringLiveText) {
                  if (!isTextAlreadyPersistedInTurns(effectiveTurns, srvText) && srvText !== state.streamingText) {
                    state.streamingText = srvText;
                    state.retiringLiveText = false;
                    streamUpdated = true;
                  }
                } else if (srvText !== state.streamingText && (srvText.length > state.streamingText.length || !state.streamingText.startsWith(srvText))) {
                  state.streamingText = srvText;
                  streamUpdated = true;
                }
              } else if (state.streamingText && act.streaming && isTextAlreadyPersistedInTurns(effectiveTurns, state.streamingText)) {
                state.streamingText = "";
                state.retiringLiveText = false;
                streamUpdated = true;
              }
              if (srvThought && !isSteerReplay(targetId, "thought", srvThought, act.streaming?.thoughtId) &&
                  !isThoughtAlreadyPersistedInTurns(effectiveTurns, srvThought)) {
                if (state.retiringLiveThought) {
                  if (!isThoughtAlreadyPersistedInTurns(effectiveTurns, srvThought) && srvThought !== state.streamingThought) {
                    state.streamingThought = srvThought;
                    state.retiringLiveThought = false;
                    streamUpdated = true;
                  }
                } else if (srvThought !== state.streamingThought && (srvThought.length > state.streamingThought.length || !state.streamingThought.startsWith(srvThought))) {
                  state.streamingThought = srvThought;
                  streamUpdated = true;
                }
              } else if (state.streamingThought && act.streaming && isThoughtAlreadyPersistedInTurns(effectiveTurns, state.streamingThought)) {
                state.streamingThought = "";
                state.retiringLiveThought = false;
                streamUpdated = true;
              }
              const previousTurnId = state.streamingTurnId;
              const activeId = act.activity?.turnId || act.streaming?.turnId;
              if (activeId && activeId !== state.streamingTurnId) {
                if (state.activeThread?.provider === "codex") rememberCodexTurn(targetId, activeId);
                state.streamingTurnId = activeId;
                state.streamingText = isSteerReplay(targetId, "text", srvText, act.streaming?.itemId) ? "" : srvText;
                state.streamingThought = isSteerReplay(targetId, "thought", srvThought, act.streaming?.thoughtId) ? "" : srvThought;
                state.streamingItemId = act.streaming?.itemId || "";
                state.streamingThoughtId = act.streaming?.thoughtId || "";
                state.retiringLiveText = false;
                state.retiringLiveThought = false;
                streamUpdated = true;
              }
              if (readSnapshotPlan(targetId, act) || activeId && activeId !== previousTurnId) renderTaskPlanDock();
              if (streamUpdated || phaseChanged || !prevLive || !wasRunning) {
                renderChatHeader();
                renderLiveTurn();
              } else {
                updateWorkingElapsedDom();
              }
              const periodicSyncDue = (Date.now() - state.lastThreadReloadAt) >= 12_000;
              if (act.changed || !prevLive || periodicSyncDue) {
                scheduleActiveThreadReload(120, { force: false });
              }
            } else if (sendProtected) {
              // 仍在发送或会话加载保护期内：维持运行指示与实时计时，绝不误清或误报结束
              updateWorkingElapsedDom();
            } else {
              // 对单次瞬态 live=false 做 2 拍防抖（约 2.4s），避免引擎换步/写盘瞬间导致“正在处理”闪消失
              if (wasRunning || prevLive || state.livePhaseByThread.has(targetId)) {
                const nextStreak = Number(state.liveFalseStreakByThread.get(targetId) || 0) + 1;
                state.liveFalseStreakByThread.set(targetId, nextStreak);
                if (nextStreak < 2) {
                  updateWorkingElapsedDom();
                  if (act.changed) scheduleActiveThreadReload(120, { force: false });
                } else {
                  const trackedRunning = state.runningThreadsSnapshot.get(targetId);
                  clearLiveTrackingForThread(targetId);
                  state.liveFalseStreakByThread.set(targetId, 99);
                  state.retiringLiveText = true;
                  state.retiringLiveThought = true;
                  if (state.activeThread) state.activeThread.live = false;
                  renderChatHeader();
                  renderLiveTurn();
                  if (trackedRunning) {
                    triggerPollingTurnCompleted(targetId, {
                      provider: state.activeThread?.provider || trackedRunning.provider,
                      title: state.activeThread?.name || trackedRunning.title,
                    });
                  }
                  scheduleActiveThreadReload(80, { force: true });
                  scheduleRefreshThreads(300);
                }
              } else if (act.changed) {
                scheduleActiveThreadReload(120, { force: false });
              }
            }
          }
        }
      } else if (!targetId && activityPollTick % 5 === 0) {
        // 首页任务清单：静默保持列表最新状态
        void refreshThreads({ silent: true });
      }
    } catch {
      // 忽略单次心跳网络抖动
    } finally {
      activityPollInFlight = false;
    }
  }, 1200);
}

function refreshAfterServerRestart() {
  // Discard in-flight snapshots and the old activity cursor, without opening
  // a new view or clearing the composer's draft.
  listRevision++;
  invalidateSnapshot(state.activeThreadId);
  state.activityCursor = "";
  // The new host may now publish speed tiers. Invalidate the old catalog
  // before the next tap, even when ready arrived on a new EventSource.
  if (state.pickerMode) closePickerSheet();
  profileReads.clear({ keepForced: "quota" });
  state.modelsByProvider.clear();
  state.modelsFetchedAt.clear();
  const ctx = controlContext($("newSheetBackdrop").hidden ? "chat" : "new");
  if (ctx) void ensureModelsLoaded(ctx.provider, { profileId: ctx.profileId }).then(() => {
    if (contextStillOpen(ctx)) paintChips(controlContext(ctx.scope));
  });
}

/* SSE 实时流监听 */
function bindSseEvents(listen, pollAttention) {
  listen("focus_review", () => focusDesk?.reviewChanged());
  listen("ready", (ev) => {
    recoverPendingCommands();
    try {
      const data = JSON.parse(ev.data || "{}");
      if (data.instanceId) focusInstance = data.instanceId;
      focusDesk?.ready();
      if (pollAttention) traceNotice(data.mobileNoticeVersion === 2 ? "ready2" :
        data.attentionStream ? "ready1" : "ready0");
      if (Array.isArray(data.pendingRequests)) {
        if (!state.loadingThreadId) invalidateSnapshot(state.activeThreadId);
        state.pendingRequests = data.pendingRequests;
        // 首次连接或重连快照里已存在的待审批项仅记录去重键，避免刚打开 App 重复弹窗
        for (const r of data.pendingRequests) {
          if (r?.id) rememberClientDedupeKey(`approval:${r.id}`);
        }
        renderThreadList();
        renderApprovalDock();
        renderChatHeader();
      }
      if (data.notifications && typeof data.notifications === "object") {
        state.notifyServerSupported = true;
        if (!state.notifyPrefs.enabled || data.notifications.enabled) {
          state.notifyPrefs = mergeNotifyPrefs(data.notifications, state.notifyPrefs);
          saveNotifyPrefsLocal();
          renderNotifyTrigger();
        }
        state.notifyLastWebhookStatus = data.notifications.lastWebhookStatus || null;
      }
    } catch {}
    // Recover anything missed while disconnected, even on a silent SSE reconnect.
    if (pollAttention) void pollAttention();
    if (state.activeThreadId && !state.loadingThreadId) {
      scheduleActiveThreadReload(150, { force: true });
    }
  });

  bindNoticeEvents(listen, (notice, via) => {
    traceNotice(notice.kind === "attention" ? (via === "legacy" ? "rxLegacy" : "rxDot") :
      notice.kind === "test" ? "rxTest" : notice.kind === "approval_required" ? "rxApproval" : "rxOther");
    if (notice.kind === "attention") return pollAttention?.receive(notice, via);
    return deliverMobileNotice(notice, { force: notice.kind === "test", via });
  }, Boolean(pollAttention));

  listen("notification_config_updated", (ev) => {
    try {
      const { config } = JSON.parse(ev.data || "{}");
      if (config) {
        state.notifyPrefs = mergeNotifyPrefs(config, state.notifyPrefs);
        state.notifyLastWebhookStatus = config.lastWebhookStatus || null;
        saveNotifyPrefsLocal();
        renderNotifyTrigger();
        if (!$("notifySheetBackdrop")?.hidden) renderNotifySheet();
      }
    } catch {}
  });

  listen("wechat_inbox_item", (ev) => {
    try {
      const data = JSON.parse(ev.data || "{}");
      if (data.config) state.wxConfig = { ...state.wxConfig, ...data.config };
      if (data.item?.id) {
        state.wxInboxItems = [data.item, ...state.wxInboxItems.filter((x) => x.id !== data.item.id && x.signature !== data.item.signature)].slice(0, 20);
        renderWxConfigUi();
        renderWxInboxList();
        showToast(`已自动抓回微信需求：${data.item.recordTitle || "文件传输助手"}`, 3200);
      }
    } catch {}
  });

  listen("wechat_inbox_config", (ev) => {
    try {
      const { config } = JSON.parse(ev.data || "{}");
      if (config) {
        state.wxConfig = { ...state.wxConfig, ...config };
        renderWxConfigUi();
      }
    } catch {}
  });

  listen("wechat_capture_progress", (ev) => {
    try {
      const prog = JSON.parse(ev.data || "{}");
      if (prog.active && (!wxCaptureRequestId || prog.captureRequestId === wxCaptureRequestId)) {
        applyServerWxProgress(prog);
      } else if (prog.active === false && !wxCaptureRequestId && wxCurrentProgressPct > 0) {
        finishWxProgressBar({ ok: !prog.error, label: prog.label || "" });
        if (prog.error && prog.label) setWxCaptureStatus(prog.label, "warn");
      }
    } catch {}
  });

  listen("human_verify_created", (ev) => {
    try {
      const data = JSON.parse(ev.data || "{}");
      deliverMobileNotice({
        kind: "approval_required",
        severity: "urgent",
        title: "需要人工验证 · Cantor",
        body: String(data.title || data.prompt || "当前任务需要输入验证码或确认信息").slice(0, 96),
        threadId: String(data.threadId || ""),
        provider: String(data.provider || ""),
        requestId: String(data.id || ""),
        dedupeKey: `human_verify:${data.id || Date.now()}`,
        createdAtMs: Date.now(),
      });
    } catch {}
  });

  listen("profile_auth_updated", (ev) => {
    try {
      const data = JSON.parse(ev.data || "{}");
      if (data.success === false) {
        const pName = providerName(data.provider);
        deliverMobileNotice({
          kind: "model_issue",
          severity: "urgent",
          title: `模型鉴权失效 · ${pName}`,
          body: extractClientErrText(data.error) || "登录状态已失效，请重新登录或切换账号",
          provider: String(data.provider || ""),
          dedupeKey: `auth_fail:${data.provider || ""}:${data.profileId || ""}:${Math.floor(Date.now() / 300_000)}`,
          createdAtMs: Date.now(),
        });
      }
    } catch {}
  });

  listen("profiles_updated", ev => {
    // The server broadcasts profiles_updated before the refresh POST returns.
    // Its own event must not discard the active balance request or its result.
    profileReads.clear({ keepForced: "quota" });
    let nextProfiles;
    try { nextProfiles = JSON.parse(ev.data).profiles; } catch {}
    retainModelCatalogs(state.modelsByProvider, state.modelsFetchedAt, state.profiles, nextProfiles);
    const received = Array.isArray(nextProfiles) && nextProfiles.every(p => p && p.provider && p.id);
    if (received) state.profiles = nextProfiles.filter(p => ALLOWED_PROVIDERS.has(p.provider));
    void (received ? Promise.resolve() : refreshProfiles()).then(() => {
      void refreshQuotas();
      if (state.activeThreadId) scheduleActiveThreadReload(120, { force: true });
    });
  });

  listen("thread_prefs_updated", (ev) => {
    try {
      const { threadId, prefs, choiceStamp } = JSON.parse(ev.data || "{}");
      if (modelSync.observe(threadId, prefs, choiceStamp)) return;
      applyThreadFlags(threadId, prefs);
      invalidateSnapshot(threadId);
      if (state.activeThread?.id === threadId && prefs) {
        if (prefs.model && prefs.model !== state.activeThread.model) state.activeThread.serviceTier = "";
        if (prefs.serviceTier !== undefined) state.activeThread.serviceTier = prefs.serviceTier;
        if (prefs.model !== undefined) state.activeThread.model = prefs.model;
        if (prefs.reasoningEffort !== undefined) state.activeThread.reasoningEffort = prefs.reasoningEffort;
        if (prefs.permissionMode) state.activeThread.permissionMode = prefs.permissionMode;
        renderChatControlChips();
      }
    } catch {}
  });

  listen("server_request", (ev) => {
    try {
      const { request } = JSON.parse(ev.data || "{}");
      if (!request?.id) return;
      invalidateSnapshot(request.threadId);
      state.pendingRequests = [...state.pendingRequests.filter((r) => r.id !== request.id), request];
      renderThreadList();
      if (request.threadId === state.activeThreadId) {
        renderApprovalDock();
        renderChatHeader();
        scrollChatToBottomIfAuto();
      }
      const notice = buildFallbackApprovalNotice(request);
      if (notice) deliverMobileNotice(notice);
    } catch {}
  });

  listen("server_request_resolved", (ev) => {
    try {
      const { requestId, requestVersion, threadId } = JSON.parse(ev.data || "{}");
      resolveMobileRequest(threadId, requestId, requestVersion);
      scheduleRefreshThreads(100);
    } catch {}
  });

  listen("queued_turn_event", (ev) => {
    try {
      const data = JSON.parse(ev.data || "{}");
      invalidateSnapshot(data.threadId);
      if (data.threadId === state.activeThreadId && Array.isArray(data.queuedTurns)) {
        const prevQueue = Array.isArray(state.queuedTurns) ? state.queuedTurns : [];
        const nextIds = new Set(data.queuedTurns.map((q) => q?.id).filter(Boolean));
        applyQueueSnapshot(data.queuedTurns);
        renderQueuedStrip();
        if (data.eventType === "started") {
          const promoted = prevQueue.find(q => (!data.entry?.id || q?.id === data.entry.id)
            && (q?.id ? !nextIds.has(q.id) : true) && String(q?.text || "").trim());
          if (promoted) {
            addPendingUserMessage(data.threadId, promoted.text, state.activeThread?.turns || [], { queueId: promoted.id });
            if (state.activeThread) state.activeThread.live = true;
            state.livePhaseByThread.set(data.threadId, `${providerName(state.activeThread?.provider)} 正在处理…`);
            renderChatStream({ forceDom: true });
          }
          state.streamingText = "";
          state.streamingThought = "";
          scheduleActiveThreadReload(450, { force: true });
        }
      }
    } catch {}
  });

  listen("thread_list_changed", () => scheduleRefreshThreads(120));
  listen("threads_archived", (ev) => {
    try {
      const { threadIds, archived } = JSON.parse(ev.data || "{}");
      if (!Array.isArray(threadIds) || typeof archived !== "boolean") return;
      for (const id of threadIds) {
        applyThreadFlags(id, { archived });
        invalidateSnapshot(id);
      }
      scheduleRefreshThreads(120);
      if (state.showArchived) void readArchivedThreads();
    } catch {}
  });

  listen("thread_renamed", (ev) => {
    try {
      const { threadId, name } = JSON.parse(ev.data || "{}");
      applyThreadTitle(threadId, name);
    } catch {}
  });

  listen("provider_event", (ev) => {
    let evt;
    try {
      evt = JSON.parse(ev.data || "{}");
    } catch {
      return;
    }
    const tid = evt?.threadId;
    if (!tid) return;

    const isActive = tid === state.activeThreadId;
    const pName = providerName(evt.provider);
    const started = evt.method === "turn/started" || evt.type === "turn_started";
    const completed = evt.method === "turn/completed" || evt.type === "turn_completed";
    if (evt.type === "codex_notification" || evt.provider === "codex") {
      const id = evt.params?.turn?.id || evt.params?.turnId || evt.turn?.id;
      if (previousCodexTurn(tid, id)) return;
      if (started) rememberCodexTurn(tid, id);
    }
    if (started || completed) {
      invalidateSnapshot(tid);
      const row = state.threads.find((thread) => thread.id === tid);
      if (row) {
        row.live = started;
        row.desktopLive = false;
        row.lastTurnStatus = started ? "" : (evt.params?.turn?.status || evt.status || evt.turn?.status || "completed");
      }
      if (!row && started) scheduleRefreshThreads(100);
    }

    if (evt.type === "codex_notification") {
      const { method, params } = evt;
      if (method === "thread/tokenUsage/updated") {
        const usage = params?.tokenUsage;
        const used = usage?.last?.totalTokens;
        const limit = usage?.modelContextWindow;
        if (Number.isFinite(used) && used >= 0 && Number.isFinite(limit) && limit > 0) {
          if (contextUse.size >= 100) contextUse.delete(contextUse.keys().next().value);
          contextUse.set(tid, Math.min(100, Math.round(100 * used / limit)));
        } else contextUse.delete(tid);
        if (isActive) paintContextRing(tid);
        return;
      }
      if (method === "turn/started") {
        const startedId = params?.turn?.id || params?.turnId || "";
        if (!startedId || state.livePlanByThread.get(tid)?.turnId !== startedId) state.livePlanByThread.delete(tid);
        state.livePhaseByThread.set(tid, "Codex 正在执行…");
        state.liveFalseStreakByThread.delete(tid);
        state.liveStartedAtByThread.set(tid, Date.now());
        trackRunningThread(tid, { provider: evt.provider || "codex", title: evt.title });
        if (isActive) {
          state.streamingText = "";
          state.streamingThought = "";
          state.streamingTurnId = startedId;
          state.planDockExpanded = null;
          state.streamingItemId = state.streamingThoughtId = "";
          state.streamingItemPhase = "";
          state.retiringLiveText = false;
          state.retiringLiveThought = false;
          if (state.activeThread) state.activeThread.live = true;
          renderChatHeader();
          renderTaskPlanDock();
          renderLiveTurn();
        }
        renderThreadList();
      } else if (method === "item/started") {
        const it = params?.item || {};
        // A user input is not a tool invocation, including a turn/steer echo.
        if (it.type === "userMessage") {
          if (isActive) scheduleActiveThreadReload(350);
          return;
        }
        if (isActive && it.type === "agentMessage") {
          if (!it.id || it.id !== state.streamingItemId) state.streamingText = "";
          state.streamingItemId = it.id || "";
          state.streamingItemPhase = it.phase || "";
          state.retiringLiveText = false;
        }
        if (it.type === "plan" || isPlanToolName(it.tool || it.name || it.toolName)) {
          if (updateLivePlanForThread(tid, it.arguments ?? it.steps ?? it.plan ?? it.entries ?? it.input, params.turnId || (isActive ? state.streamingTurnId : ""))) {
            if (isActive) renderTaskPlanDock();
          }
        }
        const desc = it.type === "commandExecution"
          ? `运行命令 · ${summarizeCommand(it.command)}`
          : it.type === "agentMessage" ? "Codex 回复中…"
          : (it.type === "reasoning" ? "Codex 思考中…" : "Codex 执行工具…");
        state.livePhaseByThread.set(tid, desc);
        if (isActive) {
          renderLiveTurn();
          if (it.type !== "agentMessage" && it.type !== "reasoning") {
            scheduleActiveThreadReload(350);
          }
        }
        renderThreadList();
      } else if (method === "turn/plan/updated") {
        if (updateLivePlanForThread(tid, params?.plan ?? params?.steps ?? params?.entries, params?.turnId || (isActive ? state.streamingTurnId : ""))) {
          if (isActive) renderTaskPlanDock();
        }
      } else if (method === "item/agentMessage/delta" || method === "codex/event/agent_message_content_delta") {
        state.livePhaseByThread.set(tid, "Codex 回复中…");
        if (isActive) {
          if (updateSteerLead(tid, params, "text")) return;
          const itemId = params?.itemId || params?.msg?.item_id || "";
          if (state.retiringLiveText || (itemId && state.streamingItemId && itemId !== state.streamingItemId)) {
            state.streamingText = "";
            state.streamingItemPhase = "";
            state.retiringLiveText = false;
          }
          if (itemId) state.streamingItemId = itemId;
          state.streamingText += String(params?.delta || params?.msg?.delta || "");
          scheduleLiveTurnRender(48);
        }
      } else if (method === "item/reasoning/summaryTextDelta") {
        state.livePhaseByThread.set(tid, "Codex 思考中…");
        if (isActive) {
          if (updateSteerLead(tid, params, "thought")) return;
          const thoughtId = params?.itemId || "";
          if (state.retiringLiveThought || (thoughtId && state.streamingThoughtId && state.streamingThoughtId !== thoughtId)) {
            state.streamingThought = "";
            state.retiringLiveThought = false;
          }
          state.streamingThoughtId = thoughtId;
          state.streamingThought += String(params?.delta || "");
          scheduleLiveTurnRender(64);
        }
      } else if (method === "error") {
        const errObj = params?.error || params;
        const willRetry = params?.willRetry === true;
        const errText = extractClientErrText(errObj);
        const isCritical = !willRetry || /only allows codex official clients|401|403|429|rate.?limit|quota|鉴权|限流/i.test(errText);
        if (isCritical) {
          triggerClientModelIssue({
            threadId: tid,
            provider: evt.provider || "codex",
            error: errObj,
            turnId: String(params?.turnId || ""),
            fallbackTitle: evt.title,
          });
        }
      } else if (method === "item/completed") {
        if (isActive && params?.item?.type === "agentMessage") {
          const item = params.item;
          if (!updateSteerLead(tid, params, "text", true) &&
              (!state.streamingItemId || !item.id || item.id === state.streamingItemId)) {
            if (item.id) state.streamingItemId = item.id;
            state.streamingText = item.text || state.streamingText;
            state.streamingItemPhase = item.phase || state.streamingItemPhase;
            state.retiringLiveText = true;
          }
        }
        if (isActive) {
          const done = params?.item;
          const preview = done?.media?.length || /^(?:imageGeneration|imageView)$/i.test(done?.type || "");
          scheduleActiveThreadReload(preview ? 0 : 420, { force: false });
        }
      } else if (method === "turn/completed") {
        untrackRunningThread(tid);
        clearLiveTrackingForThread(tid);
        state.liveFalseStreakByThread.set(tid, 99);
        if (isActive) {
          state.retiringLiveText = true;
          state.retiringLiveThought = true;
          if (state.activeThread) state.activeThread.live = false;
          renderChatHeader();
          renderLiveTurn();
          scheduleActiveThreadReload(100, { force: true });
        }
        renderThreadList();
        triggerClientTurnCompleted(evt, true);
        scheduleRefreshThreads(300);
        void refreshQuotas();
      }
      return;
    }

    if (evt.type === "turn_started") {
      state.livePhaseByThread.set(tid, `${pName} 正在执行…`);
      state.liveFalseStreakByThread.delete(tid);
      state.liveStartedAtByThread.set(tid, Date.now());
      trackRunningThread(tid, { provider: evt.provider, title: evt.title });
      if (isActive) {
        state.streamingText = "";
        state.streamingThought = "";
        state.streamingTurnId = evt.turn?.id || "";
        state.retiringLiveText = false;
        state.retiringLiveThought = false;
        if (state.activeThread) state.activeThread.live = true;
        renderChatHeader();
        renderLiveTurn();
      }
      renderThreadList();
    } else if (evt.type === "stream_delta") {
      state.liveFalseStreakByThread.delete(tid);
      ensureLiveStartedAt(tid);
      if (isActive && state.activeThread) state.activeThread.live = true;
      if (evt.kind === "text") {
        state.livePhaseByThread.set(tid, `${pName} 回复中…`);
        if (isActive) {
          if (state.retiringLiveText) {
            state.streamingText = "";
            state.retiringLiveText = false;
          }
          state.streamingText += String(evt.delta || evt.text || "");
          scheduleLiveTurnRender(48);
        }
      } else if (evt.kind === "reasoning") {
        state.livePhaseByThread.set(tid, `${pName} 思考中…`);
        if (isActive) {
          if (state.retiringLiveThought) {
            state.streamingThought = "";
            state.retiringLiveThought = false;
          }
          state.streamingThought += String(evt.delta || evt.text || "");
          scheduleLiveTurnRender(64);
        }
      }
    } else if (evt.type === "acp_plan_update") {
      const planPayload = evt.entries || evt.update?.entries || evt.steps || evt.plan;
      if (updateLivePlanForThread(tid, planPayload, evt.turnId || "")) {
        if (isActive) renderTaskPlanDock();
      }
    } else if (evt.type === "tool_use" || evt.type === "acp_tool_update") {
      if (evt.toolUse && isPlanToolName(evt.toolUse.name)) {
        if (updateLivePlanForThread(tid, evt.toolUse.input ?? evt.toolUse.arguments, evt.turnId || "")) {
          if (isActive) renderTaskPlanDock();
        }
      }
      const isTerminalToolUpdate = evt.type === "acp_tool_update"
        && /^(?:completed|done|success|failed|error|cancelled|canceled)$/i.test(String(evt.update?.status || ""));
      const rawLabel = isTerminalToolUpdate
        ? `${pName} 思考中…`
        : (evt.update?.title || evt.toolUse?.name || "执行工具中…");
      state.livePhaseByThread.set(tid, formatLivePhaseLabel(rawLabel, evt.provider));
      state.liveFalseStreakByThread.delete(tid);
      ensureLiveStartedAt(tid);
      if (isActive) {
        if (state.activeThread) state.activeThread.live = true;
        if (evt.type === "tool_use" || evt.update?.sessionUpdate === "tool_call") {
          state.retiringLiveText = true;
          state.retiringLiveThought = true;
        }
        renderLiveTurn();
        const visual = /(?:image|video|screenshot|render|artifact|browser|预览|截图|图片|图像|视频|画面)/i.test(evt.update?.kind || "") ||
          /(?:image|video|screenshot|render|artifact|browser|预览|截图|图片|图像|视频|画面)/i.test(rawLabel);
        const visualDone = visual && /^(?:completed|done|success)$/i.test(evt.update?.status || "");
        scheduleActiveThreadReload(visualDone ? 0 : 260, { force: visualDone });
      }
      renderThreadList();
    } else if (evt.type === "tool_result") {
      if (isActive) scheduleActiveThreadReload(450, { force: false });
    } else if (evt.type === "error") {
      triggerClientModelIssue({
        threadId: tid,
        provider: evt.provider || "",
        error: evt.error || evt.message || `${pName} 模型异常`,
        turnId: String(evt.turnId || ""),
        fallbackTitle: evt.title,
      });
    } else if (evt.type === "turn_completed") {
      untrackRunningThread(tid);
      clearLiveTrackingForThread(tid);
      state.liveFalseStreakByThread.set(tid, 99);
      if (isActive) {
        state.retiringLiveText = true;
        state.retiringLiveThought = true;
        if (state.activeThread) state.activeThread.live = false;
        renderChatHeader();
        renderLiveTurn();
        scheduleActiveThreadReload(100, { force: true });
      }
      renderThreadList();
      triggerClientTurnCompleted(evt, false);
      scheduleRefreshThreads(300);
      void refreshQuotas();
    }
  });
}

/* 事件绑定 */
let sheetNavigation, dotPage, motion;
let openMobileDot, dotOpening;

// Load this optional home only after selection. The classic tree, drafts,
// filters, approval DOM and socket remain mounted on both sides of a switch.
let focusDesk, focusLoading, focusInstance = "", focusSyncAt = 0;
const focusModeKey = "cantor-focus-mode-v1:" + connectionBase;
function bindFocusMode() {
  const toggle = $("focusToggle");
  const leave = () => {
    try { focusDesk?.disable(); } finally {
      delete $("app").dataset.cantorUi;
      $("homeView").inert = false;
      $("homeView").classList.remove("focus-mode", "focus-all");
      for (const id of ["focusClassic", "focusSwitch", "focusBoard", "focusSheet"]) $(id).hidden = true;
      if (!state.showArchived) $("homeSessions").setAttribute("aria-current", "page");
      $("focusLabel").textContent = "专注模式";
      if (!state.showArchived) $("conversationHeading").textContent = "Cantor";
      $("focusHint").textContent = "Cantor 2.0";
      try { localStorage.removeItem(focusModeKey); } catch {}
    }
  };
  const enter = async () => {
    if (toggle.disabled) return;
    toggle.disabled = true;
    try {
      if (!focusDesk) {
        focusLoading ??= import("./mobile-focus.js?v=3393cf06c468");
        const { createFocusDesk } = await focusLoading;
        focusDesk = await createFocusDesk({
          syncRunningIcons,
          $, state, createId, base: connectionBase, instance: () => focusInstance, syncedAt: () => focusSyncAt,
          get: apiGet, post: apiPost, toast: showToast, icon, escape: escapeHtml,
          brand: brandIconHtml, providerName, time: formatRelativeTime, isLive: isThreadRunning,
          openThread, leave, refresh: () => refreshThreads({ silent: true }),
          inspect: async id => {
            const data = await apiGet("/api/thread?id=" + encodeURIComponent(id) + "&compact=1&limit=2&trace=lazy");
            if (data?.thread?.id !== id) throw new Error("会话已更新，请重新核对");
            desktopSessions.apply(data.thread, data);
            return data;
          },
          pending: id => chatSends.has(id) || preferenceSaves.has(id) || modelSync.pending(id),
          turns: currentTurnId, changed: id => { invalidateSnapshot(id); scheduleRefreshThreads(100); },
          plan: t => {
            const latest = state.livePlanByThread.get(t.id);
            const steps = latest && (!latest.turnId || latest.turnId === t.turns?.at(-1)?.id) ? latest.steps
              : extractLatestPlanFromThread(t)?.steps;
            return summarizePlanSteps(steps);
          },
          media: extractMediaFromText, preview: openFilePreviewModal,
          approvalKey, card: mobileApprovalCard, answering: key => approvalsInFlight.has(key), answer: answerMobileRequest,
        });
      }
      focusDesk.enable();
      $("app").dataset.cantorUi = "2.0";
      if (!state.showArchived) $("conversationHeading").textContent = "Cantor";
      $("focusLabel").textContent = "专注设置";
      $("focusHint").textContent = "提醒与监督";
      try { localStorage.setItem(focusModeKey, "on"); } catch {}
    } catch {
      focusLoading = null;
      leave();
      showToast("专注模式暂时无法加载，已保留会话列表");
    } finally { toggle.disabled = false; }
  };
  toggle.onclick = () => focusDesk?.enabled() ? focusDesk.settings() : void enter();
  $("focusClassic").onclick = () => focusDesk?.exit();
  try {
    const mode = new URLSearchParams(location.search).get("mode");
    if (mode === "classic") localStorage.removeItem(focusModeKey);
    else if (mode === "focus" || localStorage.getItem(focusModeKey) === "on") void enter();
  } catch {}
}

function openDotNotice(id) {
  if (!openMobileDot) return false;
  if (id) readNotice("attention:"+id);
  closeNotifySheet();
  void openMobileDot(id);
  return true;
}
// Upgrade an idle retained home page only. A receipt, draft, picker, tap
// or active chat always wins; version checks never sit on the send path.
function safeToApplyUi(manual) {
  if (document.hidden || !state.sseConnected || state.activeThreadId || state.loadingThreadId ||
      state.showArchived || newLaunch || unconfirmedLaunch || $("homeView").hidden ||
      !$("homeSearch").hidden || state.pendingRequests.length || state.queuedTurns.length ||
      document.querySelector("dialog[open], [data-motion-out]") ||
      !window.LoomaCanSwitchLine?.(true)) return false;
  if (!manual && (history.state?.modal || $("threadListScroll").scrollTop > 0)) return false;
  return [...document.querySelectorAll(".sheet-backdrop:not([hidden])")].every(panel =>
    panel.closest("[hidden]") || (manual && panel.id === "connSheetBackdrop"));
}

const uiRevision = createRevisionCheck({
  base: connectionBase,
  current: new URL(import.meta.url).searchParams.get("v"),
  safe: safeToApplyUi,
  replace: target => location.replace(target),
});
let revisionTimer = 0;
function deferUiCheck() {
  clearTimeout(revisionTimer);
  revisionTimer = setTimeout(() => { void uiRevision.check(); }, 900);
}
function retainMobilePage() {
  clearTimeout(revisionTimer);
  uiRevision.touched();
}

function bindEvents() {
  bindPressFeedback(document, window);
  // Visual enhancements must not block chat on a weak connection.
  void import("./mobile-motion.js?v=6983f6e1fda2").then(({ bindMobileMotion }) => {
    motion = bindMobileMotion();
  }).catch(() => {});
  bindFocusMode();
  // Load the optional single-tab channel separately. A missing host or module
  // must never block the existing provider list, alerts or paired sessions.
  const dotRoot = $("dotPage");
  const dotLaunch = $("dotLaunch");
  if (dotRoot && dotLaunch) {
    openMobileDot = async (noticeId="") => {
      dotLaunch.disabled = true;
      try {
        if (!dotPage) {
          dotOpening ??= import("./mobile-dot.js?v=3b81a3c5e7f5")
            .then(({createDotPage})=>createDotPage({ root: dotRoot, launch: dotLaunch, get: apiGet, base: connectionBase }));
          dotPage = await dotOpening;
        }
        if (!dotPage) throw new Error("Unsupported view");
        dotPage.open(noticeId);
      } catch { dotOpening=null; showToast("Dot 页面暂时无法打开，请检查连接或刷新 Cantor"); }
      finally { dotLaunch.disabled = false; }
    };
    dotLaunch.onclick = () => void openMobileDot();
  }
  sheetNavigation = bindSheetNavigation([
    ...(dotRoot ? [[dotRoot, () => dotPage?.back()]] : []),
    [$("mediaLightbox"), closeLightbox],
    [$("pickerSheetBackdrop"), closePickerSheet],
    [$("wxReview"), closeWxReview],
    [$("actionBackdrop"), closeActionSheet],
    [$("focusSheet"), () => focusDesk?.close()],
    [$("balanceBackdrop"), () => $("balanceClose").click()],
    [$("wechatImportBackdrop"), closeWechatImportSheet],
    [$("notifySheetBackdrop"), backNotifyPage],
    [$("skinSheetBackdrop"), closeSkinSheet],
    [$("quotaSheetBackdrop"), closeQuotaSheet],
    [$("connSheetBackdrop"), closeConnSheet],
    [$("newSheetBackdrop"), closeNewSheet],
    [$("approvalSheet"), () => $("approvalLater").click()],
  ], window);
  $("chatStream")?.addEventListener("toggle", (e) => {
    const group = e.target;
    if (group.hasAttribute("data-local-trace")) {
      const stream = e.currentTarget;
      if (!stream.__openTraces) stream.__openTraces = new Set();
      if (!group.open) return void stream.__openTraces.delete(group);
      if (!group.isConnected) return;
      stream.__openTraces.add(group);
      paintTraceGroup(group);
    } else if (group.open && group.dataset.traceKey) {
      void loadTracePage(group);
    }
  }, true);
  document.querySelector(".filter-bar")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-filter]");
    if (!btn) return;
    motion?.tab(btn);
    state.filter = btn.dataset.filter || "all";
    $("threadListScroll").scrollTop = 0;
    document.querySelectorAll(".filter-pill").forEach((el) => {
      const active = el.dataset.filter === state.filter;
      el.classList.toggle("is-active", active);
      el.setAttribute("aria-selected", active ? "true" : "false");
    });
    renderThreadList();
  });

  // 手指按下即提前预取会话，抵消 ~120ms 点击抬起延迟
  $("threadListRoot")?.addEventListener("pointerdown", (e) => {
    const row = e.target.closest("[data-open-thread]");
    const tid = row?.dataset?.openThread;
    if (!tid) return;
    const cached = state.threadCache.get(tid);
    if (!cached || (Date.now() - cached.cachedAt) > 15_000) {
      void fetchThreadCompact(tid).catch(() => {});
    }
  }, { passive: true });

  const menu = bindThreadMenu({ get: $, change: changeConversation, notify: showToast, canArchive });
  const openMenu = bindDuskActions(menu);
  $("activeThreadMenu")?.addEventListener("click", () => openMenu(state.activeThread));
  $("archiveViewBtn")?.addEventListener("click", () => {
    if (state.showArchived) {
      if (history.state?.archived) history.go(history.state.modal === "sheet" ? -2 : -1);
      else setArchiveView(false);
    } else {
      sheetNavigation.visit({ view: "home", archived: true }, connectionBase + "/m");
      setArchiveView(true);
    }
  });
  $("threadListRoot")?.addEventListener("click", (e) => {
    const edit = e.target.closest("[data-thread-menu]");
    if (edit) return openMenu(findConversation(edit.dataset.threadMenu));
    if (e.target.closest("[data-retry-archive]")) return void readArchivedThreads();
    const row = e.target.closest("[data-open-thread]");
    if (!row) return;
    void openThread(row.dataset.openThread);
  });

  $("backBtn")?.addEventListener("click", () => {
    if ($("filePreviewModal") && !$("filePreviewModal").hidden) {
      closeFilePreviewModal();
      return;
    }
    if ($("mediaLightbox") && !$("mediaLightbox").hidden) {
      closeLightbox();
      return;
    }
    if (showingOpening()) {
      closeNewSheet();
      return;
    }
    if (history.state?.view === "chat") {
      history.back();
    } else {
      showHomeView({ pushState: false });
      history.replaceState({ view: "home" }, "", connectionBase + "/m");
    }
  });

  window.addEventListener("popstate", (ev) => {
    const st = ev.state;
    if (sheetNavigation.consumePop(st)) return;
    if (st?.modal !== "threadMenu" && menu.close(true) && (st?.threadId || "") === (state.activeThreadId || "")) return;
    if (st?.view === "home" && st.modal !== "filePreview" && !$("filePreviewModal").hidden) closeFilePreviewModal({ syncHistory: false });
    if (st?.view === "chat" && st.threadId) {
      if (st.modal !== "filePreview" && $("filePreviewModal") && !$("filePreviewModal").hidden) {
        closeFilePreviewModal({ syncHistory: false });
      }
      if ($("mediaLightbox") && !$("mediaLightbox").hidden) {
        closeLightbox();
      }
      if (state.activeThreadId === st.threadId && !$("chatView").hidden) {
        return;
      }
      void openThread(st.threadId, { pushState: false });
    } else {
      setArchiveView(Boolean(st?.archived));
      if (!state.activeThreadId && !$("homeView").hidden) return;
      showHomeView({ pushState: false });
    }
  });

  window.addEventListener("resize", () => {
    for (const gallery of document.querySelectorAll("#chatStream .gallery, #liveTurnBox .gallery")) {
      if (gallery._album?.position?.strip) updateGalleryStrip(gallery);
      else syncGalleryRailHeight(gallery);
    }
  }, { passive: true });

  $("earlierMessages")?.addEventListener("click", loadEarlierMessages);
  $("chatScroll")?.addEventListener("scroll", (e) => {
    const el = e.currentTarget;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    state.autoScroll = dist < 80;
  }, { passive: true });

  // 对话区委托：复制代码 / 折叠长代码 / 表格视图切换与复制 / 复制整条回复 / 图片灯箱与下载
  const flashCopyLabel = (btn, doneText = "已复制") => {
    const labelEl = btn.querySelector("span");
    const target = labelEl || btn;
    if (!btn.dataset.origLabel) btn.dataset.origLabel = target.textContent || "复制";
    target.textContent = doneText;
    btn.classList.add("is-copied");
    clearTimeout(btn._copyResetTimer);
    btn._copyResetTimer = setTimeout(() => {
      target.textContent = btn.dataset.origLabel || "复制";
      btn.classList.remove("is-copied");
    }, 1600);
  };

  const handleMediaOrCodeClick = (e) => {
    const messageBtn = e.target.closest("[data-copy-message]");
    if (messageBtn) return copyMessage(messageBtn);
    const toggleCodeBtn = e.target.closest("[data-toggle-code]");
    if (toggleCodeBtn) {
      const block = toggleCodeBtn.closest(".code-block");
      if (!block) return;
      const collapsed = block.classList.toggle("is-collapsed");
      const total = Number(block.dataset.lineCount || 0);
      const hiddenLines = Math.max(0, total - 8);
      const headBtn = block.querySelector(".code-head [data-toggle-code]");
      const barBtn = block.querySelector(".code-expand-bar");
      if (headBtn) {
        headBtn.textContent = collapsed ? "展开" : "收起";
        headBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
      }
      if (barBtn) {
        barBtn.textContent = collapsed
          ? `展开全部 ${total} 行${hiddenLines > 0 ? `（另有 ${hiddenLines} 行）` : ""}`
          : "收起代码";
      }
      return;
    }
    const copyBtn = e.target.closest("[data-copy-code]");
    if (copyBtn) {
      const code = copyBtn.closest(".code-block")?.querySelector("pre code")?.textContent || "";
      if (!code) return;
      copyMobileText(code)
        .then(() => {
          flashCopyLabel(copyBtn, "已复制");
          showToast("代码已复制");
        })
        .catch(() => showToast("复制失败"));
      return;
    }
    const moreActivity = e.target.closest("[data-more-activity]");
    if (moreActivity) {
      paintTraceGroup(moreActivity.closest("[data-local-trace]"), true);
      return;
    }
    const stepBtn = e.target.closest("[data-load-steps]");
    if (stepBtn) {
      void loadTracePage(stepBtn.closest("[data-trace-key]"), true);
      return;
    }
    const toggleTableBtn = e.target.closest("[data-toggle-table-view]");
    if (toggleTableBtn) {
      const card = toggleTableBtn.closest(".md-table-card");
      if (!card) return;
      const isCard = card.classList.toggle("is-card-view");
      toggleTableBtn.setAttribute("aria-pressed", isCard ? "true" : "false");
      toggleTableBtn.classList.toggle("is-active", isCard);
      toggleTableBtn.innerHTML = `${isCard ? MD_TABLE_ICON_SVG : MD_CARD_ICON_SVG}<span>${isCard ? "表格" : "卡片"}</span>`;
      const meta = card.querySelector(".md-table-meta");
      if (meta) {
        const cols = Number(meta.dataset.cols || 0);
        const rows = Number(meta.dataset.rows || 0);
        const wide = meta.dataset.wide === "1";
        meta.textContent = isCard
          ? `${cols} 项对照 · ${rows} 条`
          : [`${cols} 列`, rows ? `${rows} 行` : "", wide ? "可左右滑动" : ""].filter(Boolean).join(" · ");
      }
      return;
    }
    const copyTableBtn = e.target.closest("[data-copy-table]");
    if (copyTableBtn) {
      const table = copyTableBtn.closest(".md-table-card")?.querySelector("table");
      if (!table) return;
      const rows = Array.from(table.querySelectorAll("tr")).map((tr) => (
        Array.from(tr.children).map((cell) => String(cell.textContent || "").replace(/\s+/g, " ").trim()).join("\t")
      ));
      const tsv = rows.join("\n").trim();
      if (!tsv) return;
      copyMobileText(tsv)
        .then(() => {
          flashCopyLabel(copyTableBtn, "已复制");
          showToast("表格已复制");
        })
        .catch(() => showToast("复制失败"));
      return;
    }
    const retry = e.target.closest("[data-media-retry]");
    if (retry) {
      const video = retry.closest(".media-card")?.querySelector("video[src]");
      if (video) {
        retry.remove();
        video.hidden = false;
        video.load();
      }
      return;
    }
    const dlBtn = e.target.closest("[data-dl-url]");
    if (dlBtn) {
      triggerMediaDownload(dlBtn.dataset.dlUrl, dlBtn.dataset.dlName);
      return;
    }
    const previewTrigger = e.target.closest("[data-file-preview-path]");
    if (previewTrigger) {
      const fPath = previewTrigger.dataset.filePreviewPath || "";
      if (fPath) {
        void openFilePreviewModal(fPath, {
          name: previewTrigger.dataset.filePreviewName || "",
          lineAnchor: Number(previewTrigger.dataset.filePreviewLine) || null,
        });
      }
      return;
    }
    const gallery = e.target.closest(".gallery");
    if (gallery?._album) {
      const { rail, buttons, position } = gallery._album;
      const nav = e.target.closest("[data-gallery-page], [data-gallery-new]");
      if (nav) {
        if (position?.strip) {
          const maxScroll = Math.max(0, rail.scrollWidth - rail.clientWidth);
          if (nav.hasAttribute("data-gallery-new")) {
            rail.scrollTo({ left: maxScroll, behavior: "smooth" });
          } else {
            const stops = Math.max(2, Number(gallery._album.stripStops) || 2);
            const stop = Math.max(0, Math.min(stops - 1, Number(nav.dataset.galleryPage) || 0));
            const left = Math.round((maxScroll * stop) / (stops - 1));
            rail.scrollTo({ left, behavior: "smooth" });
          }
          return;
        }
        const page = Number(nav.dataset.galleryPage ?? (rail.children.length - 1));
        rail.scrollTo({ left: rail.clientWidth * page, behavior: "smooth" });
        return;
      }
      if (e.target.closest("[data-gallery-all]")) return openAlbum(gallery, -1);
      const index = buttons.indexOf(e.target.closest("[data-lightbox-src]"));
      if (index >= 0) return openAlbum(gallery, index);
    }
    const lbBtn = e.target.closest("[data-lightbox-src]");
    if (lbBtn) {
      openLightbox(lbBtn.dataset.lightboxSrc, lbBtn.dataset.lightboxDl, lbBtn.dataset.lightboxName);
    }
  };
  const handleInlineChipKeydown = (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const chip = e.target.closest?.('[role="button"][data-file-preview-path]');
    if (!chip) return;
    e.preventDefault();
    handleMediaOrCodeClick(e);
  };
  $("chatStream")?.addEventListener("click", handleMediaOrCodeClick);
  $("chatStream")?.addEventListener("keydown", handleInlineChipKeydown);
  $("liveTurnBox")?.addEventListener("click", handleMediaOrCodeClick);
  $("liveTurnBox")?.addEventListener("keydown", handleInlineChipKeydown);
  $("filePreviewBody")?.addEventListener("keydown", handleInlineChipKeydown);
  $("filePreviewBody")?.addEventListener("click", (e) => {
    const loadFullHtmlBtn = e.target.closest("[data-load-full-html]");
    if (loadFullHtmlBtn && state.filePreview?.rawUrl) {
      loadFullHtmlBtn.disabled = true;
      loadFullHtmlBtn.textContent = "加载中…";
      fetch(state.filePreview.rawUrl, { credentials: "same-origin" })
        .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((htmlText) => {
          if (!state.filePreview) return;
          state.filePreview.htmlFullContent = htmlText;
          renderFilePreviewBody();
        })
        .catch(() => {
          loadFullHtmlBtn.disabled = false;
          loadFullHtmlBtn.textContent = "重试加载";
          showToast("加载完整网页失败，可直接点击右上角下载");
        });
      return;
    }
    handleMediaOrCodeClick(e);
  });

  // 全格式附件预览器顶栏事件
  $("filePreviewCloseBtn")?.addEventListener("click", () => closeFilePreviewModal());
  $("filePreviewDownloadBtn")?.addEventListener("click", () => {
    if (state.filePreview?.downloadUrl) {
      triggerMediaDownload(state.filePreview.downloadUrl, state.filePreview.name);
    }
  });
  $("filePreviewToggleBtn")?.addEventListener("click", () => {
    if (!state.filePreview) return;
    state.filePreview.mode = state.filePreview.mode === "raw" ? "preview" : "raw";
    renderFilePreviewBody();
  });
  $("filePreviewCopyBtn")?.addEventListener("click", () => {
    const content = state.filePreview?.htmlFullContent || state.filePreview?.meta?.content || "";
    if (!content) return;
    copyMobileText(content)
      .then(() => showToast("文件内容已复制"))
      .catch(() => showToast("复制失败"));
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || $("threadDialog").open) return;
    if (!$("filePreviewModal").hidden) closeFilePreviewModal();
    else if (!sheetNavigation.dismiss()) {
      if ($("homeView").hidden || $("homeSearch").hidden) return;
      $("cancelSearch").click();
    }
    e.preventDefault();
  });

  bindImageRecovery(connectionBase);
  const handleMediaLoadError = (e) => {
    const target = e.target;
    if (target?.tagName !== "VIDEO") return;
    const card = target.closest?.(".media-card, .user-media-video-tile");
    if (!card) return;
    // A failed metadata fetch or an unsupported codec doesn't mean the
    // original file is unavailable. Keep the download separate from playback.
    if (target.tagName === "VIDEO" && card.querySelector("[data-dl-url]")) {
      if (!target.hasAttribute("src") || card.querySelector("[data-media-retry]")) return;
      target.hidden = true;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.setAttribute("data-media-retry", "");
      retry.innerHTML = icon("refresh", 17) + "视频预览暂不可用，点按重试";
      target.after(retry);
      return;
    }
    const stack = card.parentElement;
    card.remove();
    if (stack && (stack.classList.contains("media-stack") || stack.classList.contains("user-media-grid")) && !stack.children.length) {
      const traceWrap = stack.closest?.(".cc-thought-media, .cc-trace-inline-media");
      stack.remove();
      if (traceWrap && !traceWrap.querySelector(".media-card")) {
        traceWrap.remove();
      }
    }
  };
  // Natural-size images can grow as they decode. Follow only at the live
  // edge, never while reading history or after switching conversations.
  let pendingMediaFrame = 0;
  $("chatScroll")?.addEventListener("load", (e) => {
    if (!state.autoScroll || e.target.tagName !== "IMG" || !e.target.closest(".media-stack")) return;
    if (pendingMediaFrame) return;
    const view = viewVersion;
    pendingMediaFrame = requestAnimationFrame(() => {
      pendingMediaFrame = 0;
      if (view !== viewVersion || !state.autoScroll) return;
      const el = $("chatScroll");
      if (el) el.scrollTop = el.scrollHeight;
    });
  }, true);
  $("chatStream")?.addEventListener("error", handleMediaLoadError, true);
  $("liveTurnBox")?.addEventListener("error", handleMediaLoadError, true);

  // 灯箱事件
  bindAlbumNavigation();
  $("lightboxCloseBtn")?.addEventListener("click", closeLightbox);
  $("lightboxStage")?.addEventListener("click", (e) => {
    if (e.target === $("lightboxStage")) closeLightbox();
  });
  $("lightboxDownloadBtn")?.addEventListener("click", () => {
    triggerMediaDownload(state.lightboxDownloadUrl, state.lightboxFileName);
  });

  // 模型 / 思考强度 / 权限胶囊点击
  document.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-pick-mode]");
    if (!chip) return;
    void openPickerSheet(chip.dataset.pickMode);
  });

  $("closePickerSheetBtn")?.addEventListener("click", closePickerSheet);
  $("pickerSheetBackdrop")?.addEventListener("click", (e) => {
    if (e.target === $("pickerSheetBackdrop")) closePickerSheet();
  });
  $("pickerOptionsList")?.addEventListener("click", (e) => {
    const confirm = e.target.closest("[data-confirm-permission]");
    if (confirm) return void applyPickerValue(confirm.dataset.confirmPermission, true);
    const opt = e.target.closest("[data-pick-val]");
    if (!opt) return;
    void applyPickerValue(opt.dataset.pickVal || "");
  });

  // 额度抽屉（首页 + 对话页顶栏共用）
  $("quotaBtn")?.addEventListener("click", openQuotaSheet);
  $("chatQuotaBtn")?.addEventListener("click", openQuotaSheet);
  $("closeQuotaSheetBtn")?.addEventListener("click", closeQuotaSheet);
  $("quotaSheetBackdrop")?.addEventListener("click", (e) => {
    if (e.target === $("quotaSheetBackdrop")) closeQuotaSheet();
  });

  // 外观与皮肤抽屉
  $("closeSkinSheetBtn")?.addEventListener("click", closeSkinSheet);
  $("skinSheetBackdrop")?.addEventListener("click", (e) => {
    if (e.target === $("skinSheetBackdrop")) closeSkinSheet();
  });
  $("skinModeSeg")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-skin-mode]");
    if (!btn) return;
    state.skin.mode = btn.dataset.skinMode || "system";
    applySkin();
    saveSkin();
    renderSkinSheet();
  });
  $("skinSurfaceRow")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-skin-surface]");
    if (!btn) return;
    state.skin.surface = btn.dataset.skinSurface || "warm";
    applySkin();
    saveSkin();
    renderSkinSheet();
  });
  $("skinHeaderRow")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-skin-header]");
    if (!btn) return;
    state.skin.headerStyle = btn.dataset.skinHeader || "blend";
    applySkin();
    saveSkin();
    renderSkinSheet();
  });
  $("skinBubbleRow")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-skin-bubble]");
    if (!btn) return;
    state.skin.bubbleStyle = btn.dataset.skinBubble || "neutral";
    applySkin();
    saveSkin();
    renderSkinSheet();
  });
  $("skinChatBgRow")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-skin-chatbg]");
    if (!btn) return;
    state.skin.chatBg = btn.dataset.skinChatbg || "solid";
    applySkin();
    saveSkin();
    renderSkinSheet();
  });
  $("skinBgFileInput")?.addEventListener("change", (e) => {
    const file = e.target?.files?.[0];
    if (file) handleSkinBgUpload(file);
    e.target.value = "";
  });
  $("skinBgMaskRange")?.addEventListener("input", (e) => {
    state.skin.bgMask = Number(e.target.value || 72);
    applySkin();
    saveSkin();
  });
  $("clearSkinBgBtn")?.addEventListener("click", () => {
    state.skin.customBgDataUrl = "";
    state.skin.chatBg = "solid";
    applySkin();
    saveSkin();
    renderSkinSheet();
    showToast("已清除自定义背景");
  });
  $("resetSkinBtn")?.addEventListener("click", () => {
    state.skin = { ...DEFAULT_SKIN };
    applySkin();
    saveSkin();
    renderSkinSheet();
    showToast("已恢复默认外观");
  });
  for (const container of [$("quotaCardsRoot"), $("balanceBody")]) {
    container.addEventListener("click", e => {
      const mode = e.target.closest("[data-balance]")?.dataset.balance;
      if (mode) showBalance(mode);
    });
  }
  $("balanceAll").onclick = $("balanceClose").onclick = () => { $("balanceBackdrop").hidden = true; };
  $("balanceBackdrop").onclick = e => { if (e.target === $("balanceBackdrop")) $("balanceClose").click(); };
  $("balanceRefresh").onclick = () => $("refreshQuotaBtn").click();
  $("quotaToPrefs").onclick = () => { closeQuotaSheet(); showNotifyPage("settings"); };
  $("refreshQuotaBtn")?.addEventListener("click", async () => {
    const btn = $("refreshQuotaBtn");
    btn.disabled = true;
    btn.textContent = "刷新中…";
    const message = await checkBalancePanel(true);
    btn.disabled = false;
    btn.innerHTML = icon("refresh", 16) + " 刷新";
    if (message) showToast(message);
  });

  const promptInput = $("promptInput");
  promptInput?.addEventListener("input", () => {
    resizeTextarea(promptInput);
    updateComposerButtons();
  });
  promptInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void handleSendPrompt();
    }
  });

  $("sendBtn")?.addEventListener("click", () => void handleSendPrompt());
  $("stopBtn")?.addEventListener("click", () => void handleStopTurn());

  $("chatAttachInput")?.addEventListener("change", (e) => {
    void addAttachments("chat", e.target?.files);
  });
  $("newAttachInput")?.addEventListener("change", (e) => {
    void addAttachments("new", e.target?.files);
  });
  document.addEventListener("click", (e) => {
    const refButton = e.target.closest?.("[data-wx-ref]");
    if (refButton) {
      const strip = refButton.closest(".attach-strip");
      const ref = strip?._wxRefs?.[Number(refButton.dataset.wxRef)];
      if (!ref) return;
      const input = $(strip.id === "chatAttachStrip" ? "promptInput" : "newPromptInput");
      const lines = input.value.split("\n");
      if (lines[ref.index] !== ref.line) return syncWxDraftRefs(input);
      lines.splice(ref.index, 1);
      input.value = lines.join("\n");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      syncWxDraftRefs(input);
      return;
    }
    const rmBtn = e.target.closest?.("[data-remove-attach]");
    if (!rmBtn) return;
    removeAttachment(rmBtn.dataset.attachTarget || "chat", rmBtn.dataset.removeAttach || "");
  });

  $("recoverChatDraft")?.addEventListener("click", () => {
    const threadId = state.activeThreadId;
    const list = heldDrafts.get(threadId);
    if (!list?.length) return;
    if ($("promptInput").value || state.chatAttachments.length) {
      showToast("请先处理当前输入的内容");
      return;
    }
    showDraft(list.shift());
    if (!list.length) heldDrafts.delete(threadId);
    updateDraftRecovery(threadId);
    showToast("已恢复草稿，请核对会话，避免重复发送");
  });

  $("lockConflictDock")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-lock-action]");
    if (!btn || !state.lockConflict) return;
    const action = btn.dataset.lockAction;
    const conflict = state.lockConflict;
    const tid = conflict.threadId;
    if (action === "dismiss") {
      state.lockConflict = null;
      renderLockConflictDock();
      return;
    }
    if (chatSends.has(tid) || tid !== state.activeThreadId) return;
    const original = state.activeThread;
    const view = viewVersion;
    const unchanged = () => view === viewVersion && tid === state.activeThreadId &&
      sameDraft(conflict.draft, $("promptInput").value, state.chatAttachments);
    if (!unchanged()) {
      state.lockConflict = null;
      renderLockConflictDock();
      showToast("草稿已改动，请重新发送");
      return;
    }
    const finish = () => {
      if (state.lockConflict === conflict) state.lockConflict = null;
      if (unchanged()) {
        showDraft(null);
        releaseDraft(conflict.draft);
      } else if (tid !== state.activeThreadId) {
        const saved = chatDrafts.get(tid);
        if (saved && sameDraft(conflict.draft, saved.text, saved.attachments)) {
          chatDrafts.delete(tid);
          releaseDraft(conflict.draft);
        }
      }
      renderLockConflictDock();
    };
    btn.disabled = true;
    chatSends.add(tid);
    updateComposerButtons();
    try {
      const payload = { text: conflict.text, images: conflict.images, ...conflict.opts };
      if (action === "queue") {
        const version = snapshotVersion;
        const res = await apiPost("/api/thread/queue", { threadId: tid, ...payload, preferNative: true });
        finish();
        if (state.activeThreadId === tid) {
          if (version === snapshotVersion && Array.isArray(res?.items)) applyQueueSnapshot(res.items);
          renderQueuedStrip();
          scheduleActiveThreadReload(250);
        }
        showToast(res?.native ? "已发送到桌面端排队" : "已加入控制端等待队列", 3000);
      } else if (action === "fork") {
        const fork = await apiPost("/api/thread/fork", {
          threadId: tid, model: conflict.opts.model || "", effort: conflict.opts.effort || "",
        });
        const forkId = fork.thread?.id || fork.threadId;
        if (!forkId) throw new Error("未能创建分叉会话");
        if (payload.images?.some(img => img.uploadRef)) {
          // References are valid only in the original thread.
          const originals = conflict.draft.attachments.filter(item => item.isImage);
          payload.images = (await uploadAndPrepareAttachments(forkId, originals)).images;
        }
        const res = await apiPost("/api/turn", { threadId: forkId, ...payload, cwd: stripWinLongPrefix(fork.thread?.cwd || original?.cwd || "") });
        const newId = res.redirectedThreadId || res.thread?.id || res.threadId || forkId;
        const navigate = unchanged();
        finish();
        scheduleRefreshThreads(100);
        if (navigate) await openThread(newId, { seedThread: res.thread || { ...fork.thread, id: newId } });
        showToast("已在分叉会话中提交指令");
      }
    } catch (err) {
      if (err.uncertain && state.lockConflict === conflict) {
        state.lockConflict = null;
        renderLockConflictDock();
        scheduleRefreshThreads(100);
      }
      showToast(err.uncertain ? err.message : "操作失败：" + err.message, 3500);
    } finally {
      chatSends.delete(tid);
      btn.disabled = false;
      updateComposerButtons();
    }
  });

  $("taskPlanDock")?.addEventListener("click", (e) => {
    const dismissBtn = e.target.closest("[data-plan-dismiss]");
    if (dismissBtn) {
      e.stopPropagation();
      state.planDockDismissedSig = dismissBtn.dataset.planDismiss || "";
      state.planDockExpanded = false;
      renderTaskPlanDock();
      return;
    }
    const toggle = e.target.closest("[data-plan-toggle]");
    if (toggle) {
      const plan = getActiveThreadPlan();
      const currentlyExpanded = plan ? resolveTaskPlanExpanded(plan.summary, plan.running) : Boolean(state.planDockExpanded);
      state.planDockExpanded = !currentlyExpanded;
      renderTaskPlanDock();
    }
  });

  $("queuedStrip")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-cancel-queue], [data-review-queue]");
    if (!btn || btn.disabled || !state.activeThreadId) return;
    const threadId = state.activeThreadId;
    const reviewId = btn.closest("[data-review-id]")?.dataset.reviewId;
    const resume = Boolean(btn.dataset.reviewQueue);
    const id = btn.dataset.reviewQueue || btn.dataset.cancelQueue;
    const key = queueKeyFor(threadId, id);
    if (!id || queueActions.has(key)) return;
    if (resume && !state.queuedTurns.some(q => q.id === id && q.needsReview && q.reviewId === reviewId)) return;
    const view = viewVersion, revision = snapshotVersion;
    const current = () => view === viewVersion && threadId === state.activeThreadId;
    queueActions.set(key, resume ? "resume" : "cancel");
    renderQueuedStrip();
    try {
      const result = resume
        ? await apiPost("/api/thread/queue/update", { threadId, id, reviewId })
        : await apiPost("/api/thread/queue/cancel", { threadId, id });
      if (result?.threadId && result.threadId !== threadId) throw new Error("会话已变化");
      const fresh = current() && snapshotVersion === revision;
      if (!resume && result?.ok === true) {
        cancelledEntries.add(key);
        if (cancelledEntries.size > 128) cancelledEntries.delete(cancelledEntries.values().next().value);
        invalidateSnapshot(threadId);
        if (state.activeThreadId === threadId) {
          applyQueueSnapshot(fresh && Array.isArray(result.items) ? result.items : state.queuedTurns);
          renderQueuedStrip();
        }
        if (current()) showToast("已取消排队");
        return;
      }
      if (!current()) return;
      if (fresh && Array.isArray(result?.items)) applyQueueSnapshot(result.items);
      renderQueuedStrip();
      if (result?.ok === false) showToast("消息已开始发送或已移出队列，请核对会话");
      else if (resume && result?.ok) showToast("已恢复排队，请留意会话进度");
      else throw new Error("未收到有效回执");
    } catch (err) {
      if (!current()) return;
      if (resume) return showToast(`未确认恢复排队，请核对会话 · ${err.message}`);
      // Never replay a cancel. A missing item may also have started running.
      const version = snapshotVersion;
      const latest = await apiGet(`/api/thread/queue?id=${encodeURIComponent(threadId)}`).catch(() => null);
      if (!current()) return;
      if (version === snapshotVersion && latest?.threadId === threadId && Array.isArray(latest.items)) {
        applyQueueSnapshot(latest.items);
        renderQueuedStrip();
        showToast(latest.items.some(q => q.id === id) ? "消息仍在排队，请重试取消" : "消息已不在队列，请核对会话");
      } else showToast("未确认取消排队，请核对会话");
    } finally {
      queueActions.delete(key);
      if (threadId === state.activeThreadId) {
        renderQueuedStrip();
        scheduleActiveThreadReload(150, { force: true });
      }
    }
  });

  $("approvalReopen").onclick = () => {
    $("approvalSheet").hidden = false;
    $("approvalReopen").hidden = true;
  };
  $("approvalLater").onclick = () => {
    $("approvalSheet").hidden = true;
    $("approvalReopen").hidden = $("approvalDock").hidden;
  };
  $("approvalNote").onclick = () => {
    $("approvalLater").click();
    $("promptInput").focus();
  };
  $("approvalSheet").onclick = e => { if (e.target === $("approvalSheet")) $("approvalLater").click(); };
  $("approvalDock")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-apr-req], [data-acp-req], [data-decline-req]");
    if (!btn || btn.disabled) return;
    const { aprReq, decision, acpReq, optId, declineReq } = btn.dataset;
    if (aprReq) void answerMobileRequest(btn, "/api/approval", { requestId: aprReq, decision });
    else if (acpReq) void answerMobileRequest(btn, "/api/server-request", { requestId: acpReq, optionId: optId });
    else if (declineReq) void answerMobileRequest(btn, "/api/server-request", { requestId: declineReq, decision: "decline" });
  });

  $("approvalDock")?.addEventListener("submit", async (e) => {
    const form = e.target.closest("form[data-req-form]");
    if (!form) return;
    e.preventDefault();
    const requestId = form.dataset.reqForm;
    const req = state.pendingRequests.find((r) => r.id === requestId);
    if (form.getAttribute("aria-busy") === "true") return;
    const answers = Object.create(null);
    let answered = 0;
    form.querySelectorAll(".q-block").forEach((blk) => {
      const qId = blk.dataset.qId;
      const checked = [...blk.querySelectorAll("input:checked")].map((i) => i.value).filter(Boolean);
      const freeVal = String(blk.querySelector("[data-q-free]")?.value || "").trim();
      if (freeVal) checked.push(freeVal);
      if (checked.length) answered += 1;
      answers[qId] = { answers: checked };
    });
    if (answered === 0 && (req?.questions?.length || 0) > 0) {
      showToast("请先选择或填写回答");
      return;
    }
    await answerMobileRequest(form, "/api/server-request", { requestId, decision: "accept", answers });
  });

  /* 新建任务与新建工作区弹层 */
  $("newTaskFab")?.addEventListener("click", () => openNewSheet(true));
  $("closeNewSheetBtn")?.addEventListener("click", closeNewSheet);
  $("openingNote").addEventListener("input", () => {
    if (!$("openingNote").value) {
      $("openingNoteBox").hidden = true;
      savedOpeningNote = null;
    }
  });
  $("returnToOpening").onclick = () => { if (newLaunch) openNewSheet(); };
  $("newSheetBackdrop")?.addEventListener("click", (e) => {
    if (e.target === $("newSheetBackdrop")) closeNewSheet();
  });
  $("newProviderSeg")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-provider]");
    if (!btn) return;
    if (btn.dataset.provider === state.newProvider) return;
    state.newProvider = btn.dataset.provider || "codex";
    state.newModel = "";
    state.newEffort = "";
    state.newServiceTier = "";
    renderNewControlChips();
    $("newProviderSeg").querySelectorAll(".seg-btn").forEach((el) => {
      el.setAttribute("aria-pressed", String(el.dataset.provider === state.newProvider));
      el.classList.toggle("is-active", el.dataset.provider === state.newProvider);
    });
    const provider = state.newProvider;
    const version = newTaskVersion;
    await ensureModelsLoaded(provider, { profileId: activeProfile(provider, null) });
    if (!newLaunch && version === newTaskVersion && provider === state.newProvider) renderNewControlChips();
  });
  $("toggleCreateWsBtn")?.addEventListener("click", () => {
    const box = $("createWsBox");
    box.hidden = !box.hidden;
    if (!box.hidden) {
      renderWsBaseChips();
      setTimeout(() => $("newWsNameInput")?.focus(), 40);
    }
  });
  $("wsBaseChips")?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-ws-base]");
    if (!chip) return;
    state.selectedWsParent = chip.dataset.wsBase || "";
    renderWsBaseChips();
  });
  $("confirmCreateWsBtn")?.addEventListener("click", () => void handleCreateWorkspace());
  $("newWsNameInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      void handleCreateWorkspace();
    }
  });
  $("recentDirChips")?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-pick-dir]");
    if (!chip) return;
    chooseWorkspace(chip.dataset.pickDir || "");
    $("recentDirChips").querySelectorAll(".dir-chip").forEach((el) => {
      el.classList.toggle("is-active", el === chip);
    });
  });
  $("submitNewTaskBtn")?.addEventListener("click", () => void submitNewTask());
  $("launchAgain")?.addEventListener("click", () => void submitNewTask({ sendAgain: true }));

  /* 手机通知设置 */
  $("notifyBtn")?.addEventListener("click", openNotifySheet);
  $("chatNotifyBtn")?.addEventListener("click", openNotifySheet);
  bindNoticePages();
  $("closeNotifySheetBtn")?.addEventListener("click", backNotifyPage);
  $("notifySheetBackdrop")?.addEventListener("click", (e) => {
    if (e.target === $("notifySheetBackdrop")) closeNotifySheet();
  });
  $("notifyMasterSwitch")?.addEventListener("change", async (e) => {
    const enabled = Boolean(e.target?.checked);
    await persistNotifyConfig({ enabled });
    if (enabled) {
      const perm = getDeviceNotificationPermission();
      if (perm === "prompt") {
        await requestDeviceNotificationPermission();
      }
      showToast("已开启手机通知");
    } else {
      showToast("已关闭手机通知");
    }
  });
  $("notifyGrantBtn")?.addEventListener("click", async () => {
    const perm = await requestDeviceNotificationPermission();
    if (perm === "granted") showToast("系统通知权限已开启");
    else if (perm === "denied") showToast("权限被拒绝，请在手机系统设置中开启", 3000);
  });
  $("notifyTaskCompletedSwitch")?.addEventListener("change", (e) => {
    void persistNotifyConfig({ onTaskCompleted: Boolean(e.target?.checked) });
  });
  $("notifyApprovalSwitch")?.addEventListener("change", (e) => {
    void persistNotifyConfig({ onApprovalRequired: Boolean(e.target?.checked) });
  });
  $("notifyModelIssueSwitch")?.addEventListener("change", (e) => {
    setIssueEnabled("model", Boolean(e.target.checked));
  });
  $("notifyOnlyBgSwitch")?.addEventListener("change", (e) => {
    void persistNotifyConfig({ onlyWhenBackground: Boolean(e.target?.checked) });
  });
  $("notifySoundChip")?.addEventListener("click", () => {
    void persistNotifyConfig({ sound: !state.notifyPrefs.sound });
  });
  $("notifyVibrateChip")?.addEventListener("click", () => {
    void persistNotifyConfig({ vibrate: !state.notifyPrefs.vibrate });
  });
  $("notifyWebhookSwitch")?.addEventListener("change", (e) => {
    const enabled = Boolean(e.target?.checked);
    const url = String($("notifyWebhookUrlInput")?.value || state.notifyPrefs.webhook?.url || "").trim();
    if (enabled && !url) {
      e.target.checked = false;
      showToast("请先填写远程推送地址 URL", 2600);
      $("notifyWebhookUrlInput")?.focus();
      return;
    }
    void persistNotifyConfig({ webhook: { enabled, url } });
  });
  $("notifyWebhookPresetRow")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-wh-preset]");
    if (!btn) return;
    const preset = btn.dataset.whPreset || "custom";
    state.notifyPrefs.webhook = { ...(state.notifyPrefs.webhook || {}), preset };
    renderNotifyWebhookMeta();
  });
  $("notifyWebhookSaveBtn")?.addEventListener("click", async () => {
    const url = String($("notifyWebhookUrlInput")?.value || "").trim();
    const secret = String($("notifyWebhookSecretInput")?.value || "").trim();
    const enabled = Boolean($("notifyWebhookSwitch")?.checked && url);
    if (enabled && !/^https?:\/\//i.test(url)) {
      showToast("请输入有效的 http:// 或 https:// 地址", 2800);
      return;
    }
    const ok = await persistNotifyConfig({
      webhook: {
        enabled,
        preset: state.notifyPrefs.webhook?.preset || "custom",
        url,
        ...(secret ? { secret } : {}),
      },
    });
    if (ok) {
      if ($("notifyWebhookSecretInput")) $("notifyWebhookSecretInput").value = "";
      showToast(state.notifyServerSupported ? "推送配置已保存" : "已暂存本地（电脑端重启服务后生效）");
    }
  });
  $("notifyWebhookTestBtn")?.addEventListener("click", async () => {
    const url = String($("notifyWebhookUrlInput")?.value || state.notifyPrefs.webhook?.url || "").trim();
    const secret = String($("notifyWebhookSecretInput")?.value || "").trim();
    if (!url || !/^https?:\/\//i.test(url)) {
      showToast("请先填写有效的远程推送 URL", 2600);
      return;
    }
    if (!state.notifyServerSupported) {
      showToast("需先在电脑端重启 Cantor 服务后才能发送远程推送", 3200);
      return;
    }
    const btn = $("notifyWebhookTestBtn");
    btn.disabled = true;
    btn.textContent = "推送中…";
    try {
      const res = await apiPost("/api/notifications/test", {
        testWebhook: true,
        webhook: {
          enabled: true,
          preset: state.notifyPrefs.webhook?.preset || "custom",
          url,
          ...(secret ? { secret } : {}),
        },
      });
      state.notifyLastWebhookStatus = res?.webhookResult || null;
      renderNotifyWebhookMeta();
      if (res?.webhookResult?.ok) {
        showToast("远程测试推送已发送成功");
      } else {
        showToast(`远程推送失败：${res?.webhookResult?.detail || "请检查地址"}`, 3400);
      }
    } catch (err) {
      showToast(`远程推送失败：${err.message}`, 3200);
    } finally {
      btn.disabled = false;
      btn.textContent = "测试远程推送";
    }
  });
  // Local tests use the system channel only and never create inbox entries.
  function testSystemNotice(title, body, threadId) {
    const permission = getDeviceNotificationPermission();
    if (permission !== "granted") {
      showToast(permission === "in-app" ? "当前环境不支持系统通知" : "请先开启系统通知权限");
      return;
    }
    if (!dispatchSystemNotification({ kind: "test", severity: "urgent", title, body, threadId })) {
      showToast("系统通知暂不可用");
    }
  }
  const dotTest = $("notifyDotTestBtn");
  if (dotTest && hasNativeNotificationBridge()) {
    dotTest.hidden = false;
    dotTest.addEventListener("click", () => {
      testSystemNotice("Cantor · Dot 跳转测试", "点此通知打开 Dot 对话。测试不会发送聊天消息。", "cantor-dot");
    });
  }
  $("notifyTestBtn")?.addEventListener("click", async () => {
    if (getDeviceNotificationPermission() === "prompt") {
      await requestDeviceNotificationPermission();
    }
    testSystemNotice("Cantor 通知测试", "收到这条消息，说明系统通知已开启。", state.activeThreadId || "");
  });
  $("notifyClearRecentBtn")?.addEventListener("click", () => {
    clearedThrough = Math.max(clearedThrough, ...state.recentNotices.map(n => Number(n.createdAtMs) || 0));
    state.recentNotices = [];
    unreadNotices.clear();
    saveNoticeFlags();
    saveRecentNoticesLocal();
    renderNotifyTrigger();
    renderNotifyRecentList();
  });
  $("notifyRecentList")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-notice-thread]");
    if (!btn) return;
    const tid = btn.dataset.noticeThread || "";
    const key = btn.dataset.noticeKey;
    const type = noticeType({ dedupeKey: key });
    readNotice(key);
    if (btn.dataset.kind === "attention") return openDotNotice(parseDotNotice(tid) || "");
    if (tid || type !== "model") closeNotifySheet();
    if (tid && state.activeThreadId !== tid) void openThread(tid);
    else if (type === "quota") openQuotaSheet();
    else if (type === "connection") openConnSheet();
  });

  /* 导入微信需求弹层 */
  $("wechatImportBtn")?.addEventListener("click", () => openWechatImportSheet({ preferredTarget: "new" }));
  $("chatWechatImportChip")?.addEventListener("click", () => openWechatImportSheet({ preferredTarget: "chat" }));
  $("newWechatImportBtn")?.addEventListener("click", () => {
    closeNewSheet();
    openWechatImportSheet({ preferredTarget: "new" });
  });
  $("closeWechatImportBtn")?.addEventListener("click", closeWechatImportSheet);
  $("wechatImportBackdrop")?.addEventListener("click", (e) => {
    if (e.target === $("wechatImportBackdrop")) closeWechatImportSheet();
  });
  $("wxSelection")?.addEventListener("click", e => {
    const btn = e.target.closest("[data-wx-selection]");
    if (!btn || wxCaptureRequestId) return;
    state.wxSelection = btn.dataset.wxSelection;
    renderCaptureOptions();
    setWxCaptureStatus("");
  });
  $("wxTargetKeyword")?.addEventListener("input", renderCaptureOptions);
  $("wxCaptureTransferBtn")?.addEventListener("click", () => void triggerPcWeChatCapture());
  $("wxShotToggleChip")?.addEventListener("click", () => {
    void updateWeChatWatchConfig({ captureScreenshots: state.wxConfig?.captureScreenshots === false });
  });
  $("wxInboxList")?.addEventListener("click", (e) => {
    const row = e.target.closest("[data-load-wx-inbox]");
    if (row) void loadWeChatInboxEntry(row.dataset.loadWxInbox);
  });
  $("wxClearInboxBtn")?.addEventListener("click", async () => {
    state.wxInboxItems = [];
    state.wxConfig.unreadCount = 0;
    renderWxInboxList();
    renderWxBadge();
    await apiPost("/api/wechat/inbox/ack", { action: "clear" }).catch(() => {});
  });
  $("wxRawTextInput")?.addEventListener("input", () => { ++wxDraftVersion; renderWxParseMeta(); });
  $("wxFormatChip")?.addEventListener("click", () => {
    state.wxAutoFormat = !state.wxAutoFormat;
    renderWxImportControls();
  });
  $("wxClearBtn")?.addEventListener("click", () => {
    ++wxDraftVersion;
    state.wxPendingAckId = "";
    if ($("wxRawTextInput")) $("wxRawTextInput").value = "";
    clearAttachments("wx");
    state.wxCapturedFiles = [];
    setWxCaptureStatus("");
    renderWxCapturedFiles();
    renderWxParseMeta();
  });
  $("wxAttachStrip")?.addEventListener("click", (e) => {
    const rm = e.target.closest("[data-remove-attach]");
    if (rm) {
      removeAttachment("wx", rm.dataset.removeAttach);
      syncWxMediaFieldVisibility();
    }
  });
  $("wxCapturedFilesList")?.addEventListener("click", (e) => {
    const thumb = e.target.closest("[data-preview-wx-img]");
    if (thumb) {
      const idx = Number(thumb.dataset.previewWxImg);
      const file = state.wxCapturedFiles[idx];
      const fullUrl = resolveWxCapturedPreviewUrl(file, 1600);
      if (fullUrl) openLightbox(fullUrl, fullUrl, file.name || "微信截屏");
      return;
    }
    const rm = e.target.closest("[data-rm-wx-captured]");
    if (!rm) return;
    const idx = Number(rm.dataset.rmWxCaptured);
    if (Number.isInteger(idx) && idx >= 0 && idx < state.wxCapturedFiles.length) {
      state.wxCapturedFiles.splice(idx, 1);
      renderWxCapturedFiles();
    }
  });
  $("wxTargetSeg")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-wx-target]");
    if (!btn) return;
    state.wxTarget = btn.dataset.wxTarget === "chat" && state.activeThreadId ? "chat" : "new";
    state.wxTargetThread = state.wxTarget === "chat" ? state.activeThreadId : "";
    renderWxImportControls();
  });
  $("wxReviewBtn").onclick = openWxReview;
  $("wxReviewBack").onclick = closeWxReview;
  $("wxReviewClose").onclick = closeWechatImportSheet;
  $("wxReviewConfirm").onclick = confirmWxReview;
  $("wxFillDraftBtn")?.addEventListener("click", () => void applyWeChatImport({ autoSend: false }));
  $("wxSubmitBtn")?.addEventListener("click", () => void applyWeChatImport({ autoSend: true }));

  /* 连接与原生扫码桥接 */
  $("connectBtn")?.addEventListener("click", openConnSheet);
  $("closeConnSheetBtn")?.addEventListener("click", closeConnSheet);
  $("connSheetBackdrop")?.addEventListener("click", (e) => {
    if (e.target === $("connSheetBackdrop")) closeConnSheet();
  });
  $("nativeScanBtn")?.addEventListener("click", () => {
    closeConnSheet();
    try { window.HarmonyBridge?.openScanner?.(); } catch {}
  });
  $("nativeLinesBtn")?.addEventListener("click", () => {
    closeConnSheet();
    syncNativeTheme();
    try { window.HarmonyBridge?.openLineManager?.(); } catch {}
  });
  $("connectionNotify").onchange = e => {
    if (!state.notifyPrefs.enabled) {
      e.target.checked = false;
      closeConnSheet();
      showNotifyPage("settings");
      showToast("请先开启手机通知");
    } else setIssueEnabled("connection", e.target.checked);
  };
  for (const event of ["pointerdown", "keydown", "input", "compositionstart", "wheel"]) {
    document.addEventListener(event, retainMobilePage, { capture: true, passive: true });
  }
  window.addEventListener("pageshow", e => { if (e.persisted) deferUiCheck(); });
  window.addEventListener("focus", deferUiCheck);
  window.addEventListener("pagehide", retainMobilePage);

  $("refreshAllBtn")?.addEventListener("click", async () => {
    const btn = $("refreshAllBtn");
    void uiRevision.check(true);
    btn.disabled = true;
    try {
      if (!state.sseConnected) {
        await realtimeControl?.resume();
        return;
      }
      const id = state.activeThreadId;
      const [, message] = await Promise.all([refreshThreads(), refreshQuotas({ force: true })]);
      if (id && state.activeThreadId === id) await loadActiveThread(id);
      showToast(message === "额度已更新" ? "已同步最新状态" : (message || "已完成同步请求"));
    } catch {
      showToast("暂未同步，正在等待连接恢复");
    } finally {
      btn.disabled = false;
      renderConnection();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      deferUiCheck();
      void desktopSessions.poll();
      if (state.showArchived) void readArchivedThreads();
      if (!state.activeThreadId && !showingOpening() && $("homeView") && $("chatView")) {
        $("chatView").hidden = true;
        $("homeView").hidden = false;
      }
      void consumeNativeSharedPayload();
      if (state.notifyServerSupported && state.notifyPrefs.enabled && state.lastNoticePollMs > 0) {
        void apiGet(`/api/notifications/history?since=${state.lastNoticePollMs}&limit=8`)
          .then((res) => {
            const list = Array.isArray(res?.notices) ? res.notices : [];
            if (list.length) {
              mergeRecentNotices(list);
              for (const n of list.slice().reverse()) {
                deliverMobileNotice(n, { via: "catchup" });
              }
            }
          })
          .catch(() => {});
      }
      ensureMobiusLoaderLoop();
      if ($("liveTurnBox")?.querySelector(".agent-cube-canvas")) ensureAgentCubeLoop();
    } else {
      pauseMediaElements(document);
      stopMobiusLoaderLoop();
      stopAgentCubeLoop();
    }
  });

  window.LoomaHandleBackPress = () => {
    if (menu.close()) return true;
    if (sheetNavigation.dismiss()) return true;
    if (!state.activeThreadId && state.showArchived) {
      if (history.state?.archived) history.back();
      else setArchiveView(false);
      return true;
    }
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      exitAnyFullscreen();
      return true;
    }
    if ($("filePreviewModal") && !$("filePreviewModal").hidden) {
      closeFilePreviewModal();
      return true;
    }
    if ($("mediaLightbox") && !$("mediaLightbox").hidden) {
      closeLightbox();
      return true;
    }
    return false;
  };
}

// Read paired-host reminders only in the native shell. Never notify desktop browsers.
function startLocalMobileNotices() {
  if (!hasNativeNotificationBridge()) return;
  const pollAttention = createAlertPoller({
    get:attentionApi.get, ready:()=>state.notifyPrefs.enabled && hasNativeNotificationBridge(),
    deliver:(notice,via)=>deliverMobileNotice(notice,{force:true,via}),
    storage:{getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value)},
  });
  const storageKey = "cantor-mobile-local-seen-v1";
  let seen = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "[]");
    if (Array.isArray(saved)) seen = new Set(saved.slice(-64));
  } catch {}
  let pending = false;
  async function poll() {
    if (pending || !state.notifyPrefs.enabled || !hasNativeNotificationBridge()) return;
    void pollAttention();
    pending = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(connectionBase + "/mobile-local-notices.json", {
        cache: "no-store", signal: controller.signal, redirect: "error",
      });
      if (!res.ok) return;
      const { notices } = await res.json();
      if (!Array.isArray(notices)) return;
      for (const item of notices.slice(0, 10)) {
        if (!item || typeof item.id !== "string" || !item.id || seen.has(item.id) ||
            typeof item.title !== "string" || typeof item.body !== "string") continue;
        if (!state.notifyPrefs.enabled || !hasNativeNotificationBridge()) return;
        const allowed = getDeviceNotificationPermission() === "granted";
        if (!allowed && document.visibilityState !== "visible") continue;
        const notice = { id: item.id, kind: "local_alert", severity: "urgent",
          dedupeKey: "local:" + item.id, title: item.title.slice(0, 64), body: item.body.slice(0, 140) };
        if (!deliverMobileNotice(notice, { force: true, inboxOnly: !allowed })) continue;
        seen.add(item.id);
        try { localStorage.setItem(storageKey, JSON.stringify([...seen].slice(-64))); } catch {}
      }
    } catch {
      // Retry on reconnection or foreground without blocking the conversation.
    } finally {
      clearTimeout(timer);
      pending = false;
    }
  }
  setTimeout(poll, 3000);
  // One timer for both feeds. Foreground and reconnect checks catch up after suspension.
  setInterval(poll, 10000);
  window.addEventListener("online", poll);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void poll();
  });
  return pollAttention;
}

async function boot() {
  initTheme();
  bindEvents();
  window.LoomaImportPendingShare = () => {
    void consumeNativeSharedPayload();
  };
  initNotifications();
  const pollAttention = startLocalMobileNotices();
  const hadCache = hydrateCachedThreads();
  if (!hadCache) ensureMobiusLoaderLoop();
  realtimeControl = bindMobileRealtime({
    document,
    window,
    // Keep the old capability flag until all paired hosts understand notices=2.
    connect: () => new EventSource(connectionBase + "/api/events" + (pollAttention ? "?attention=1&notices=2" : "")),
    backgroundEnabled: () => Boolean(pollAttention && state.notifyPrefs.enabled),
    probe: async () => {
      const probeStart = performance.now();
      const abort = new AbortController();
      const deadline = setTimeout(() => abort.abort(), 3_000);
      try {
        const response = await fetch(connectionBase + "/health?lite=1", { cache: "no-store", signal: abort.signal });
        if (!response.ok) return null;
        const health = await response.json();
        if (health?.ok && health.service === "agent-control") {
          probeDuration = Math.round(performance.now() - probeStart);
          return health;
        }
        return null;
      } finally {
        clearTimeout(deadline);
      }
    },
    bindEvents: listen => bindSseEvents(listen, pollAttention),
    onState: (status) => {
      state.sseConnected = status === "online";
      focusDesk?.refresh();
      if (pollAttention) traceNotice(state.sseConnected ? "online" : "down");
      setConnDot(status);
    },
    onSync: ({ httpOnly = false, restarted = false } = {}) => {
      if (restarted) refreshAfterServerRestart();
      recoverPendingCommands();
      if (httpOnly) {
        // Activity already polls every 1.2 s. Refresh the full view to pick up
        // approvals and history normally supplied by the event stream.
        if (state.activeThreadId && !state.loadingThreadId) scheduleActiveThreadReload(150, { force: true });
        return;
      }
      scheduleRefreshThreads(100);
      void refreshQuotas();
      if (state.activeThreadId) scheduleActiveThreadReload(150, { force: true });
    },
    onOffline: () => {
      deliverMobileNotice({
        kind: "model_issue",
        severity: "urgent",
        title: "电脑端连接暂时中断 · Cantor",
        body: "正在自动重连，如长时间未恢复请检查电脑端服务或切换线路",
        dedupeKey: "host_offline:" + Math.floor(Date.now() / 120_000),
        createdAtMs: Date.now(),
      });
    },
  });
  const initialThread = new URLSearchParams(window.location.search).get("thread");
  if (initialThread) {
    history.replaceState({ view: "chat", threadId: initialThread }, "", connectionBase + "/m?thread=" + encodeURIComponent(initialThread));
  } else {
    history.replaceState({ view: "home" }, "", connectionBase + "/m");
  }
  // Give the visible view the first HTTP slot on high-latency links.
  const visibleView = initialThread ? openThread(initialThread, { pushState: false }) : refreshThreads({ silent: true });
  if (initialThread) void refreshThreads({ silent: true });
  startLiveActivityPolling();
  recoverPendingCommands();
  void consumeNativeSharedPayload();
  void syncWeChatInboxFromServer();
  void refreshQuotas();
  await visibleView;
}

void boot();
