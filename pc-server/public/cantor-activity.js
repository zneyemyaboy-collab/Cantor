import { drawGlyph, symbols } from "./cantor-glyphs.js?v=ad7dcfabf77e";

export const allShapes = Object.freeze(symbols.map((_, index) => index));

export function shapeIds(values) {
  const clean = Array.isArray(values) ? [...new Set(values.filter((i) => allShapes.includes(i)))] : [];
  return clean.length ? clean.sort((a, b) => a - b) : [...allShapes];
}

// A bag gives each enabled shape exactly one turn in a cycle. A preference
// change only affects the next turn; an in-progress turn keeps its identity.
export function createRotation(initial = allShapes, random = Math.random) {
  let allowed = shapeIds(initial),
    bag = [],
    last;
  const assigned = new Map();
  function next() {
    if (!bag.length) {
      bag = [...allowed];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
      const tail = bag.length - 1;
      if (tail > 0 && bag[tail] === last) {
        const j = Math.floor(random() * tail);
        [bag[tail], bag[j]] = [bag[j], bag[tail]];
      }
    }
    last = bag.pop();
    return last;
  }
  function select(threadId, turnId) {
    const current = assigned.get(threadId);
    // Desktop writers and optimistic sends can supply their turn id late.
    if (current && (!turnId || !current.turnId || current.turnId === turnId)) {
      if (turnId) current.turnId = turnId;
      return current.id;
    }
    const id = next();
    if (!current && assigned.size >= 256) assigned.delete(assigned.keys().next().value);
    assigned.set(threadId, { turnId, id });
    return id;
  }
  return {
    next,
    select,
    finish: (id) => assigned.delete(id),
    set(values) {
      const incoming = shapeIds(values);
      if (incoming.join() === allowed.join()) return;
      allowed = incoming;
      bag = [];
    },
  };
}

export function still() {
  return (
    document.documentElement.dataset.motion === "reduce" || matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

// Keep one accessible label throughout. Fade the old value out before
// replacing it so two sets of glyphs never occupy the same pixels.
const phases = new WeakMap();

function cancelPhase(state) {
  clearTimeout(state.timer);
  state.timer = 0;
  state.pending = null;
  const animation = state.animation;
  state.animation = null;
  state.leaving = false;
  animation?.cancel();
}

export function clearPhase(label) {
  const state = phases.get(label);
  if (!state) return;
  cancelPhase(state);
  phases.delete(label);
}

export function setPhase(label, value, priority = false) {
  if (!label) return;
  const text = String(value || "");
  let state = phases.get(label);
  if (!state) {
    state = { last: -Infinity, timer: 0, pending: null, animation: null, leaving: false };
    phases.set(label, state);
  }
  const urgent =
    priority ||
    !text ||
    /(?:已断开|断线|重连|停止|中断|失败|需(?:要)?确认|待确认|需授权|审批|等待回答|已完成|错误|异常|取消|已拒绝)/.test(text);
  const instant = urgent || still() || !label.animate || document.hidden || !label.textContent ||
    !label.parentElement?.classList.contains("cantor-phase-slot");
  if (instant || label.textContent === text) {
    if (instant || state.pending !== null) cancelPhase(state);
    if (label.textContent !== text) {
      label.textContent = text;
      state.last = performance.now();
    }
    return;
  }

  // Keep only the newest non-critical update, even during the exit.
  state.pending = text;
  if (state.leaving || state.timer) return;
  const wait = state.last + 360 - performance.now();
  if (wait > 0) {
    state.timer = setTimeout(() => {
      state.timer = 0;
      if (label.isConnected && phases.get(label) === state) setPhase(label, state.pending);
    }, Math.ceil(wait));
    return;
  }
  state.animation?.cancel();
  state.leaving = true;
  state.last = performance.now();
  const outgoing = label.animate(
    [{ opacity: 1, transform: "none" }, { opacity: 0.08, transform: "translateY(-2px)" }],
    { duration: 76, easing: "cubic-bezier(.42,0,.7,1)", fill: "forwards" },
  );
  state.animation = outgoing;
  function replace() {
    if (phases.get(label) !== state || state.animation !== outgoing) return;
    const latest = state.pending;
    cancelPhase(state);
    if (!label.isConnected || latest === null) return;
    label.textContent = latest;
    if (document.hidden || still()) return;
    state.animation = label.animate(
      [{ opacity: 0.12, transform: "translateY(3px)" }, { opacity: 1, transform: "none" }],
      { duration: 182, easing: "cubic-bezier(.2,.76,.24,1)" },
    );
  }
  outgoing.onfinish = outgoing.oncancel = replace;
}

// One loop per visible surface. Neither stream patches nor timer ticks reset
// the glyph's phase. Hidden documents and off-screen bubbles have no frames.
export function createIndicator() {
  const rotation = createRotation();
  let canvas = null,
    frame = 0,
    shape,
    visible = true,
    thread = "",
    observer;
  function cancel() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }
  function tick(t) {
    frame = 0;
    if (!canvas || !canvas.isConnected || !visible || document.hidden) return;
    const calm = still();
    drawGlyph(canvas, calm ? 835 : t, shape);
    if (!calm) frame = requestAnimationFrame(tick);
  }
  function wake() {
    if (canvas && !frame && !document.hidden && visible) frame = requestAnimationFrame(tick);
  }
  function stop() {
    cancel();
    observer?.disconnect();
    canvas = null;
    thread = "";
  }
  document.addEventListener("visibilitychange", () => (document.hidden ? cancel() : wake()));
  matchMedia("(prefers-reduced-motion: reduce)").addEventListener?.("change", wake);
  return {
    bind(node, threadId, turnId) {
      if (!node) return stop();
      const id = rotation.select(threadId, turnId);
      const changed = node !== canvas || shape !== id || thread !== threadId;
      thread = threadId;
      shape = id;
      if (canvas !== node) {
        observer?.disconnect();
        canvas = node;
        visible = true;
        if (typeof IntersectionObserver === "function") {
          observer ??= new IntersectionObserver((entries) => {
            for (const entry of entries)
              if (entry.target === canvas) {
                visible = entry.isIntersecting;
                if (visible) wake();
                else cancel();
              }
          });
          observer.observe(canvas);
        }
      }
      if (changed) {
        node.dataset.shape = String(id);
        drawGlyph(node, still() ? 835 : performance.now(), id);
      }
      wake();
    },
    finish(id) {
      rotation.finish(id);
      if (id === thread) stop();
    },
    setShapes(ids) {
      rotation.set(ids);
      wake();
    },
    stop,
    wake,
  };
}
