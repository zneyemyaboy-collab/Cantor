// Injected by a user gesture into the isolated top frame of one selected document.
// No page JS, browser cookies, desktop events, clipboard or cross-tab messaging.
(() => {
  const url = location.href;
  if (window.top !== window || !/^https:\/\/chatgpt\.com\/dots\/[a-f0-9]{64}~[a-f0-9]{32}$/.test(url)) {
    return { error: "target" };
  }
  const one = (root, selector) => {
    const all = root?.querySelectorAll(selector);
    return all?.length === 1 ? all[0] : null;
  };
  const root = one(document, "main.thread-pane");
  const list = one(root, ".messages-scroll[role=group] > .message-list");
  const footer = one(root, ":scope > .conversation-footer");
  const editor = one(footer, '.composer-wrap .ProseMirror[role=textbox][contenteditable=true]');
  const rowSelector = ":scope > article.message-row[data-message-id]";
  const rows = () => Array.from(list.querySelectorAll(rowSelector));
  const id = row => row?.getAttribute("data-message-id");
  const author = row => row?.querySelector("h4")?.textContent.trim();
  const label = document.title.trim();
  const identity = () => location.href === url && document.title.trim() === label && root.isConnected &&
    root.contains(list) && root.contains(footer) && footer.contains(editor) &&
    one(document, "main.thread-pane") === root && one(root, ".messages-scroll[role=group] > .message-list") === list &&
    one(root, ":scope > .conversation-footer") === footer &&
    one(footer, '.composer-wrap .ProseMirror[role=textbox][contenteditable=true]') === editor;
  if (!root || !list || !footer || !editor || !label || label.length > 100 || !identity() ||
      !["消息", "Message"].includes(editor.getAttribute("aria-label")) ||
      !["对话", "Conversation"].includes(list.parentElement.getAttribute("aria-label")) ||
      !rows().some(r => !r.classList.contains("self") && author(r) === label)) return { error: "layout" };

  // Register only one listener. No messaging path is exposed to the website.
  globalThis.__cantorDotStop?.();
  let port, observer, stopped = false, lastWire = "", interaction = 0;
  let turn = null, frozen = false, history = [], draft = null, hiddenAt = 0;
  function acceptProof(command, maxAge) {
    const now = Date.now(), age = now - command.at;
    // The worker, renderer and native process have separate wall clocks.
    // Tolerate only sub-frame skew. Never extend proof validity into the future.
    hiddenAt = command.background === true && Number.isSafeInteger(command.at) &&
      age >= -15 && age <= maxAge ? Math.min(command.at, now) : 0;
  }
  const signal = new AbortController();
  const options = { signal: signal.signal, capture: true };
  const sendButton = () => one(footer, 'button[aria-label="发送"], button[aria-label="Send"]');
  function blocked(allowDraft = false) {
    if (!identity()) return "changed";
    if (!hiddenAt || Date.now() < hiddenAt || Date.now() - hiddenAt > 20000) return "foreground";
    const dialogs = document.querySelectorAll('dialog[open],[aria-modal=true],[role=alertdialog],[role=dialog],[role=menu],[role=listbox]');
    // The app preloads a non-modal panel under a hidden, inert parent. All
    // visible, modal, or ambiguous prompts still suspend the send.
    for (const overlay of dialogs) {
      if (overlay.getAttribute("aria-modal") === "false" && overlay.closest("[hidden][inert]") &&
          !overlay.getClientRects().length) continue;
      return "dialog";
    }
    if (footer.querySelector('img,video,audio,a[href],[data-attachment-id],[data-file-id],[contenteditable=false]') ||
        Array.from(footer.querySelectorAll('input[type=file]')).some(f => f.files?.length)) return "attachment";
    const button = sendButton();
    if (!button || button.closest(".conversation-footer") !== footer ||
        footer.querySelector('[aria-busy=true],button[aria-label*="停止"],button[aria-label*="Stop"]')) return "busy";
    const allow = ["滚动到底部", "添加文件等内容", "听写", "发送", "Send", "Dictate", "Scroll to bottom", "Add files and more"];
    if (Array.from(footer.querySelectorAll("button")).some(b => !allow.includes(b.getAttribute("aria-label")))) return "attachment";
    if (!allowDraft && (editor.textContent !== "" || editor.querySelector("img,svg,[data-type]") ||
        editor.children.length !== 1 || editor.firstElementChild.tagName !== "P" ||
        editor.querySelectorAll("br").length > 1 || footer.innerText.trim() ||
        !(button.disabled || button.getAttribute("aria-disabled") === "true"))) return "draft";
    return null;
  }
  const asText = el => (el.innerText ?? el.textContent ?? "").replace(/\r\n?/g, "\n").trim();
  const equivalent = (a, b) => a.replace(/\s+/g, " ") === b.replace(/\s+/g, " ");
  function bubble(row) {
    const el = one(row, ".message-body .message-surface .message-bubble .message-text");
    if (!el || el.closest("article") !== row || el.closest('[hidden],[aria-hidden=true]')) return "";
    // innerText preserves line breaks but never returns markup or link targets.
    return asText(el).slice(0, 12000);
  }
  function safeMessages() {
    const out = [];
    let length = 0;
    for (let i = history.length - 1; i >= 0 && out.length < 24; i--) {
      if ((length += history[i].text.length) > 40000) break;
      out.unshift(history[i]);
    }
    return out;
  }
  function close() {
    if (stopped) return;
    stopped = true;
    signal.abort();
    observer?.disconnect();
    chrome.runtime.onConnect.removeListener(attach);
    try { port?.disconnect(); } catch {}
    history = [];
    turn = draft = port = null;
    if (globalThis.__cantorDotStop === close) delete globalThis.__cantorDotStop;
  }
  function post(value) {
    if (!port || stopped) return;
    try { port.postMessage(value); } catch { close(); }
  }
  function state() {
    if (frozen) return "uncertain";
    if (draft || turn?.stage === "submitted") return "busy";
    return blocked() || (turn?.stage === "confirmed" || turn?.stage === "replying" ? "busy" : "ready");
  }
  function publish(force = false) {
    if (!identity()) return close();
    const view = { kind: "view", state: state() };
    if (turn) Object.assign(view, { requestId: turn.id, stage: turn.stage, messages: safeMessages(),
      ...(turn.reason ? { reason:turn.reason } : {}) });
    const wire = JSON.stringify(view);
    if (force || wire !== lastWire) {
      lastWire = wire;
      post(view);
    }
  }
  // We know precisely when this extension clicks. An interruption before
  // that point must never be reported as an ambiguous network delivery.
  function rejectDraft(reason) {
    if (!draft || !turn) return;
    draft = null;
    turn.stage = "rejected";
    turn.reason = reason;
    turn.text = "";
    publish(true);
  }
  function uncertain(reason = "afterClick") {
    if (turn) {
      turn.stage = "uncertain";
      turn.reason = reason;
    }
    frozen = true;
    draft = null;
    publish();
  }
  function readTurn() {
    if (!turn || frozen || draft || turn.stage === "rejected") return;
    if (Date.now() - turn.time > 10 * 60000) {
      if (turn.stage !== "answered") uncertain(turn.echo ? "noReply" : "noEcho");
      return;
    }
    const all = rows();
    if (!turn.echo) {
      const anchor = all.findIndex(row => id(row) === turn.anchor);
      if (anchor < 0 || Date.now() - turn.time > 14000) return uncertain("noEcho");
      // Never use a previous copy of the same text as proof of a new send.
      const first = all[anchor + 1];
      if (!first || !first.classList.contains("self")) {
        if (first) uncertain();
        return;
      }
      const text = bubble(first);
      if (!text) return;
      if (!equivalent(text, turn.text) || !id(first) || turn.before.has(id(first))) return uncertain();
      turn.echo = id(first);
      turn.stage = "confirmed";
      history.push({ role: "me", text: turn.text });
      turn.base = history.length;
      turn.text = "";
    }
    let index = all.findIndex(row => id(row) === turn.echo);
    if (index < 0) {
      // A web client can replace the optimistic row with its server ID.
      // Require the same preceding row and the same text. Never search backwards
      // for another copy of a repeated message.
      const anchor = all.findIndex(row => id(row) === turn.anchor);
      if (anchor < 0 || Date.now() - turn.time > 14000) return uncertain("echoChanged");
      const row = all[anchor + 1];
      if (!row) return;
      if (!row.classList.contains("self") || !id(row) || turn.before.has(id(row)) ||
          !equivalent(bubble(row), history[turn.base - 1].text)) return uncertain("echoChanged");
      turn.echo = id(row);
      index = anchor + 1;
    }
    const replies = [];
    for (const row of all.slice(index + 1)) {
      if (row.classList.contains("self") || author(row) !== label || turn.before.has(id(row))) return uncertain("replyChanged");
      const text = bubble(row);
      if (text) replies.push({ role: "dot", text });
    }
    if (!replies.length) return;
    const serialized = JSON.stringify(replies);
    if (serialized !== turn.last) {
      turn.last = serialized;
      turn.updated = Date.now();
      history = [...history.slice(0, turn.base), ...replies];
    }
    // Quiescence is a UI hint only; later edits still replace the same visible reply.
    turn.stage = Date.now() - turn.updated < 2000 ? "replying" : "answered";
  }
  function update(force = false, verified = false) {
    if (stopped || !port) return;
    if (!identity()) return close();
    if (draft) {
      if (interaction !== draft.interaction) return rejectDraft("local");
      if (Date.now() > draft.expires) return rejectDraft("timeout");
      const stop = blocked(true);
      if (stop) return rejectDraft(stop);
      const button = sendButton();
      if (!button.disabled && button.getAttribute("aria-disabled") !== "true") {
        const content = Array.from(editor.children, p => p.textContent).join("\n");
        if (id(rows().at(-1)) !== turn.anchor) return rejectDraft("newRow");
        if (content !== turn.text || !editor.children.length || !button.isConnected ||
            editor.querySelector("img,svg,[data-type]")) return rejectDraft("edited");
        if (!verified) {
          if (!draft.checking) {
            draft.checking = true;
            post({ kind: "verify", requestId: turn.id });
          }
          return publish(force);
        }
        draft = null; // never re-enter or retry the click
        turn.time = Date.now();
        button.click();
      } else if (verified) return rejectDraft("busy");
    }
    readTurn();
    publish(force);
  }
  function send(command) {
    if (!identity()) return close();
    if (!/^[0-9a-f]{32}$/.test(command.requestId) || typeof command.text !== "string" ||
        !command.text.trim() || command.text.length > 4000 || !Number.isSafeInteger(command.expires) ||
        /[\x00-\x08\x0b-\x1f\x7f]/.test(command.text)) return close();
    if (turn?.id === command.requestId) return publish(true);
    const all = rows();
    if (Date.now() > command.expires || state() !== "ready" || !id(all.at(-1))) {
      post({ kind: "view", state: state(), requestId: command.requestId, stage: "rejected",
        reason: Date.now() > command.expires ? "timeout" : blocked() || "preflight", messages: safeMessages() });
      return;
    }
    history = safeMessages();
    turn = { id: command.requestId, text: command.text.trim(), time: Date.now(), before: new Set(all.map(id)),
      anchor: id(all.at(-1)), stage: "submitted" };
    draft = { interaction, expires: command.expires };
    // ProseMirror observes changes to this empty editor. No focus, keyboard or system clipboard.
    const paragraphs = turn.text.split("\n").map(line => {
      const p = document.createElement("p");
      p.append(line ? document.createTextNode(line) : document.createElement("br"));
      return p;
    });
    editor.replaceChildren(...paragraphs);
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: turn.text }));
    update(true);
  }
  function attach(connection) {
    if (port || stopped || connection.name !== "cantor-dot-v1" ||
        connection.sender?.id !== chrome.runtime.id || connection.sender?.tab) return;
    port = connection;
    port.onDisconnect.addListener(close);
    port.onMessage.addListener(command => {
      try {
        if (command?.kind === "send") {
          acceptProof(command, 1500);
          send(command);
        } else if (command?.kind === "ping") {
          acceptProof(command, 5000);
          update(true);
        } else if (command?.kind === "verified" && draft?.checking && turn?.id === command.requestId) {
          acceptProof(command, 1500);
          update(true, true);
        } else if (command?.kind === "end") close();
      } catch { close(); }
    });
    observer = new MutationObserver(() => { try { update(); } catch { close(); } });
    observer.observe(root, { subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: ["disabled", "aria-disabled", "contenteditable", "aria-busy", "data-message-id"] });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true,
      attributeFilter: ["hidden", "inert", "open", "aria-modal", "role"] });
    document.addEventListener("visibilitychange", () => {
      hiddenAt = 0;
      post({ kind: "probe" });
      update();
    }, options);
    for (const type of ["beforeinput", "pointerdown", "keydown", "compositionstart"]) {
      footer.addEventListener(type, event => {
        if (!event.isTrusted) return;
        interaction++;
        post({ kind: "local" });
        if (draft) rejectDraft("local");
      }, options);
    }
    window.addEventListener("pagehide", close, options);
    window.addEventListener("popstate", () => { if (!identity()) close(); }, options);
    update(true);
  }
  chrome.runtime.onConnect.addListener(attach);
  globalThis.__cantorDotStop = close;
  setTimeout(() => { if (!port) close(); }, 15000);
  return { label };
})();
