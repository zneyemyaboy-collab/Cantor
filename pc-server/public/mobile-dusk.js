// Shared controls for the Harmony web surface. No transport or account data here.
// The palette and circular mask live in the page once. Keeping the mask
// still prevents pixel shimmer around a 14 px badge as the band moves.
const satinRing =
  '<g clip-path="url(#cc-satin-window)" stroke="none">' +
  '<g class="cc-spin">' +
  '<circle cx="50" cy="50" r="48" fill="url(#cc-satin-depth)"/>' +
  '<path fill="url(#cc-satin-light)" d="M2 45C7 66 21 76 40 82C11 63 19 27 46 17C65 10 82 17 95 33L95 0H2Z"/>' +
  '<path fill="url(#cc-satin-turn)" d="M2 43C8 75 40 86 63 74C89 61 88 19 57 3L97 1L100 98H1Z"/>' +
  '</g>' +
  '<circle cx="50" cy="50" r="46" fill="url(#cc-satin-glaze)"/>' +
  '</g>';

const paths={
 lightning:'<path d="m13.4 2-10 11.1a1.2 1.2 0 0 0 .9 2H11l-1.1 6a.7.7 0 0 0 1.2.6L20.6 11a1.2 1.2 0 0 0-.9-2H13l1.6-6.3a.7.7 0 0 0-1.2-.7Z"/>',
 undo:'<path d="M3.2 4v5.1h5.2M3.7 9A8.7 8.7 0 1 1 3 14.2"/>',
 infinite:'<path stroke-width="2.1" d="M12 12C8.5 7.8 7.3 7.7 5.9 7.7A4.3 4.3 0 0 0 5.9 16.3C7.8 16.3 9 15.6 12 12S16.3 7.7 18.1 7.7a4.3 4.3 0 0 1 0 8.6c-1.8 0-3.1-.7-6.1-4.3Z"/>',
 shield:'<path d="M12 2.5 20.2 6v5.7c0 4.4-3.1 7.5-8.2 10-5.1-2.5-8.2-5.6-8.2-10V6Z"/><path d="m8.7 11.7 2.2 2.3 4.7-4.6"/>',
 lock:'<rect x="4.5" y="10" width="15" height="11" rx="3"/><path d="M7.5 10V7a4.5 4.5 0 0 1 9 0v3M12 14.5v2.2"/>',
 think:'<path d="M3 15v4m5-8v8m5-12v12m5-16v16" stroke-width="2.7" stroke-linecap="round"/>',
 bolt:'<path d="M14.3 2 3.6 13h7.3L9.4 22l11-12H13Z"/>',
 refresh:'<path d="M20.5 9.5A8.5 8.5 0 0 0 5.2 6.7l-2 2.8M3 4v5.5h5.5m-5 5a8.5 8.5 0 0 0 15.3 2.8l2-2.8M21 20v-5.5h-5.5"/>',
 sound:'<path d="m4.2 9 3.9-.1L13 4.5v15l-4.9-4.4h-4A1.2 1.2 0 0 1 3 14V10a1 1 0 0 1 1.2-1ZM16 8a5.3 5.3 0 0 1 0 8m2.8-10.5a8.6 8.6 0 0 1 0 13"/>',
 vibrate:'<rect x="6.3" y="3.6" width="11.4" height="16.8" rx="2.6"/><path d="M1.8 8.1v7.8M22.2 8.1v7.8M10 17.1h4"/>',
 palette:'<path d="M12.6 2.3A9.8 9.8 0 1 0 12 22c3 .1 3.8-2.1 2.6-3.7-1.4-2-.5-3.5 1.4-3.5h2.1c6.8 0 4.4-12-5.5-12.5Z"/><path d="M6.5 12h.2m1.8-4h.2m4.3-1.3h.2m3.7 2.4h.2" stroke-width="2.8"/>',
 clock:'<circle cx="12" cy="12" r="9.1"/><path d="M12 6.6v5.7l3.6 2.1"/>',
 morev:'<path d="M12 5h.01M12 12h.01M12 19h.01" stroke-width="3.6"/>',
 info:'<circle cx="12" cy="12" r="9.25"/><path d="M12 11v5m0-8h.01" stroke-width="2.2"/>',
 warn:'<path d="m10.1 4.4-8 14.1c-.7 1.2 0 2.5 1.5 2.5h16.8c1.5 0 2.2-1.3 1.5-2.5l-8-14.1a2.2 2.2 0 0 0-3.8 0Z"/><path d="M12 9v4.8m0 3.1h.01" stroke-width="2.2"/>',
 phone:'<rect x="5" y="2" width="14" height="20" rx="3.2"/><path d="M10 18.4h4"/>',
 sunrise:'<path d="M2 17h20m-15.7 0a5.7 5.7 0 0 1 11.4 0M3 8.3l2.1 2.1m13.8 0L21 8.3M12 4v3M6 20.5h12"/>',
 dotsqr:'<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4v4m0-7v.01M14 21v-.01M6.5 6.5h.01m11 0h.01m-11 11h.01"/>',

 back:'<path d="m14.7 5-7 7 7 7"/>',right:'<path d="m9 5.5 6.5 6.5L9 18.5"/>',down:'<path d="m5.5 9 6.5 6.5L18.5 9"/>',arrow:'<path d="M12 20V4m-7 7 7-7 7 7"/>',next:'<path d="M4 12h16m-7-7 7 7-7 7"/>',
 menu:'<path d="M3.5 7.5h17m-17 9H16"/>',more:'<circle cx="4.8" cy="12" r="1.58" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.58" fill="currentColor" stroke="none"/><circle cx="19.2" cy="12" r="1.58" fill="currentColor" stroke="none"/>',
 find:'<circle cx="10.5" cy="10.5" r="7.4"/><path d="m16 16 5 5"/>',plus:'<path d="M12 4.5v15m-7.5-7.5h15"/>',close:'<path d="m5.5 5.5 13 13m-13 0 13-13"/>',
 wait:'<path d="M18 17.5c2.2-.7 3.4-2.4 3.4-4.9v-4c0-3-2-5.2-5.3-5.2H8c-3.4 0-5.5 2-5.5 5.2v4c0 2.9 1.5 4.7 4.5 5.1l-.4 3.6 5-3.5h4.8z"/><path d="M8 10.8h.2m3.7 0h.2m3.7 0h.2" stroke-width="2.6"/>',
 approval:'<path d="M6.7 3.3h10.6a4 4 0 0 1 4 4v6.5a4 4 0 0 1-4 4h-5.5l-5.4 3.4.4-3.4a4 4 0 0 1-4.1-4V7.3a4 4 0 0 1 4-4Z"/><path stroke-width="2.12" d="M12 7v4m0 3h.01"/>',
 repair:'<path d="M20.9 6.8a6.2 6.2 0 0 1-7.8 7.8l-6 6a2.6 2.6 0 0 1-3.7-3.7l6-6a6.2 6.2 0 0 1 7.8-7.8L13 7.3l.7 3 3 .7z"/>',
 halted:'<path d="M8.1 5.5v13m7.8-13v13" stroke-width="3.2"/>',
 inQueue:'<path d="M5 3h14M5 21h14M6.4 3.4v2.5c0 3.2 3.1 4.4 5.6 6.1-2.5 1.7-5.6 2.9-5.6 6.1v2.5M17.6 3.4v2.5c0 3.2-3.1 4.4-5.6 6.1 2.5 1.7 5.6 2.9 5.6 6.1v2.5"/>',
 question:'<circle cx="12" cy="12" r="9.4"/><path stroke-width="2" d="M9.3 9.1c.55-3.8 6.1-3.3 5.6.4-.24 1.7-2.9 1.9-2.9 4.2m0 3.2h.01"/>',
 run:'<path d="M3 11v3m4.5-7v11M12 4v16m4.5-12v8m4.5-6v4" stroke-width="2.15"/>',
 done:'<circle cx="12" cy="12" r="9.1"/><path d="m8 12.2 2.8 2.8 5.4-5.9"/>',check:'<path d="m4.3 12.4 5.2 5.2L20 6.7"/>',
 pin:'<path d="m14 3 7 7-2.5.7-4.1 4.8.3 3.6L5 9.3l3.7.3 4.7-4.1L14 3ZM4 20l5.5-5.5"/>',
 copy:'<rect x="8.3" y="8.3" width="12" height="12" rx="2.6"/><path d="M15.2 5.2c-.3-1.2-1.1-1.7-2.4-1.7H6.2c-1.8 0-2.7 1-2.7 2.7v6.6q0 2.2 1.8 2.4"/>',
 grid:'<rect x="3.4" y="3.4" width="6.7" height="6.7" rx="1.3"/><rect x="13.9" y="3.4" width="6.7" height="6.7" rx="1.3"/><rect x="3.4" y="13.9" width="6.7" height="6.7" rx="1.3"/><rect x="13.9" y="13.9" width="6.7" height="6.7" rx="1.3"/>',
 settings:'<path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="2.7"/><circle cx="15" cy="17" r="2.7"/>',
 tools:'<path d="m4.2 5.8 6.2 6.2-6.2 6.2m8-.3h7.6"/>',
 camera:'<path d="M5.4 6.8H8l1.5-2.6h5l1.5 2.6h2.6c1.8 0 3 1.2 3 3v7.4c0 1.8-1.2 2.9-3 2.9H5.4c-1.8 0-3-1.1-3-2.9V9.8c0-1.8 1.2-3 3-3Z"/><circle cx="12" cy="13.1" r="3.8"/><path stroke-width="2.3" d="M18.2 9.9h.01"/>',
 photo:'<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="15.7" cy="8" r="1.6"/><path d="m3.3 15 4.2-4.2q1.2-1.2 2.5 0l4.4 4.4q1.1.9 2.2-.2l1-1q1.1-1.1 2.2 0l1.1 1.1"/>',
 expand:'<path d="M4 9V4h5M15 4h5v5m0 6v5h-5M9 20H4v-5"/>',
 stack:'<rect x="3" y="3" width="18" height="7.4" rx="1.8"/><rect x="3" y="13.7" width="18" height="7.4" rx="1.8"/>',
 save:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v2a2.5 2.5 0 0 0 2.5 2.5h11A2.5 2.5 0 0 0 20 18v-2"/>',
 quota:'<path d="M4 17.8a9.6 9.6 0 1 1 16 0M12 13.4l5-5.1"/><circle cx="12" cy="13.4" r="1.4"/>',
 archive:'<rect x="3" y="3.8" width="18" height="4.6" rx="1.3"/><path d="M4.5 8.6v9.2q.1 2.4 2.6 2.4h9.8q2.5 0 2.6-2.4V8.6M10 13h4"/>',write:'<path d="m4.5 14.7-.9 5.6 5.6-.9L20.6 8a2 2 0 0 0 0-2.9l-1.8-1.8a2 2 0 0 0-2.9 0zM14 5.4l4.6 4.6"/>',
 desktop:'<rect x="2.5" y="3.5" width="19" height="13.4" rx="2.6"/><path d="M12 17v3.6m-4.9.1h9.8"/>',
 folder:'<path d="M2.8 18V6.4q0-2.4 2.6-2.4H10l2.5 3.3h6q2.7 0 2.7 2.5V18q0 2-2.5 2H5.3q-2.5 0-2.5-2Z"/>',
 bell:'<path d="M5 10c0-5 2.6-7.5 7-7.5s7 2.5 7 7.5v3.5l1.5 2.5c.6 1.1.1 2-1 2h-15c-1.2 0-1.6-.9-1-2L5 13.5V10ZM10 20.7q2 2 4 0"/>',
 flag:'<path d="M5.3 21V4c5.7-4 8 4.4 14 0v10c-6 4.4-8.4-4.2-14 0"/>',
 moon:'<path d="M21 14.5A9.4 9.4 0 0 1 9.5 3a9.3 9.3 0 1 0 11.5 11.5Z"/>',
 sun:'<circle cx="12" cy="12" r="4.5"/><path d="M12 1.7v2.6M12 19.7v2.6M1.7 12h2.6m15.4 0h2.6M4.7 4.7l1.9 1.9m10.8 10.8 1.9 1.9m0-14.6-1.9 1.9M6.6 17.4l-1.9 1.9"/>',
 wx:'<path d="M16.6 8.5c-.7-3.4-4-5.1-7.3-5.1-4.2 0-7.6 2.8-7.6 6.4 0 1.8 1 3.6 2.9 4.9l-.9 2.9 3.4-1.8 1.6.4m13.5-1.6c0-3-2.9-5.3-6.3-5.3-3.6 0-6.4 2.3-6.4 5.3s2.8 5.4 6.4 5.4c.7 0 1.5-.1 2.2-.3l2.8 1.4-.5-2.7q1.8-1.5 1.8-3.8Z"/><path d="M6.6 8.2h.2m4.4 0h.2m2.7 5.8h.2m3.4 0h.2" stroke-width="2.3"/>',
 file:'<path d="M5 5q0-2 2-2h7l5 5v11q0 2-2 2H7q-2 0-2-2ZM14 3v5h5M8.6 12h6.8M8.6 16h4.7"/>',
 scan:'<path d="M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3M3 12h18"/>',
 stop:'<rect x="6.6" y="6.6" width="10.8" height="10.8" rx="1.4" fill="currentColor" stroke="none"/>',
 layers:'<path d="M2 8 12 3 22 8 12 13ZM3 12l9 4.6 9-4.6m-18 4 9 5 9-5"/>',
};
export const icon=(name,size=20,cls='')=> name === "executing" || name === "running"
  ? `<svg class="ic cc-satin ${cls}" width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true" focusable="false">${satinRing}</svg>`
  : '<svg class="ic '+cls+'" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.72" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">'+(paths[name] || '')+'</svg>';


// Preserve provider order and opaque IDs, including one-level and no-level models.
export function effortChoices(entry, preferred) {
  const id = value => {
    const raw = typeof value === "object" && value
      ? (value.reasoningEffort ?? value.id ?? value.value) : value;
    return typeof raw === "string" ? raw.trim() : "";
  };
  const raw = entry?.supportedReasoningEfforts;
  const levels = [...new Set((Array.isArray(raw) ? raw : []).map(id).filter(Boolean))];
  const fallback = id(entry?.defaultReasoningEffort);
  const base = levels.includes(fallback) ? fallback : levels[0] || "";
  return { levels, base, current: levels.includes(id(preferred)) ? id(preferred) : base };
}

export function preferenceChange(type, value, existing, entry) {
  // The prefs endpoint treats an omitted effort as an explicit clear. Include
  // the compatible value even on a permission-only or model-only update.
  const result = { effort: existing.reasoningEffort || "" };
  if (type === "model") {
    result.model = value;
    result.effort = effortChoices(entry, existing.reasoningEffort).current;
  } else if (type === "effort") {
    if (!effortChoices(entry).levels.includes(value)) return null;
    result.effort = value;
  } else if (type === "perm") {
    result.permissionMode = value;
  } else return null;
  return result;
}

export function matchesThread(thread, query) {
  const words = query.trim().toLowerCase().split(/\s+/);
  if (!words[0]) return true;
  const fields = [thread.name, thread.title, thread.provider, thread.cwd, thread.preview, thread.followUpNote];
  const haystack = fields.filter(Boolean).join(" ").toLowerCase();
  return words.every(word => haystack.includes(word));
}

// This layer only paints. Native clicks, focus, gestures and request dispatch
// keep their usual timing. Hold on the inner glyph so the hit box stays put.
export function bindPressFeedback(doc, view) {
  const reduced = view.matchMedia("(prefers-reduced-motion: reduce)");
  const controls = 'button, summary, [role="button"], .q-opt, .download-notice a[download]';
  const iconButtons = ".action-btn,.icon-btn,.thread-more,.message-copy,.media-dl-btn,.effort-fast,.effort-reset,.device-link,.lightbox-btn,.task-plan-dismiss,[data-dismiss]";
  const rows = ".thread-row,.picker-opt,.file-card-main,.chat-title-wrap,.group-label button,.action-list button,.notice-entry,.q-opt,summary,.task-plan-bar,.media-img-btn,.wx-inbox-item,.file-viewer-dir-item,.primary-full-btn,.secondary-full-btn,.attention-bar,.supplement,.wx-review-row";
  const disabled = ':disabled, [aria-disabled="true"], [inert], [hidden], #submitNewTaskBtn.is-empty';
  const listen = { capture: true, passive: true };
  let active, recoil;

  function cancel() {
    if (!active) return;
    clearTimeout(active.timer);
    active.down?.cancel();
    delete active.button.dataset.pressing;
    active = null;
  }
  function clear() {
    cancel();
    recoil?.cancel();
    recoil = null;
  }
  function begin(event, id) {
    clear();
    const button = event.target.closest?.(controls);
    if (!button || button.closest(disabled) || event.target.matches?.(":disabled")) return;
    const row = button.matches(rows);
    const compact = button.matches(iconButtons);
    const glyph = compact && button.querySelector(":scope > svg, :scope > [data-icon]");
    const press = active = { button, id, x: event.clientX, y: event.clientY, row, glyph };
    const show = () => {
      if (active !== press || !button.isConnected || button.closest(disabled)) return;
      button.dataset.pressing = compact ? "icon" : row ? "row" : "key";
      if (glyph && !reduced.matches) {
        press.down = glyph.animate?.([{ scale: "1" }, { scale: ".83" }],
          { duration: 82, easing: "cubic-bezier(.2,.8,.35,1)", fill: "forwards" });
      }
    };
    // Avoid flashing rows as a finger starts to scroll.
    if (row && event.pointerType === "touch") press.timer = setTimeout(show, 55);
    else show();
  }
  function release(id) {
    if (!active || active.id !== id) return;
    const { button, row, glyph } = active;
    cancel();
    if (reduced.matches || !button.isConnected || button.closest(disabled)) return;
    const target = glyph || button;
    const [depth, rebound] = glyph ? [".83", "1.07"] : row ? [".989", "1"] : [".957", "1.012"];
    recoil = target.animate?.([
      { scale: depth, easing: "cubic-bezier(.18,.72,.26,1)" },
      { scale: rebound, offset: row ? .93 : .58, easing: "ease-in-out" },
      { scale: "1" },
    ], { duration: glyph ? 225 : row ? 140 : 190 });
    if (recoil) recoil.onfinish = event => {
      if (event.target === recoil) recoil = null;
    };
  }

  doc.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return clear();
    begin(event, event.pointerId);
  }, listen);
  doc.addEventListener("pointermove", event => {
    if (active && active.id === event.pointerId &&
        Math.hypot(event.clientX - active.x, event.clientY - active.y) > 10) cancel();
  }, listen);
  doc.addEventListener("pointerup", event => release(event.pointerId), listen);
  doc.addEventListener("pointercancel", cancel, listen);
  doc.addEventListener("contextmenu", clear, listen);
  doc.addEventListener("scroll", event => {
    if (active && event.target.contains?.(active.button)) cancel();
  }, listen);
  doc.addEventListener("keydown", event => {
    if (!event.repeat && !event.isComposing && (event.key === " " || event.key === "Enter") &&
        !event.target.closest?.("input, textarea, [contenteditable]")) begin(event, event.key);
  }, listen);
  doc.addEventListener("keyup", event => release(event.key), listen);
  doc.addEventListener("visibilitychange", clear);
  view.addEventListener("blur", clear);
  view.addEventListener("pagehide", clear);
  reduced.addEventListener?.("change", clear);
}

export function renderIcons(root) {
  for (const slot of root.querySelectorAll("[data-icon]")) {
    slot.innerHTML = icon(slot.dataset.icon, Number(slot.dataset.size) || 20);
  }
}

// A catalog can vary by account and by model. Only offer explicit server capabilities.
export function speedChoices(entry, preference = "") {
  const choices = [{ id: "default", name: "标准", badge: "1×", note: "标准响应速度" }];
  const available = Array.isArray(entry?.serviceTiers) ? entry.serviceTiers : [];
  for (const tier of available) {
    if (!["priority", "ultrafast"].includes(tier?.id) || choices.some(s => s.id === tier.id)) continue;
    const match = /(?:^|\s)(\d+(?:\.\d+)?)\s*[×x](?=\s|$|,)/i.exec(tier.description || "");
    const fast = tier.id === "priority";
    const badge = match ? match[1] + "×" : fast ? "快速" : "极速";
    choices.push({ id: tier.id, name: fast ? "快速" : "极速", badge,
      note: (match ? badge + " 响应速度" : fast ? "加快模型响应" : "最快可用速度") + "，消耗更多额度" });
  }
  const current = choices.find(s => s.id === (preference || entry?.defaultServiceTier)) || choices[0];
  return { choices, current, supported: available.length > 0 && choices.length > 1 };
}

// Draw the particles only inside the visible rail. The thumb is an independent
// CSS layer, so pointer movement doesn't wait for the next animation frame.
function starField(canvas) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return { set() {}, stop() {} };
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const w = 288, h = 30;
  const scale = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  ctx.scale(canvas.width / w, canvas.height / h);
  let seed = 173;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const particles = Array.from({ length: 36 }, () => ({
    x: random() * w, y: random() * h, size: 0.75 + random() * 1.68,
    phase: random() * 6.28, rate: 0.55 + random(), drift: 5 + random() * 15,
  }));
  let frame = 0, lastPaint = 0, weight = 0, closed = false;
  function paint(t) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "white";
    const n = 10 + Math.round(weight * 26);
    for (let i = 0; i < n; i++) {
      const p = particles[i];
      const a = p.phase + t * p.rate;
      const x = (p.x + t * p.drift * (0.35 + weight * 0.65)) % w;
      const y = p.y + 3.8 * Math.sin(a);
      ctx.globalAlpha = 0.45 + 0.24 * Math.sin(a * 1.7);
      ctx.beginPath();
      ctx.arc(x, y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  function tick(now) {
    if (closed || document.hidden || reduce.matches || !canvas.isConnected) return;
    if (now - lastPaint >= 1000 / 32) {
      paint(now * 0.001);
      lastPaint = now;
    }
    frame = requestAnimationFrame(tick);
  }
  function sync() {
    cancelAnimationFrame(frame);
    if (closed || document.hidden) return;
    if (reduce.matches) paint(0);
    else frame = requestAnimationFrame(tick);
  }
  document.addEventListener("visibilitychange", sync);
  reduce.addEventListener("change", sync);
  sync();
  return {
    set(v) { weight = v; paint(reduce.matches ? 0 : performance.now() * 0.001); },
    stop() {
      closed = true;
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", sync);
      reduce.removeEventListener("change", sync);
    },
  };
}

export function effortTone(value) {
  if (value === "persistent") return "persistent";
  if (["max", "ultra", "xhigh"].includes(value)) return "deep";
  if (["high", "medium"].includes(value)) return "blue";
  return "soft";
}

// Use the native range for keyboard and accessibility. Keep a fractional
// pointer position for the visual thumb and commit only the nearest supported
// level, once. A system back gesture may cancel a touch midway through a drag.
export function mountEffort(root, { choices, model, label, onModel, preview, commit, speed, onSpeed }) {
  const { levels, current, base } = choices;
  if (!levels.length) return () => {};
  const last = levels.length - 1;
  root.innerHTML = `<div class="effort-head">
    ${speed ? '<button type="button" class="effort-fast">' + icon("lightning",18) + '</button>' : ""}
    <button type="button" class="effort-name"><strong></strong><span><em></em>${icon("right", 12)}</span></button>
    <button type="button" class="effort-reset" aria-label="恢复本模型的默认档位">${icon("undo", 20)}</button>
  </div>
  <div class="effort-bar">
    <div aria-hidden="true" class="effort-track">
      <span class="effort-fill"><canvas></canvas></span>
      <b>${icon("infinite", 21)}<span class="effort-meter"><i></i><i></i><i></i><i></i></span></b>
    </div>
    <input type="range" min="0" max="${Math.max(last, 1)}" step="1" aria-label="思考强度" />
  </div>`;
  const name = root.querySelector(".effort-name");
  const reset = root.querySelector(".effort-reset");
  const fast = root.querySelector(".effort-fast");
  if (fast) {
    fast.title = speed.supported
      ? "闪电加速 · " + speed.current.name + " " + speed.current.badge
      : "闪电加速 · 查看可用速度";
    fast.setAttribute("aria-label", fast.title);
    fast.setAttribute("aria-pressed", String(speed.current.id !== "default"));
    fast.onclick = onSpeed;
  }
  const bar = root.querySelector(".effort-bar");
  const input = bar.querySelector("input");
  const stars = starField(bar.querySelector("canvas"));
  const readout = name.querySelector("strong");
  name.querySelector("em").textContent = model;
  name.setAttribute("aria-label", "选择模型 · " + model);
  name.onclick = onModel;
  reset.title = "恢复默认 · " + label(base);
  input.disabled = !last;
  let selected, drag = null, closed = false;
  const draw = (idx, pos = last ? idx / last : 0.5) => {
    bar.style.setProperty("--step", String(pos));
    if (selected === levels[idx]) return;
    selected = levels[idx];
    input.value = String(idx);
    input.setAttribute("aria-valuetext", label(selected));
    readout.textContent = label(selected);
    reset.disabled = selected === base;
    root.dataset.tone = effortTone(selected);
    bar.querySelectorAll(".effort-meter i").forEach((mark, i) => {
      mark.classList.toggle("on", i < Math.round(1 + 3 * idx / (last || 1)));
    });
    stars.set(idx / (last || 1));
    preview(selected);
  };
  const move = x => {
    const pos = Math.max(0, Math.min(1, (x - drag.start) / drag.width));
    draw(Math.round(pos * last), pos);
  };
  draw(levels.indexOf(current));
  const save = () => {
    if (closed || selected === current || !root.contains(input)) return;
    closed = true;
    commit(selected);
  };
  input.oninput = () => {
    if (closed) return;
    if (!drag) draw(input.valueAsNumber);
  };
  input.onpointerdown = event => {
    if (closed || drag || !event.isPrimary || event.button !== 0 || !last) return;
    event.preventDefault();
    const rect = bar.getBoundingClientRect();
    drag = { id: event.pointerId, start: rect.left + 18, width: Math.max(1, rect.width - 36) };
    input.setPointerCapture(event.pointerId);
    bar.classList.add("is-dragging");
    move(event.clientX);
  };
  input.onpointermove = event => {
    if (drag?.id === event.pointerId) move(event.clientX);
  };
  input.onchange = () => { if (!drag && !closed) { draw(input.valueAsNumber); save(); } };
  input.onpointerup = event => {
    if (drag?.id !== event.pointerId) return;
    move(event.clientX);
    drag = null;
    bar.classList.remove("is-dragging");
    draw(levels.indexOf(selected));
    save();
  };
  input.onpointercancel = input.onlostpointercapture = event => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    bar.classList.remove("is-dragging");
    draw(levels.indexOf(current));
  };
  reset.onclick = () => { draw(levels.indexOf(base)); save(); };
  return () => {
    closed = true;
    drag = null;
    stars.stop();
    input.onchange = input.oninput = null;
    root.replaceChildren();
    delete root.dataset.tone;
  };
}

// Harmony's system gesture calls the WebView's back() directly. Keep one
// temporary entry while any mobile sheet is open. Opening another level (e.g.
// notifications → preferences → push) still uses a single entry; the previous
// view's URL and scroll position are left alone. A button dismissal consumes the
// entry too, so Back on a chat never has to walk through closed sheets.
export function bindSheetNavigation(layers, { history, MutationObserver }) {
  let owner = null;
  let returning = false;
  const top = () => layers.find(([element]) => !element.hidden && !element.closest("[hidden]"));
  const dismiss = () => {
    const handle = top()?.[1];
    if (!handle) return false;
    handle();
    return true;
  };
  function sync() {
    const route = history.state;
    if (!route?.view || returning || (route.modal && route.modal !== "sheet")) return;
    if (top()) {
      if (route.modal !== "sheet") {
        owner = route;
        history.pushState({ ...route, modal: "sheet" }, "");
      }
    } else if (owner && route.modal === "sheet") {
      returning = true;
      history.back();
    }
  }
  const observer = new MutationObserver(sync);
  for (const [element] of layers) observer.observe(element, { attributes: true, attributeFilter: ["hidden"] });
  function consumePop(route) {
    if (!owner) return false;
    const previous = owner;
    const byButton = returning;
    owner = null;
    returning = false;
    if (route?.view !== previous.view || route?.threadId !== previous.threadId ||
        route?.archived !== previous.archived || route?.modal) return false;
    if (!byButton) dismiss();
    sync();
    return true;
  }
  // Selecting an inbox item or creating a task navigates out of a sheet.
  // Reuse that entry instead of leaving a phantom intermediate screen.
  function visit(route, url) {
    if (history.state?.modal === "sheet") {
      owner = null;
      returning = false;
      history.replaceState(route, "", url);
    } else history.pushState(route, "", url);
  }
  return { dismiss, consumePop, visit };
}
