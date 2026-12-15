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

export function groupConversations(threads, { pending, running, archived = false }) {
  const groups = new Map([
    ["waiting", "待回复"], ["running", "运行中"], ["queued", "排队中"],
    ["paused", "未完成"], ["done", "已完成"], ["archive", "已归档"],
  ].map(([key, label]) => [key, { key, label, items: [] }]));
  for (const t of threads) {
    if (Boolean(t.archived) !== archived) continue;
    const last = t.lastTurnStatus || t.turns?.at(-1)?.status;
    const key = archived ? "archive" : pending(t) ? "waiting" : running(t) ? "running"
      : t.queuedCount > 0 ? "queued" : t.followUp ? "waiting"
      : ["failed", "cancelled", "canceled", "interrupted"].includes(last) ? "paused" : "done";
    groups.get(key).items.push(t);
  }
  const visible = [...groups.values()].filter((g) => g.items.length);
  for (const group of visible) {
    group.items.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)
      || (group.key === "waiting" && Number(!!pending(b)) - Number(!!pending(a)))
      || (b.updatedAt || 0) - (a.updatedAt || 0));
  }
  return visible;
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
    edit = { threadId: thread.id, original, busy: false, pinned: !!thread.pinned,
      followUp: !!thread.followUp, note: thread.followUpNote, archived: !!thread.archived };
    composing = false;
    input.value = original;
    form.hidden = get("confirmThreadPanel").hidden = true;
    choices.hidden = false;
    get("threadMenuHeading").textContent = original || "未命名会话";
    cancel.textContent = "关闭";
    get("toggleThreadPin").hidden = get("toggleThreadFollow").hidden = edit.archived;
    get("pinLabel").textContent = edit.pinned ? "取消置顶" : "置顶会话";
    get("followLabel").textContent = edit.followUp ? "取消跟进" : "标为待跟进";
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
  get("toggleThreadPin").addEventListener("click", () => edit && commit("pin", !edit.pinned));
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
