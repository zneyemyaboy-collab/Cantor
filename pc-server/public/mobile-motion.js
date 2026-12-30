// Navigation owns state, focus and history. These effects follow it and never
// gate a request or a click. Only a departing surface may outlive its route.
const ease = "cubic-bezier(.2,.78,.18,1)";
const settle = "cubic-bezier(.18,.88,.24,1.055)";
const retreat = "cubic-bezier(.32,.04,.28,1)";
const x = amount => "translate3d(" + amount + ",0,0)";
const y = amount => "translate3d(0," + amount + ",0)";
const rest = { transform: "none", opacity: 1 };

export function bindMobileMotion() {
  const get = id => document.getElementById(id);
  const home = get("homeView"), chat = get("chatView");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const enabled = () => document.documentElement.dataset.motion!=="reduce" && !reduced.matches && !document.hidden && !!Element.prototype.animate;
  const effects = new Map();
  const stop = node => effects.get(node)?.();
  const current = (node, fallback) => {
    if (!effects.has(node)) return fallback;
    const { transform, opacity } = getComputedStyle(node);
    return { transform, opacity };
  };

  function play(node, frames, duration, easing = ease, done) {
    stop(node);
    if (!enabled()) return done?.();
    let animation;
    try {
      animation = node.animate(frames, { duration, easing, fill: "both" });
    } catch {
      return done?.();
    }
    function finish() {
      if (effects.get(node) !== finish) return;
      effects.delete(node);
      animation.onfinish = animation.oncancel = null;
      animation.cancel();
      done?.();
    }
    effects.set(node, finish);
    animation.onfinish = animation.oncancel = finish;
  }

  // No screenshots, duplicate IDs or cloned transcripts. The actual layer is
  // already hidden to the router. Keep only its pixels until the exit ends.
  function leave(node, surface, frames, duration, curve = retreat, cleanup) {
    stop(node);
    node.dataset.motionOut = "";
    node.inert = true;
    play(surface, frames, duration, curve, () => {
      delete node.dataset.motionOut;
      node.inert = false;
      cleanup?.();
    });
  }

  function prepareView(push) {
    const from = push ? home : chat;
    const to = push ? chat : home;
    const animate = !from.hidden && to.hidden && enabled();
    const front = { transform: x("100%"), opacity: 1 };
    const behind = { transform: x("-14%"), opacity: .76 };
    const start = animate && current(from, rest);
    const incoming = animate && current(to, push ? front : behind);
    stop(from);
    stop(to);
    if (!animate) return null;
    const duration = push ? 330 : 255;
    const curve = push ? ease : retreat;
    return clearStream => {
      leave(from, from, [start, push ? behind : front], duration, curve, clearStream);
      play(to, [incoming, rest], duration, curve);
    };
  }

  function shift(node, direction, distance = 22) {
    if (!enabled() || node.closest("[hidden]")) return;
    play(node, [{ transform: x(direction * distance + "px"), opacity: .42 }, rest], 225);
  }

  function tab(button) {
    const bar = button.parentElement;
    const old = bar.querySelector(".is-active");
    if (!enabled() || !old || button === old) return;
    const delta = old.offsetLeft + old.offsetWidth / 2 - button.offsetLeft - button.offsetWidth / 2;
    // Animate just the ink, keeping the tap targets stationary.
    const ink = get("filterInk");
    const origin = button.offsetLeft + button.offsetWidth / 2 - ink.offsetWidth / 2;
    const start = current(ink, { transform: x(origin + delta + "px") });
    stop(ink);
    ink.style.transform = x(origin + "px");
    bar.classList.add("sliding");
    play(ink, [start, { transform: x(origin + "px") }], 260, settle, () => bar.classList.remove("sliding"));
    shift(get("threadListRoot"), -Math.sign(delta), 15);
  }

  function unfold(heading) {
    if (!enabled()) return;
    const section = heading.closest("section");
    const arrow = heading.querySelector(":scope > .ic:last-child");
    const open = heading.getAttribute("aria-expanded") === "true";
    if (arrow) play(arrow, [{ rotate: open ? "-80deg" : "80deg" }, { rotate: "0deg" }], 210);
    const body = open ? section.querySelector(".group-card") : section.nextElementSibling;
    if (body) play(body, [{ transform: y(open ? "-8px" : "7px"), opacity: open ? .35 : .8 }, rest], 200);
  }

  // Observe fixed navigation roots only. Live messages, input, task progress
  // and list refreshes never trigger a transition or a walk of their DOM.
  const notify = get("notifySheetBackdrop");
  const sections = ["noticeInbox", "noticeSettings", "attentionPage", "notifyWebhookDetails"].map(get);
  const depth = [0, 1, 1, 2];
  const sectionIndex = () => sections.findIndex(node => !node.hidden);
  let notice = sectionIndex();
  const visible = node => node.tagName === "DIALOG" ? node.open : !node.hidden;
  const layers = document.querySelectorAll(".sheet-backdrop, #threadDialog, #filePreviewModal, #mediaLightbox, #dotPage, #homeSearch");
  const shown = new Set(Array.from(layers).filter(visible));
  const picker = get("pickerSheetBackdrop");
  const floating = () => picker.classList.contains("is-effort");
  let isPopover = floating();
  let drag;

  function layer(node, opening, popover, replacing) {
    const panel = node.querySelector(":scope > .sheet-panel");
    const full = node.classList.contains("full-page");
    const sheet = panel && !full && !popover;
    const newDraft = node.id === "newSheetBackdrop";
    if (newDraft) {
      const fromChat = node.dataset.fromOpening === "true";
      delete node.dataset.fromOpening;
      if (!opening && fromChat) { stop(panel); return; }
    }
    const pageEdge = newDraft ? y("14px") : x("100%");
    const away = { transform: full ? pageEdge : y("100%"), ...(newDraft ? { opacity: 0 } : {}) };
    // Sampling an interrupted transition must happen before display:none
    // discards its transform. This flag lives inside the observer microtask.
    const surface = sheet || full ? panel : node;
    if (!opening && effects.has(surface)) node.dataset.motionOut = "";
    const start = current(surface, opening ? away : { transform: "none" });
    stop(node);
    if (panel) stop(panel);
    delete node.dataset.motionOut;
    if (drag?.node === node) {
      if (sheet) start.transform = panel.style.transform || "none";
      resetDrag();
    }
    if (!enabled() || node.parentElement.closest("[hidden]")) return;
    if (opening) {
      if (full || sheet) {
        play(surface, [start, newDraft ? rest : { transform: "none" }], newDraft ? 175 : full ? 315 : 300);
      } else if (popover) {
        play(panel, [{ transform: y("6px"), opacity: .2 }, rest], 170, settle);
      } else if (node.id === "homeSearch") {
        play(node, [{ transform: y("-8px"), opacity: .2 }, rest], 175);
      } else {
        play(node, [{ transform: "scale(.97)", opacity: 0 }, rest], 190);
      }
      return;
    }
    // Native dialogs, disposed popovers and cleared/sensitive content go away
    // immediately. Don't show the next picker's layout or a blank review.
    if (replacing || popover || !panel || node.tagName === "DIALOG" ||
        ["approvalSheet", "wxReview", "focusSheet"].includes(node.id)) return;
    if (newDraft && !get("chatView").hidden) return;
    leave(node, surface, [start, away], newDraft ? 145 : full ? 245 : 195);
  }

  const observer = new MutationObserver(records => {
    const changed = new Set(records.map(record => record.target));
    const withinNotify = shown.has(notify) && visible(notify);
    const next = sectionIndex();
    if (next !== notice && next >= 0 && withinNotify) {
      shift(sections[next], depth[next] > depth[notice] ? 1 : -1, 32);
    }
    notice = next;
    // Opening a page from a menu should never slide the old menu across it.
    const replacing = [...changed].some(node =>
      !sections.includes(node) && !shown.has(node) && visible(node) && node.id !== "homeSearch");
    for (const node of changed) {
      if (sections.includes(node)) continue;
      const open = visible(node);
      const wasPopover = node === picker && isPopover;
      if (node === picker) isPopover = floating();
      if (open === shown.has(node) && !(node === picker && open && wasPopover !== isPopover)) continue;
      if (open) shown.add(node);
      else shown.delete(node);
      layer(node, open, open ? node === picker && isPopover : wasPopover, replacing);
    }
  });
  for (const node of [...layers, ...sections]) {
    observer.observe(node, { attributes: true, attributeFilter: node.tagName === "DIALOG" ? ["open"] : ["hidden"] });
  }

  // The grip/title is the only drag surface. Keep content scrolling, horizontal
  // galleries, sliders, input selection and the system's edge gesture native.
  function resetDrag() {
    const { panel, node, grip, id } = drag;
    drag = null;
    panel.style.removeProperty("transform");
    node.style.removeProperty("--veil");
    if (grip.hasPointerCapture?.(id)) grip.releasePointerCapture(id);
  }

  document.addEventListener("pointerdown", event => {
    if (drag || !event.isPrimary || event.button !== 0 || !enabled()) return;
    const grip = event.target.closest(".sheet-handle, .sheet-head");
    if (!grip || event.target.closest("button, a, input, textarea, select, [role=button]")) return;
    const panel = grip.closest(".sheet-panel");
    const node = panel?.parentElement;
    if (!node || !shown.has(node) || node.classList.contains("full-page")) return;
    const close = panel.querySelector(".sheet-head > button");
    if (!close || close.disabled) return;
    try { grip.setPointerCapture(event.pointerId); } catch { return; }
    const offset = effects.has(panel)
      ? Math.max(0, panel.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom) : 0;
    stop(panel);
    stop(node);
    if (offset) panel.style.transform = y(offset + "px");
    drag = { node, panel, grip, close, id: event.pointerId, height: panel.offsetHeight, offset,
      base: event.clientY, last: event.clientY, time: event.timeStamp, velocity: 0, dy: 0 };
  });
  document.addEventListener("pointermove", event => {
    if (!drag || event.pointerId !== drag.id) return;
    const { node, panel, height } = drag;
    const dy = Math.min(Math.max(0, height - drag.offset), Math.max(0, event.clientY - drag.base));
    drag.velocity = (event.clientY - drag.last) / Math.max(1, event.timeStamp - drag.time);
    drag.last = event.clientY;
    drag.time = event.timeStamp;
    drag.dy = dy;
    panel.style.transform = y(dy + drag.offset + "px");
    node.style.setProperty("--veil", String(1 - Math.min(.55, dy / height * .8)));
  }, { passive: true });
  function release(event) {
    if (!drag || event.pointerId !== drag.id) return;
    const { node, panel, close, height, dy, time, velocity } = drag;
    const flick = dy > 26 && velocity > .65 && event.timeStamp - time < 90;
    if (event.type === "pointerup" && (flick || dy > Math.min(116, height * .28)) && visible(node)) {
      close.click();
      if (!visible(node)) return; // Continue the exit from the final drag position.
    }
    const transform = panel.style.transform;
    resetDrag();
    if (transform && visible(node)) {
      play(panel, [{ transform }, { transform: "none" }], 265, settle);
    }
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    document.addEventListener(type, release);
  }

  function finishAll() {
    if (drag) resetDrag();
    for (const finish of [...effects.values()]) finish();
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) finishAll(); });
  window.addEventListener("pagehide", finishAll);
  reduced.addEventListener?.("change", finishAll);
  if (Element.prototype.animate) document.documentElement.dataset.mobileMotion = "";
  return { prepareView, tab, shift, unfold };
}
