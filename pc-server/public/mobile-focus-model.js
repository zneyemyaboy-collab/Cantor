import { isFollowing } from "./thread-follow.js?v=e6d5a71fcc20";
// The focus view only projects existing conversations. A read receipt is not acceptance.
const ended = new Set(["failed", "cancelled", "canceled", "interrupted"]);
export function millis(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 1e11 ? n * 1000 : n;
}

export function plain(text, max = 140) {
  return String(text || "").replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/(?:^|\s)#{1,6}\s/g, " ")
    .replace(/(\*\*|__|~~~|`+)/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}

export function titleOf(t) {
  return String(t?.name || t?.title || "").trim() || "未命名会话";
}

export function requestSummary(r) {
  if (!r) return "打开会话核对最新请求";
  return plain(r.questions?.[0]?.question || r.questions?.[0]?.header || r.title || r.reason ||
    (r.kind === "userInput" ? "需要你的回答" : "需要你授权"), 180);
}

export function fingerprint(t) {
  // Keep this stable as relative times, live phases, and preview hydration change.
  return [millis(t.updatedAt), t.lastTurnId || t.turns?.at(-1)?.id || ""].join("/");
}

export function classify(t, { requests = [], running = false, accepted = "", receipt, review, now = Date.now() } = {}) {
  const pending = Math.max(requests.length, Number(t.pendingCount) || 0, Number(t.blockingPendingCount) || 0);
  const blocked = requests.some(r => r.isBlocking !== false) || Number(t.blockingPendingCount) > 0 ||
    (pending > requests.length && t.blockingPendingCount == null);
  const following = isFollowing(t);
  const failed = !running && (ended.has(t.lastTurnStatus) || !!t.lastError);
  const fresh = millis(t.updatedAt);
  const reviewCurrent = review && (review.active || (review.updatedAt >= fresh - 1000 && !running));
  const waiting = reviewCurrent && review.active;
  const manual = reviewCurrent && review.status === "needs_owner";
  const done = receipt?.kind === "task_completed" && receipt.createdAtMs >= fresh - 2000;
  const handoff = reviewCurrent && review.status === "evidence";
  const version = fingerprint(t);
  const collected = accepted === version && !running && !pending && !failed && !waiting && !manual;
  const recent = fresh > 0 && now - fresh < 86400000;
  let group, status;
  if (blocked) {
    group = "action"; status = "等你决定";
  } else if (failed && !following && recent) {
    group = "action"; status = t.lastError || t.lastTurnStatus === "failed" ? "执行失败" : "已中断";
  } else if (manual) {
    group = "action"; status = "复核需介入";
  } else if (running || waiting || t.queuedCount > 0 || t.goalState?.active) {
    group = "live"; status = running ? (t.desktopLive ? "桌面运行" : "进行中")
      : waiting ? (review.status === "checking" ? "独立复核中" : "监督中")
      : t.queuedCount > 0 ? "已排队" : "目标进行中";
  } else if (pending || following || failed) {
    group = "later"; status = pending ? "可稍后回答" : failed ? "之前未完成" : "待跟进";
  } else if (!collected && (handoff || done || recent || t.lastTurnStatus === "completed")) {
    group = "result"; status = handoff ? "复核有依据" : "待查看";
  } else {
    group = "rest"; status = collected ? "已收下" : "近期会话";
  }
  return { t, id: t.id, group, status, following, blocked, pending, running, requests, version,
    optional: !blocked && pending > 0, recent, failed, collected, review: reviewCurrent ? review : null };
}

export function focusRows({ threads = [], requests = [], notices = [], reviews = [], accepted, live, now = Date.now() }) {
  const byThread = new Map();
  const lists = new Map();
  for (const r of requests) {
    if (!r?.threadId) continue;
    if (!lists.has(r.threadId)) lists.set(r.threadId, []);
    lists.get(r.threadId).push(r);
  }
  const receipts = new Map();
  for (const r of notices) {
    if (r?.threadId && r.kind === "task_completed" && !receipts.has(r.threadId)) receipts.set(r.threadId, r);
  }
  for (const t of threads) if (t?.id && !t.archived) byThread.set(t.id, t);
  // An approval may arrive before its thread or outside the mobile list window.
  for (const id of lists.keys()) if (!byThread.has(id)) {
    byThread.set(id, { id, provider: id.split(":")[0], name: "列表外的会话", partial: true });
  }
  const checks = new Map(reviews.map(r => [r.threadId, r]));
  for (const r of reviews) if ((r.active || r.status === "needs_owner") && !byThread.has(r.threadId)) {
    byThread.set(r.threadId, { id: r.threadId, provider: r.threadId.split(":")[0], name: r.title, partial: true });
  }
  const rows = [...byThread.values()].map(t => classify(t, {
    requests: lists.get(t.id), running: live ? live(t) : !!t.live, accepted: accepted?.(t.id),
    receipt: receipts.get(t.id), review: checks.get(t.id), now,
  }));
  const rank = row => row.blocked ? 0 : ({ action: 1, live: 2, result: 3, later: 4, rest: 5 })[row.group];
  return rows.sort((a, b) => rank(a) - rank(b) || Number(b.following) - Number(a.following)
    || millis(b.t.updatedAt) - millis(a.t.updatedAt));
}

// Once a row is being read, a background refresh must not send it to the bottom.
export function stableRows(rows, order) {
  const index = new Map(order.map((id, i) => [id, i]));
  return rows.slice().sort((a, b) => (index.get(a.id) ?? Infinity) - (index.get(b.id) ?? Infinity));
}

export function digestDiff(rows, previous) {
  if (!previous) return [];
  const prior = new Map(previous);
  return rows.filter(r => {
    const before = prior.get(r.id);
    if (!before) return r.blocked || r.group === "live" || r.recent;
    return before !== digestKey(r);
  });
}

function digestKey(row) {
  return [row.version, row.group, row.pending, row.t.queuedCount || 0, row.review?.status || "",
    row.requests.map(r => r.requestVersion || r.id).join(",")].join("|");
}

export function digestSnapshot(rows) {
  return rows.map(r => [r.id, digestKey(r)]);
}

export function shouldQuiet(notice, policy, requests) {
  if (!policy || policy === "all" || !notice?.threadId || notice.severity === "urgent" && notice.kind !== "approval_required") return false;
  if (notice.kind === "task_completed") return true;
  if (notice.kind !== "approval_required" || policy !== "focus" || !notice.requestId) return false;
  // Never guess from prose. Only an exact, explicitly optional follow-up can be batched.
  const r = requests.find(x => x.threadId === notice.threadId && x.id === notice.requestId);
  return r?.isBlocking === false && r.kind === "userInput";
}

export function turnSummary(data) {
  const thread = data?.thread || data;
  const turn = thread?.turns?.at(-1);
  const items = Array.isArray(turn?.items) ? turn.items : [];
  const messages = items.filter(it => it?.type === "agentMessage" && typeof it.text === "string");
  const last = messages.at(-1)?.text || turn?.lastAgentMessage || "";
  const ask = items.filter(it => it?.type === "userMessage").flatMap(it =>
    Array.isArray(it.content) ? it.content.filter(p => p?.type === "text").map(p => p.text) : [it.text]);
  return { last, ask: ask.filter(Boolean).join("\n"), turnId: turn?.id || "", status: turn?.status || "",
    outputs: messages.slice(-3).map(item => item.text).join("\n").slice(-16000) };
}

export function suggestedCriteria(text, existing = []) {
  const seen = new Set(existing.map(x => x.text || x));
  return [...new Set(String(text || "").split(/[\n。；]+/).map(line => line.replace(/^\s*(?:[-*•]|\d+[.、])\s*/, "").trim())
    .filter(line => line.length >= 4 && line.length <= 120 && /必须|务必|不要|避免|禁止|保留|不能|不许|检查|验证|确保|不超过|至少|需要|请用|严禁|仅限|只能/.test(line)
      && !seen.has(line)))].slice(0, 4);
}

export function withCriteria(text, criteria) {
  const items = criteria.map(x => String(x.text || x).trim()).filter(Boolean);
  return String(text).trim() + (items.length ? "\n\n【本项目验收要求】\n" +
    items.map((t, i) => (i + 1) + ". " + t).join("\n") +
    "\n请逐条核验并提供实际依据，不能验证的部分明确列出。发现要求冲突先说明，不擅自变更范围。" : "");
}

export const selfCheckText = "请对原任务做一次独立步骤的自检。对照最初目标和后续补充，检查已完成项、遗漏和风险，给出实际测试或可查看的成果依据。只检查和汇报，不修改文件或扩大授权。未达标项请说明下一步，涉及取舍请留给我决定。";

// Split only explicit boundaries. Never guess between similar names/accounts.
export function parseDispatch(text, threads) {
  return String(text || "").split(/\r?\n|[。；，,;]\s*(?=(?:然后|再)?(?:让|叫|请)\s*[^，,。；;\n])/)
    .map(x => x.trim()).filter(Boolean).map(line => {
    const clean = line.replace(/^(?:然后|再)?(?:让|叫|请)\s*/, "");
    const parts = /^(.{1,120}?)\s*[:：]\s*(.*)$/.exec(clean);
    const names = threads.flatMap(t => [titleOf(t), t.provider]).filter(Boolean).sort((a,b)=>b.length-a.length);
    const prefix = clean !== line && names.find(n => clean.toLowerCase().startsWith(n.toLowerCase()));
    const name = parts?.[1].trim() || prefix || "";
    const key = name.toLowerCase();
    const exact = threads.filter(t => titleOf(t).toLowerCase() === key);
    const matches = exact.length ? exact : key ? threads.filter(t =>
      titleOf(t).toLowerCase().includes(key) || t.provider === key) : [];
    const content = parts ? parts[2].trim() : prefix ? clean.slice(prefix.length).trim() : line;
    return { id: matches.length === 1 ? matches[0].id : "", name, text: content };
  });
}
