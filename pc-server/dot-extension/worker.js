import { nativeName, validateTarget, isBackground } from "./scope.js";
import { putDotAway } from "./window-control.js";

let active = null, starting = false, problem = "";
const safe = (p, data) => { try { p?.postMessage(data); return true; } catch { return false; } };
const badge = text => chrome.action.setBadgeText({ text }).catch(() => {});

async function stop(b, why = "") {
  if (!b || b !== active) return;
  active = null;
  problem = why;
  clearInterval(b.timer);
  clearTimeout(b.flush);
  clearTimeout(b.hideTimer);
  b.pin = "";
  b.buffer = null;
  safe(b.page, { kind: "end" });
  safe(b.native, { kind: "bye" });
  try { b.page?.disconnect(); } catch {}
  try { b.native?.disconnect(); } catch {}
  void badge("");
  if (b.restoreDiscard) await chrome.tabs.update(b.tabId, { autoDiscardable: true }).catch(() => {});
}
const mobileLive = b => b === active && b.paired && Date.now() < b.liveUntil;
const status = () => active ? {
  bound: true, label: active.label, state: active.state, pin: active.pin, panelVersion: 5,
  permanent: !!active.permanent, revokeFailed: !!active.revokeFailed,
  local: active.local, mobile: mobileLive(active), manual: active.manual,
  pairUntil: active.pairUntil, paired: active.paired, reservedUntil: active.reservedUntil
} : { bound: false, starting, problem, panelVersion: 5 };

async function bindPhone(b) {
  const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(b.url));
  if (active!==b) return;
  const scope=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("");
  b.native.postMessage({kind:"bind",scope});
}

function forward(b, view) {
  if (active !== b || !view || view.kind !== "view") return;
  if (["draft","dialog","attachment","uncertain"].includes(view.state)) b.caution = true;
  if (view.state === "ready") b.caution = false;
  if (b.local && view.state !== "uncertain") view = { ...view, state: "local" };
  else if (b.manual && view.state === "foreground") view = { ...view, state: "manual" };
  b.state = view.state;
  b.lastSeen = Date.now();
  if (b.reserving) return;
  b.buffer = view;
  // A fast state change must not swallow the single pre-click rejection.
  if (view.stage === "rejected" && view.requestId) {
    clearTimeout(b.flush);
    b.flush = b.buffer = null;
    if (!safe(b.native, view)) void stop(b, "host");
    return;
  }
  if (b.flush) return;
  // Limit streaming work on very chatty pages. Never queue a second send.
  b.flush = setTimeout(() => {
    b.flush = null;
    if (active !== b || !b.buffer) return;
    if (!safe(b.native, b.buffer)) void stop(b, "host");
    b.buffer = null;
  }, 150);
}
// The visibility API of a page may disagree with the browser (e.g. during
// inspection). Check Chrome's actual tab and window before each write and click.
async function inspect(b) {
  const at = Date.now();
  const tab = await chrome.tabs.get(b.tabId);
  if (active !== b) return;
  if (!validateTarget(tab) || tab.id !== b.tabId || tab.url !== b.url) throw Error("changed");
  const win = await chrome.windows.get(tab.windowId);
  if (active !== b) return;
  b.windowId = tab.windowId;
  return { at, background: !b.local && isBackground(tab, win) };
}
async function probe(b) {
  try {
    const serial = ++b.probes;
    const proof = await inspect(b);
    if (!proof || serial !== b.probes) return;
    if (proof.background) b.manual = false;
    if (!safe(b.page, { kind: "ping", ...proof })) await stop(b, "changed");
    else if (!proof.background) scheduleHide(b);
  } catch { await stop(b, "changed"); }
}
async function deliver(b, command) {
  try {
    const proof = await inspect(b);
    if (!proof) return;
    if (!b.paired) return void stop(b, "changed");
    if (b.local || command.expires < Date.now()) {
      return forward(b, {kind:"view", state:b.state, requestId:command.requestId,
        stage:"rejected", reason:b.local ? "local" : "timeout"});
    }
    b.approval = proof.background ? { id: command.requestId, until: command.expires } : null;
    if (!safe(b.page, { ...command, ...proof })) await stop(b, "changed");
  } catch { await stop(b, "changed"); }
}
async function verify(b, requestId) {
  const ticket = b.approval;
  if (active !== b || !ticket || !b.paired || ticket.id !== requestId) return;
  b.approval = null;
  try {
    const proof = await inspect(b);
    if (!proof) return;
    if (ticket.until < Date.now() || b.local) proof.background = false;
    if (!safe(b.page, { kind: "verified", requestId, ...proof })) await stop(b, "changed");
  } catch { await stop(b, "changed"); }
}
async function start(tabId, reserving = false) {
  if (active || starting) return;
  starting = true;
  problem = "";
  let b;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!validateTarget(tab) || !tab.active) { problem = "target"; return; }
    const result = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] }, world: "ISOLATED", files: ["page.js"]
    });
    const [main] = result;
    if (result.length !== 1 || main?.frameId !== 0 || !main.documentId || !main.result?.label) {
      problem = main?.result?.error || "layout";
      return;
    }
    const checked = await chrome.tabs.get(tabId);
    if (!validateTarget(checked) || checked.url !== tab.url) { problem = "changed"; return; }
    b = { tabId, url: tab.url, label: main.result.label, state: "unavailable", paired: false,
      pin: "", pairUntil: 0, lastSeen: Date.now(), lastPing: 0, restoreDiscard: false,
      windowId: tab.windowId, probes: 0, approval: null, reserving, reservedUntil: 0,
      liveUntil: 0, local: false, manual: false, hiding: false, caution: false,
      hideTimer: null, moves: [], generation: 0 };
    active = b;
    // The port targets exactly the top-frame document returned by executeScript.
    b.page = chrome.tabs.connect(tabId, { documentId: main.documentId, name: "cantor-dot-v1" });
    b.page.onDisconnect.addListener(() => { void chrome.runtime.lastError; void stop(b, "changed"); });
    b.page.onMessage.addListener(view => {
      if (b !== active) return;
      if (view?.kind === "probe") return void probe(b);
      if (view?.kind === "verify") return void verify(b, view.requestId);
      if (view?.kind === "local" && mobileLive(b) && !b.local) return takeLocal(b);
      forward(b, view);
    });
    b.native = chrome.runtime.connectNative(nativeName);
    b.native.onDisconnect.addListener(() => { void chrome.runtime.lastError; void stop(b, "host"); });
    b.native.onMessage.addListener(msg => {
      if (active !== b) return;
      if (msg?.kind === "closed") return void stop(b, msg.reason === "closed" ? "" : msg.reason);
      if (b.reserving) {
        if (msg?.kind === "reserved" && Number.isSafeInteger(msg.until) && msg.until > Date.now()) {
          b.reservedUntil = msg.until;
          void badge("…");
          void probe(b);
        }
        return;
      }
      if (msg?.kind === "pairing" && !b.paired && /^[0-9]{8}$/.test(msg.pin)) {
        b.pin = msg.pin;
        b.pairUntil = msg.pairUntil;
        void badge("…");
        void probe(b);
      } else if (msg?.kind === "trusted") {
        b.permanent=true;
        void badge("…");
        void probe(b);
      } else if (msg?.kind === "revokeFailed") {
        b.revokeFailed=true;
      } else if (msg?.kind === "paired") {
        b.permanent=msg.permanent===true;
        b.pin = "";
        b.paired = true;
        void badge("ON");
        void probe(b);
      } else if (msg?.kind === "mobile" && b.paired) {
        if (msg.until === 0) {
          b.liveUntil = 0;
          cancelHide(b);
        } else if (Number.isSafeInteger(msg.until) && msg.until > Date.now() && msg.until <= Date.now() + 20000) {
          const entering = !mobileLive(b) || msg.entering === true;
          b.liveUntil = msg.until;
          if (entering) {
            b.manual = false;
            scheduleHide(b, true);
          }
        }
      } else if (msg?.kind === "send" && b.paired) {
        void deliver(b, msg);
      }
    });
    if (reserving) b.native.postMessage({kind:"reserve"});
    else await bindPhone(b);
    if (active!==b) return;
    b.timer = setInterval(() => {
      if (active !== b) return;
      if (b.reservedUntil && Date.now() >= b.reservedUntil) return void stop(b, "expired");
      if (Date.now() - b.lastSeen > 45000) return void stop(b, "lost");
      const interval = b.state === "busy" ? 1000 : mobileLive(b) && !b.local ? 3000 : 12000;
      if (Date.now() - b.lastPing >= interval) {
        b.lastPing = Date.now();
        void probe(b);
      }
    }, 1000);
    if (tab.autoDiscardable === true) {
      b.restoreDiscard = true;
      await chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => { b.restoreDiscard = false; });
    }
  } catch {
    if (b) await stop(b, "host");
    else problem = "layout";
  } finally { starting = false; }
}
async function issueCode(b) {
  if (!b?.reserving || !b.reservedUntil || b !== active) return;
  try {
    const proof = await inspect(b);
    if (!proof || !b.reserving) return;
    if (Date.now() >= b.reservedUntil) return void stop(b, "expired");
    if (Date.now() - b.lastSeen > 45000) return void stop(b, "lost");
    b.reserving = false;
    b.reservedUntil = 0;
    await bindPhone(b);
  } catch { await stop(b, "changed"); }
}
function cancelHide(b) {
  clearTimeout(b.hideTimer);
  b.hideTimer = null;
  b.generation++;
}
function takeLocal(b) {
  if (!b || b !== active || !b.paired) return;
  cancelHide(b);
  b.local = true;
  void badge("PC");
  void probe(b);
}
function scheduleHide(b, entering = false) {
  if (!mobileLive(b) || b.local || b.manual || b.hiding || (!entering && b.caution)) return;
  if (b.hideTimer && !entering) return;
  clearTimeout(b.hideTimer);
  b.hideTimer = setTimeout(() => {
    b.hideTimer = null;
    void putAway(b, true, entering);
  }, entering ? 180 : 450);
}
async function putAway(b, automatic = false, entering = false) {
  if (!b || b !== active || b.hiding) return false;
  const generation = b.generation;
  const valid = () => b === active && b.generation === generation &&
    (!automatic || (mobileLive(b) && !b.local && !b.manual && (entering || !b.caution)));
  if (!valid()) return false;
  b.hiding = true;
  let ok = false;
  try {
    // If a person keeps bringing the window back, yield instead of fighting them.
    b.moves = b.moves.filter(at => Date.now() - at < 12000);
    if (automatic && b.moves.length >= 2) {
      takeLocal(b);
      return false;
    }
    const result = await putDotAway(chrome, b, valid);
    if (result === "changed") { await stop(b, "changed"); return false; }
    if (result === "cancelled") return false;
    if (result === "moved") b.moves.push(Date.now());
    ok = result !== "manual";
    b.manual = !ok;
  } catch { b.manual = true; }
  finally {
    b.hiding = false;
    if (active === b) void probe(b);
  }
  return ok;
}
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.tab || sender.url !== chrome.runtime.getURL("panel.html")) return;
  void (async () => {
    if (msg?.action === "bind" && Number.isInteger(msg.tabId)) await start(msg.tabId);
    if (msg?.action === "reserve" && Number.isInteger(msg.tabId)) await start(msg.tabId, true);
    if (msg?.action === "issue") await issueCode(active);
    if (msg?.action === "disconnect") await stop(active);
    if (msg?.action === "revoke" && active?.permanent) {
      active.revokeFailed=!safe(active.native,{kind:"revoke"});
    }
    if (msg?.action === "local") takeLocal(active);
    if (msg?.action === "return" && active?.paired) {
      active.local = active.manual = false;
      active.moves = [];
      void badge("ON");
      scheduleHide(active, true);
      void probe(active);
    }
    if (msg?.action === "hide" && !await putAway(active)) return respond({ ...status(), warning:true });
    respond(status());
  })().catch(() => respond({ ...status(), warning: true }));
  return true;
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  const b = active;
  if (b && b.tabId === tabId && ((change.url && change.url !== b.url) || change.status === "loading" || change.discarded)) {
    void stop(b, "changed");
  }
});
chrome.tabs.onRemoved.addListener(tabId => { if (active?.tabId === tabId) void stop(active); });
chrome.tabs.onReplaced.addListener((_, tabId) => { if (active?.tabId === tabId) void stop(active, "changed"); });
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  if (active && (active.tabId === tabId || active.windowId === windowId)) void probe(active);
});
chrome.tabs.onAttached.addListener(tabId => { if (active?.tabId === tabId) void probe(active); });
chrome.windows.onFocusChanged.addListener(() => { if (active) void probe(active); });
chrome.windows.onBoundsChanged.addListener(win => { if (active?.windowId === win.id) void probe(active); });
// This browser-scoped shortcut has the same activeTab gesture as the popup.
// It can only hold one visible, eligible Dot. It cannot issue a PIN or send.
chrome.commands?.onCommand.addListener((command, tab) => {
  if (command !== "reserve-current-dot" || active || starting || !tab?.active || !validateTarget(tab)) return;
  void start(tab.id, true);
});
