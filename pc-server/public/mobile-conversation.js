import { compareFollowOrder, isFollowing } from "./thread-follow.js?v=e6d5a71fcc20";
// Copy the message source, not the rendered tools, media controls or status text.
// HTTP on a LAN and some embedded browsers do not provide the Clipboard API.
export async function copyMobileText(text, nav = navigator, doc = document) {
  if (!text) throw new Error("没有可复制的文字");
  try {
    if (nav.clipboard?.writeText) {
      await nav.clipboard.writeText(text);
      return;
    }
  } catch { /* A WebView can expose the API but reject writes. */ }

  const focus = doc.activeElement;
  const selection = doc.getSelection?.();
  const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
  const caret = typeof focus?.selectionStart === "number"
    ? [focus.selectionStart, focus.selectionEnd, focus.selectionDirection] : null;
  const field = doc.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.tabIndex = -1;
  field.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;padding:0;opacity:0;pointer-events:none;font-size:16px";
  doc.body.appendChild(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    field.setSelectionRange(0, field.value.length);
    if (!doc.execCommand?.("copy")) throw new Error("剪贴板不可用");
  } finally {
    field.remove();
    if (focus?.isConnected) focus.focus({ preventScroll: true });
    if (caret) focus.setSelectionRange(...caret);
    else if (range) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }
}

// Protect only reads already in flight when a rename arrived. Later reads
// remain authoritative (including desktop edits made while disconnected).
export function createThreadTitles() {
  let version = 0;
  const changes = new Map();
  function apply(thread, since) {
    const change = changes.get(thread?.id);
    if (!change || change.version <= since) return false;
    thread.name = change.name;
    thread.title = change.name;
    return true;
  }
  function record(threadId, name) {
    if (!threadId || typeof name !== "string" || !name.trim()) return false;
    changes.delete(threadId);
    changes.set(threadId, { name, version: ++version });
    if (changes.size > 128) changes.delete(changes.keys().next().value);
    return true;
  }
  const changed = (id, since) => changes.get(id)?.version > since;
  return { record, apply, changed, version: () => version };
}

export function validateTitle(text) {
  const name = text.replace(/[\r\n]+/g, " ").trim();
  const error = !name ? "请输入会话名称" : name.length > 200 ? "会话名称不能超过 200 字" : "";
  return { name, error };
}

// Antigravity can run the Codex CLI on its own behalf. Codex calls these
// ordinary exec sessions even though their cwd is the parent's scratch folder.
export function isAntigravityExec(t) {
  return t?.provider === "codex" && t.source === "exec"
    && /(?:^|\/)\.gemini\/antigravity\/brain\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\/scratch\/?$/i
       .test(String(t.cwd || "").replaceAll("\\", "/"));
}

export function damagedExecInput(t) {
  if (!isAntigravityExec(t)) return "";
  const text = String(t.firstUserText || t.preview || "").trim();
  return text.length >= 48 && /\?{5}/.test(text)
    && (text.match(/\?/g) || []).length >= text.length * .12 && /^[\x00-\x7f]+$/.test(text) ? text : "";
}

// Display only. Never change a transcript or submit the recovered text as a turn.
// Only consider named prompts in the opened helper's own working directory.
export async function recoverExecInput(thread, readMeta) {
  const damaged = damagedExecInput(thread);
  if (!damaged || !thread.firstUserText || !thread.id ||
      (damaged.match(/[a-zA-Z0-9]{3,}/g) || []).length < 3) return "";
  const directory = thread.cwd.replace(/[\\/]+$/, "");
  const listing = await readMeta(directory);
  if (listing?.threadId !== thread.id || !listing.isDirectory || listing.truncated ||
      !Array.isArray(listing.entries)) return "";
  const matches = listing.entries.filter(e => e?.kind === "file"
    && /^codex(?:[_-][a-z\d]+)*[_-]prompt\.txt$/i.test(e.name));
  if (!matches.length || matches.length > 6) return "";
  const normalize = value => value.trim().replace(/\r\n?/g, "\n");
  const target = normalize(damaged);
  const started = Number(thread.createdAt);
  const created = started > 1e12 ? started : started * 1000;
  const possible = matches.filter(entry => entry.size >= target.length && entry.size <= 256 * 1024);
  const candidates = await Promise.all(possible.map(async entry => {
    const file = await readMeta(directory + (directory.includes("\\") ? "\\" : "/") + entry.name);
    if (file?.threadId !== thread.id || file.name !== entry.name || file.isDirectory ||
        file.truncated || file.size !== entry.size || typeof file.content !== "string" ||
        (created && file.mtimeMs > created + 1000)) return "";
    const text = normalize(file.content);
    if (!/[^\x00-\x7f]/.test(text)) return "";
    return text.replace(/[^\x00-\x7f]/g, "?") === target ||
      text.replace(/[^\x00-\x7f]/gu, "?") === target ? text : "";
  }));
  const verified = [...new Set(candidates.filter(Boolean))];
  return verified.length === 1 ? verified[0] : "";
}

// Inbox visibility is independent of history and of permission to open a
// conversation from its parent. Some older PCs omit native delegation fields.
export function isHomeConversation(t) {
  if (!t?.id || t.internal === true || t.isSubagent === true || t.isSubAgent === true) return false;
  const source = t.source;
  const tags = [t.threadSource, t.thread_source, t.origin, source, source?.kind, source?.type];
  if (tags.some(v => typeof v === "string" && /^sub[-_]?agent(?:$|[:_/-])/i.test(v))) return false;
  if (source && typeof source === "object" && Object.keys(source).some(k => /^sub[-_]?agent/i.test(k))) return false;
  if (t.provider === "antigravity" && String(t.parentConversationId || t.parent_conversation_id || "").trim()) return false;
  if (t.provider === "deepseek" && Number(t.delegationDepth ?? t.delegation_depth) > 0) return false;

  const prompt = String(t.firstUserText || t.preview || "").trimStart().slice(0, 180);
  if (/^【Cantor 团队 · [^】]+】按当前角色执行，只为本次任务工作。/.test(prompt)) return false;
  if (t.hasFollowUpTurns || isFollowing(t)) return true;
  if (isAntigravityExec(t) && !String(t.name || "").trim()) return false;

  // Non-interactive image helpers can be recorded as ordinary user sessions.
  // Never hide an interactive chat based on its title, cwd, or image content.
  if (t.provider === "codex" && source === "exec") {
    return !/^(?:use (?:only )?(?:the )?(?:built-in )?image[ _-]gen(?:eration)? tool\b|generate one\b.{0,75}\b(?:image|illustration|portrait|widescreen|watercolor|horizontal|landscape)\b)/i.test(prompt);
  }
  // Fallback for pre-delegation-metadata versions of the Harness reader.
  if (t.provider === "deepseek" && t.nativeSource === "dsh" && !t.threadSource && t.delegationDepth == null) {
    return !/^你是(?:一个|一名)?[^，。！？\n]{0,16}子(?:代理|智能体|任务)[，。！：]/u.test(prompt);
  }
  return true;
}

// Automatic archive is a Cantor view, independent of native provider archives.
// Re-evaluate from each thread's own timestamp so a new turn brings it back.
export const idleArchiveMs = 72 * 60 * 60 * 1000;
export function isIdleConversation(t, now, restoredAt = 0) {
  if (!t?.id || t.archived || isFollowing(t) || t.live || t.desktopLive ||
      t.pendingCount > 0 || t.blockingPendingCount > 0 || t.queuedCount > 0 || t.nativeQueuedCount > 0 ||
      /^(running|in_?progress|pending|queued)$/i.test(t.lastTurnStatus || t.turns?.at(-1)?.status || "") ||
      /^(active|running|in_?progress|pending)$/i.test(t.goalState?.status || "")) return false;
  const timestamps = [t.createdAt, t.updatedAt, t.followUpUpdatedAt, t.turns?.at(-1)?.startedAt, t.turns?.at(-1)?.completedAt];
  let last = 0;
  for (const raw of timestamps) {
    const n = Number(raw);
    if (n > 0 && Number.isFinite(n)) last = Math.max(last, n < 1e12 ? n * 1000 : n);
  }
  return last > 0 && now - Math.max(last, restoredAt) >= idleArchiveMs;
}

// An all-workspace archive must not use the limited home feed. The host
// returns a prefix for each limit; grow only when that prefix is full.
export async function readConversationIndex(get, cancelled = () => false) {
  let limit = 768;
  let previous = null;
  for (;;) {
    const page = await get("/api/threads?archived=all&limit=" + limit);
    if (cancelled()) return [];
    if (!Array.isArray(page?.threads)) throw new Error("未能读取会话索引");
    const rows = page.threads;
    if (rows.length < limit) return rows;
    if (previous && previous.length >= rows.length) throw new Error("会话索引读取不完整");
    previous = rows;
    limit *= 2;
  }
}

export function groupConversations(threads, { pending, running, archived = false }) {
  const groups = new Map([
    ["waiting", "待处理"], ["running", "运行中"], ["queued", "排队中"],
    ["follow", "待跟进"], ["paused", "未完成"], ["done", "已完成"], ["archive", "已归档"],
  ].map(([key, label]) => [key, { key, label, items: [] }]));
  for (const t of threads) {
    if (Boolean(t.archived) !== archived) continue;
    const last = t.lastTurnStatus || t.turns?.at(-1)?.status;
    const key = archived ? "archive" : pending(t) ? "waiting" : running(t) ? "running"
      : t.queuedCount > 0 ? "queued" : isFollowing(t) ? "follow"
      : ["failed", "cancelled", "canceled", "interrupted"].includes(last) ? "paused" : "done";
    groups.get(key).items.push(t);
  }
  const visible = [...groups.values()].filter((g) => g.items.length);
  for (const group of visible) {
    group.items.sort(compareFollowOrder);
  }
  return visible;
}

// Use the provider's working directory, not its project label. Two desktop
// folders can have the same name. Windows and POSIX have different casing rules.
function workspacePath(raw) {
  let path = String(raw || "").trim().replace(/\\/g, "/")
    .replace(/^\/\/\?\/UNC\//i, "//").replace(/^\/\/\?\//, "");
  const unc = path.startsWith("//");
  path = path.replace(/\/+/g, "/");
  if (unc) path = "/" + path;
  if (path !== "/" && !/^[a-z]:\/$/i.test(path)) path = path.replace(/\/+$/, "");
  return path;
}

export function workspaceKey(raw) {
  const path = workspacePath(raw);
  return /^(?:[a-z]:\/|\/\/)/i.test(path) ? path.toLowerCase() : path;
}

export function groupByWorkspace(statusGroups, projects = {}) {
  const aliases = new Map(Object.entries(projects || {}).map(([path, data]) =>
    [workspaceKey(path), String(data?.alias || "").trim()]));
  const groups = new Map();
  for (const { key: status, label, items } of statusGroups) {
    for (const thread of items) {
      const path = workspacePath(thread.cwd);
      const key = workspaceKey(path);
      if (!groups.has(key)) {
        const name = aliases.get(key) || path.split("/").pop() || path || "未指定工作区";
        groups.set(key, { key, path, name, rows: [], waiting: 0, running: 0, updated: 0, following: 0 });
      }
      const group = groups.get(key);
      if (status === "waiting" || status === "running") group[status]++;
      if (isFollowing(thread)) group.following++;
      group.updated = Math.max(group.updated, Number(thread.updatedAt) || 0);
      const priority = status === "waiting" ? 0 : status === "running" ? 1 :
        status === "queued" ? 2 : isFollowing(thread) ? 3 : 4;
      group.rows.push({ thread, key: status, label, priority });
    }
  }
  const list = [...groups.values()];
  const byName = new Map();
  for (const group of list) {
    group.rows.sort((a,b) => a.priority - b.priority || compareFollowOrder(a.thread, b.thread));
    const name = group.name.toLowerCase();
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(group);
  }
  // Disambiguate names with the shortest different path suffix.
  for (const matches of byName.values()) {
    if (matches.length < 2) continue;
    for (const g of matches) {
      if (!g.path) continue;
      const parts = g.path.split("/");
      let n = 1;
      while (n < parts.length && matches.some(other => other !== g &&
          other.key.split("/").slice(-n).join("/") === g.key.split("/").slice(-n).join("/"))) n++;
      const suffix = parts.slice(-n).join("/");
      g.name = aliases.get(g.key) && aliases.get(g.key) !== parts.at(-1)
        ? g.name + " · " + suffix : suffix;
    }
  }
  return list.sort((a, b) => Number(!!b.waiting) - Number(!!a.waiting)
    || Number(!!b.running) - Number(!!a.running) || Number(!!b.following) - Number(!!a.following)
    || b.updated - a.updated || a.key.localeCompare(b.key));
}

export function workspaceRows(rows, showAll = false) {
  if (showAll || rows.length <= 5) return rows;
  const remaining = rows.findIndex(row => row.priority >= 4);
  return remaining < 0 ? rows : rows.slice(0, Math.max(5, remaining));
}

export function bindThreadMenu({ get, change, notify, canArchive }) {
  const dialog = get("threadDialog");
  const form = get("renameForm");
  const input = get("renameInput");
  const error = get("renameError");
  const submit = get("saveRename");
  const cancel = get("closeThreadMenu");
  const choices = get("threadChoices");
  const confirm = get("confirmThreadChange");
  let edit = null;
  let composing = false;

  function update(errorText = "") {
    const { name, error: invalid } = validateTitle(input.value);
    error.textContent = errorText || (form.hidden ? "" : invalid);
    error.hidden = !error.textContent;
    input.setAttribute("aria-invalid", String(Boolean(invalid)));
    input.readOnly = cancel.disabled = Boolean(edit?.busy);
    submit.disabled = Boolean(edit?.busy || invalid || name === edit?.original);
    submit.textContent = edit?.busy ? "保存中…" : "保存";
    confirm.disabled = Boolean(edit?.busy);
    choices.inert = Boolean(edit?.busy);
  }
  function fitKeyboard() {
    const viewport = window.visualViewport;
    if (edit && viewport) {
      dialog.style.top = viewport.offsetTop + "px";
      dialog.style.height = viewport.height + "px";
    }
  }
  function open(thread) {
    if (!thread?.id || edit) return;
    const original = String(thread.name || thread.title || "").trim();
    edit = { threadId: thread.id, original, busy: false,
      followUp: isFollowing(thread), note: thread.followUpNote, archived: !!thread.archived };
    composing = false;
    input.value = original;
    form.hidden = get("confirmThreadPanel").hidden = true;
    choices.hidden = false;
    get("threadMenuHeading").textContent = original || "未命名会话";
    cancel.textContent = "关闭";
    get("toggleThreadFollow").hidden = edit.archived;
    get("followLabel").textContent = edit.followUp ? "取消待跟进" : "标为待跟进";
    get("archiveLabel").textContent = edit.archived ? "恢复到会话列表" : "归档会话";
    const blocked = !edit.archived && !canArchive(thread);
    get("toggleThreadArchive").disabled = blocked;
    get("archiveHint").hidden = !blocked;
    get("toggleThreadArchive").classList.toggle("is-restore", edit.archived);
    update();
    // HarmonyOS uses WebView history for the hardware back gesture.
    history.pushState({ ...history.state, modal: "threadMenu" }, "");
    fitKeyboard();
    window.visualViewport?.addEventListener("resize", fitKeyboard);
    window.visualViewport?.addEventListener("scroll", fitKeyboard);
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute("open", "");
  }
  function close(fromHistory = false) {
    if (!edit) return false;
    if (!fromHistory && edit.busy) return true;
    edit = null;
    window.visualViewport?.removeEventListener("resize", fitKeyboard);
    window.visualViewport?.removeEventListener("scroll", fitKeyboard);
    if (dialog.close) dialog.close();
    else dialog.removeAttribute("open");
    if (!fromHistory && history.state?.modal === "threadMenu") history.back();
    return true;
  }
  async function commit(action, value) {
    const current = edit;
    if (!current || current.busy) return;
    current.busy = true;
    update();
    try {
      const message = await change(current.threadId, action, value);
      current.busy = false;
      if (edit === current) {
        close();
        notify(message);
      }
    } catch (err) {
      current.busy = false;
      const message = err?.message || "保存失败，请稍后重试";
      if (edit === current) update(message);
      else notify(message);
    }
  }
  function ask(action, label, detail) {
    edit.confirm = action;
    choices.hidden = true;
    get("confirmThreadPanel").hidden = false;
    get("threadMenuHeading").textContent = label;
    get("confirmThreadText").textContent = detail;
    confirm.textContent = "确认" + label.replace("会话", "");
    cancel.textContent = "取消";
    update();
    cancel.focus({ preventScroll: true });
  }
  cancel.addEventListener("click", () => close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) close(); });
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  get("renameThread").addEventListener("click", () => {
    if (!edit || edit.busy) return;
    choices.hidden = true;
    form.hidden = false;
    get("threadMenuHeading").textContent = "重命名会话";
    cancel.textContent = "取消";
    update();
    input.focus({ preventScroll: true });
    input.select();
  });
  get("toggleThreadFollow").addEventListener("click", () => {
    if (!edit || edit.busy) return;
    if (edit.followUp && edit.note) ask("follow", "取消跟进", "同时移除此会话的跟进备注。");
    else void commit("follow", !edit.followUp);
  });
  get("toggleThreadArchive").addEventListener("click", () => {
    if (!edit || edit.busy) return;
    if (edit.archived) void commit("archive", false);
    else ask("archive", "归档会话", "会话记录将保留，可在首页的「已归档」中恢复。此操作会同步到电脑端。");
  });
  confirm.addEventListener("click", () => edit && commit(edit.confirm, edit.confirm === "archive"));
  input.addEventListener("input", () => update());
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => { composing = false; update(); });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!edit || edit.busy || composing || form.hidden) return;
    const { name, error: invalid } = validateTitle(input.value);
    if (invalid || name === edit.original) return update();
    void commit("name", name);
  });
  return { open, close };
}
