import { createIndicator, clearPhase, setPhase } from "./cantor-activity.js?v=4b42406702d0";
import { bindDesktopStyle, graphiteLogo } from "./cantor-style.js?v=009c5f512cfc";
import { bindTitleHint } from "./opening-title.js?v=3fc6a1fca765";

const $ = (id) => document.getElementById(id);
const text = (el, value) => {
  if (el.textContent !== value) el.textContent = value;
};
const pad = (n) => String(n).padStart(2, "0");
function displayElapsed(start) {
  const seconds = Math.max(0, Math.floor((Date.now() - start) / 1000));
  return (
    (seconds >= 3600 ? Math.floor(seconds / 3600) + ":" : "") +
    pad(Math.floor(seconds / 60) % 60) +
    ":" +
    pad(seconds % 60)
  );
}
function timestamp(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const ms = n > 1e11 ? n : n * 1000;
  return ms <= Date.now() + 5000 ? ms : 0;
}

// Read the active turn only. Never invent progress or trigger file probes.
export function currentWork(turn) {
  const items = Array.isArray(turn?.items) ? turn.items : [];
  let plan = [];
  const files = new Set();
  for (const item of items.slice(-96)) {
    if (!item) continue;
    if (Array.isArray(item.plan)) plan = item.plan;
    if (/^(?:fileChange|file_change|fileEdit)$/.test(item.type) && Array.isArray(item.changes)) {
      for (const change of item.changes)
        if (typeof change?.path === "string" && change.path.length < 2048) files.add(change.path);
    }
  }
  return {
    steps: plan
      .filter((step) => typeof step?.step === "string")
      .slice(0, 8)
      .map((step) => ({ text: step.step.slice(0, 150), state: step.status })),
    paths: [...files].slice(-6),
  };
}

export function bindGraphiteDesktop({ state, openFile, providerName, isBoard, running, livePhase }) {
  const row = $("ccDesktopActivity"),
    label = $("ccDesktopPhase"),
    clock = $("ccDesktopClock"),
    engine = $("ccDesktopEngine");
  const detail = $("ccInspector"),
    toggle = $("ccInspectorToggle"),
    rail = $("ccDetailContents");
  const indicator = createIndicator();
  $("ccDesktopMark").innerHTML = graphiteLogo;
  const recolor = bindDesktopStyle(indicator);
  const auto = () => $("agentAutoTitleToggle")?.checked !== false;
  const newTitle = bindTitleHint($("newPromptInput"), $("ccNewTitle"), auto);
  const draftTitle = bindTitleHint(
    $("promptInput"),
    $("ccDraftTitle"),
    () => auto() && !state.activeThreadId && state.newThreadCwd !== null,
  );
  let timer = 0,
    started = 0,
    lastThread = "",
    lastTurn = "",
    key = "",
    held = null,
    lastDraw = 0,
    delayed = 0;
  let folded = false;
  try {
    folded = localStorage.getItem("cantor-details-folded") === "1";
  } catch {}
  const viewport = matchMedia("(min-width: 1250px)");
  const telemetry = $("topbarTelemetrySlot");
  const barParent = telemetry.parentElement,
    barAfter = telemetry.nextSibling;
  const compact = $("ccCompactMetrics"),
    activity = $("ccMetrics");
  function arrange() {
    const side = $("sidebar").getBoundingClientRect().width;
    const canOpen = !!state.activeThread && !isBoard() && viewport.matches && innerWidth - side >= 922;
    toggle.hidden = !canOpen;
    detail.hidden = !canOpen || folded;
    toggle.setAttribute("aria-expanded", String(!detail.hidden));
    const dest = !detail.hidden ? activity : innerWidth > 900 && innerWidth - side < 1030 ? compact : barParent;
    compact.hidden = dest !== compact;
    if (telemetry.parentElement !== dest) dest.insertBefore(telemetry, dest === barParent ? barAfter : null);
  }
  function setFold(value) {
    folded = value;
    try {
      localStorage.setItem("cantor-details-folded", value ? "1" : "0");
    } catch {}
    arrange();
    refresh();
  }
  toggle.onclick = () => setFold(!folded);
  $("ccHideInspector").onclick = () => setFold(true);
  $("ccInspectorAppearance").onclick = () => $("appearanceBtn").click();
  $("ccInspectorTerminal").onclick = () => $("terminalToggleBtn").click();
  $("ccInspectorDevice").onclick = () => $("remoteModalBtn").click();
  const resizer =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(() => {
          arrange();
          refresh();
        })
      : null;
  resizer?.observe($("sidebar"));
  window.addEventListener("resize", () => {
    arrange();
    refresh();
  });
  function el(tag, content, css = "") {
    const n = document.createElement(tag);
    if (content) n.textContent = content;
    if (css) n.className = css;
    return n;
  }
  function details(thread, turn, live, name) {
    if (detail.hidden || !thread) return;
    const { steps, paths } = currentWork(turn);
    const pending = Number(thread.pendingCount || thread.blockingPendingCount || 0);
    const queue = Number(thread.queuedCount || 0);
    const status = pending
      ? "待确认 " + pending
      : live
        ? "运行中"
        : thread.lastTurnStatus === "failed"
          ? "执行失败"
          : thread.lastTurnStatus === "interrupted"
            ? "已中断"
            : "空闲";
    const id = thread.id;
    const next = JSON.stringify([
      id,
      name,
      thread.model,
      thread.cwd,
      thread.followUpNote,
      status,
      queue,
      steps,
      paths,
    ]);
    if (key === next) return;
    key = next;
    const nodes = [el("h3", "当前任务"), el("p", status, "cc-progress" + (live ? " live" : ""))];
    if (queue) nodes.push(el("p", "排队 " + queue + " 条"));
    if (steps.length) {
      const list = el("ol", "", "cc-real-plan");
      for (const step of steps) {
        const item = el("li", step.text);
        item.className =
          step.state === "completed" ? "checked" : /in.?progress|running/i.test(step.state) ? "current" : "";
        list.append(item);
      }
      nodes.push(list);
    }
    if (thread.followUpNote && thread.followUp) nodes.push(el("h3", "待跟进"), el("p", thread.followUpNote));
    if (paths.length) {
      nodes.push(el("h3", "本轮改动"));
      for (const path of paths) {
        const b = el("button", path.split(/[\\/]/).pop(), "cc-file");
        b.title = path;
        b.type = "button";
        b.onclick = () => {
          if (state.activeThread?.id === id) void openFile(id, path);
        };
        nodes.push(b);
      }
    }
    nodes.push(el("h3", "会话信息"));
    const props = [
      ["智能体", name],
      ["模型", thread.model],
      [
        "工作区",
        String(thread.cwd || "")
          .split(/[\\/]/)
          .filter(Boolean)
          .at(-1),
      ],
    ];
    for (const [attr, value] of props)
      if (value) {
        const dl = el("div", "", "cc-fact");
        dl.append(el("span", attr), el("strong", value));
        nodes.push(dl);
      }
    rail.replaceChildren(...nodes);
  }
  function stop(complete = false) {
    clearTimeout(timer);
    timer = 0;
    if (complete && lastThread) indicator.finish(lastThread);
    else indicator.stop();
    row.hidden = true;
    clearPhase(label);
    label.textContent = "";
    lastThread = lastTurn = "";
    started = 0;
  }
  function time() {
    clearTimeout(timer);
    timer = 0;
    if (row.hidden || document.hidden) return;
    text(clock, started ? displayElapsed(started) : "");
    if (started) timer = setTimeout(time, 1005 - (Math.max(0, Date.now() - started) % 1000));
  }
  function update() {
    delayed = 0;
    lastDraw = performance.now();
    const t = state.activeThread,
      board = isBoard();
    const live = !!t && running();
    const turn = t?.turns?.at(-1);
    const name = t ? providerName(t.provider) : "";
    const layoutKey = String(t?.id || "") + ":" + board;
    if (held !== layoutKey) {
      held = layoutKey;
      arrange();
      if (t) $("ccDraftTitle").hidden = true;
    }
    if (t && !board) details(t, turn, live, name);
    if (!live || board || !t) {
      if (!row.hidden) stop(lastThread === t?.id && !live);
      return;
    }
    const turnId =
      state.streamingTurnId || (/^(?:inProgress|running|in_progress)$/.test(turn?.status) ? turn.id : "");
    if (lastThread !== t.id || (lastTurn && turnId && lastTurn !== turnId)) {
      stop();
      lastThread = t.id;
      started = timestamp(state.liveActivity?.startedAt) || timestamp(turn?.startedAt) || 0;
    }
    if (turnId) lastTurn = turnId;
    if (!started) started = timestamp(state.liveActivity?.startedAt) || timestamp(turn?.startedAt);
    const viewport = row.parentElement;
    const follow = row.hidden && state.autoFollow && viewport &&
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 48;
    row.hidden = false;
    if (follow) viewport.scrollTop = viewport.scrollHeight;
    text(engine, name);
    let phase = livePhase() || "执行中";
    if (name && phase.startsWith(name + " ")) phase = phase.slice(name.length).trim();
    setPhase(label, phase);
    label.title = phase;
    indicator.bind(row.querySelector("canvas"), t.id, turnId);
    if (!timer) time();
  }
  function refresh() {
    if (delayed) return;
    const wait = lastDraw + 100 - performance.now();
    if (wait > 0) delayed = setTimeout(update, wait);
    else update();
  }
  document.addEventListener("visibilitychange", time);
  return {
    refresh,
    recolor,
    updateHint: () => {
      newTitle?.();
      draftTitle?.();
    },
  };
}
