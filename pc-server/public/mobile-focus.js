import { millis, plain, titleOf, requestSummary, focusRows, stableRows, digestDiff, digestSnapshot, shouldQuiet, turnSummary } from "./mobile-focus-model.js?v=c6b78aa26d72";
import { createFocusActions } from "./mobile-focus-actions.js?v=029d356bc870";

// A small, open ribbon around the *actual* count. It is not a progress ring.
const countRibbon = `<svg class="fd-ribbon" viewBox="0 0 56 50" preserveAspectRatio="none" fill="currentColor" aria-hidden="true" focusable="false">
  <path opacity=".13" d="M50 6C45 14 32 4 16 17C7 25 5 37 10 43C-2 34 3 17 19 9C31 3 39 9 50 6Z"/>
  <path opacity=".58" d="M50 6C43 14 34 6 20 12C7 18 .5 32 10 43C-.5 35 3 17 19 10C33 3 41 12 50 6Z"/>
  <path opacity=".38" d="M8 43C24 39 29 49 43 37C48 33 51 26 49 20C56 31 45 45 31 46C22 47 16 42 8 43Z"/>
  <path opacity=".86" d="M8 43C13 37 24 46 38 40C46 37 52 30 49 20C54 30 47 39 37 42C25 46 14 39 8 43Z"/>
</svg>`;
const countMark = n => `<em class="fd-number${n >= 100 ? " is-wide" : ""}">${countRibbon}${n}</em>`;

function style() {
  return new Promise((resolve, reject) => {
    const link = document.createElement("link");
    const timer = setTimeout(() => { link.remove(); reject(new Error("样式加载超时")); }, 12000);
    link.rel = "stylesheet";
    link.href = new URL("./mobile-focus.css?v=fc6b4a8d8474", import.meta.url).href;
    link.onload = () => { clearTimeout(timer); resolve(); };
    link.onerror = () => { clearTimeout(timer); link.remove(); reject(new Error("专注模式样式不可用")); };
    document.head.append(link);
  });
}

export async function createFocusDesk(api) {
  await style();
  const { $, state, icon, escape: esc, toast } = api;
  const board = $("focusBoard"), switchView = $("focusSwitch"), home = $("homeView");
  const sheet = $("focusSheet"), body = $("focusBody"), scroll = $("threadListScroll");
  const sessions = new Map(), cards = new Map(), details = new Map(), loading = new Set();
  const drafts = new Map(), posts = new Set(), heldDrafts = new Map(), retryAt = new Map();
  let enabled = false, tab = "home", order = [], listScroll = 0, savedScroll = 0;
  let frame = 0, timer, reviewTimer, generation = 0, shownCount = 12;
  let dialog, sheetTrigger, book, scope, leaving, reviewLoading = false, reviewAgain = false;
  let reviews = [], capability = "unknown", reviewTime = 0, reviewFlight;
  const isOnline = () => state.sseConnected && Date.now() - api.syncedAt() < 90000 && navigator.onLine !== false;
  const localKey = () => "cantor-focus-data-v1:" + scope;
  const freshBook = () => ({ projects: new Map(), favorites: [], policy: "focus", preview: true });
  function selectBook() {
    const next = JSON.stringify([api.base, api.instance()]);
    if (scope === next) return;
    if (scope) {
      close();
      reviews = [];
      capability = "unknown";
      generation++;
      details.clear();
      retryAt.clear();
      cards.clear();
      order = [];
      heldDrafts.set(scope, new Map(drafts));
      drafts.clear();
      for (const [id, value] of heldDrafts.get(next) || []) drafts.set(id, value);
      heldDrafts.delete(next);
      $("focusRows")?.replaceChildren();
      update($("focusPriority"), "");
    }
    scope = next;
    if (!sessions.has(scope)) {
      let data = freshBook();
      try {
        const saved = JSON.parse(localStorage.getItem(localKey()));
        if (saved && Array.isArray(saved.projects)) data = {
          ...data, ...saved, projects: new Map(saved.projects),
          favorites: Array.isArray(saved.favorites) ? saved.favorites : [],
          seen: Array.isArray(saved.seen) ? saved.seen : null,
        };
      } catch {}
      sessions.set(scope, data);
    }
    book = sessions.get(scope);
    leaving = book.seen;
  }
  function save() {
    try {
      localStorage.setItem(localKey(), JSON.stringify({ ...book, projects: [...book.projects] }));
      return true;
    } catch {
      toast("本机存储不可用，改动暂存在当前页面");
      return false;
    }
  }
  function project(id) {
    if (!book.projects.has(id)) book.projects.set(id, { criteria: [], ideas: [] });
    return book.projects.get(id);
  }
  const rows = () => focusRows({
    threads: state.threads, requests: state.pendingRequests, notices: state.recentNotices, reviews,
    accepted: id => book.projects.get(id)?.accepted, live: api.isLive,
  });
  const find = id => rows().find(r => r.id === id);
  const rowKey = r => [r.version, r.running, r.t.queuedCount || 0, r.t.lastTurnStatus || ""].join("|");
  const detail = r => details.get(r.id)?.key === rowKey(r) ? details.get(r.id) : null;
  function summarize(r, data) {
    const sample = turnSummary(data);
    const thread = data.thread || data;
    const plan = api.plan(thread);
    const media = api.media(sample.outputs, r.id).filter(m => m.filePath && m.previewUrl?.startsWith(api.base + "/api/thread/"));
    // Do not echo an attachment's standalone Markdown label after its description.
    // Preserve inline links, link-only answers and the underlying thread text.
    const lines = sample.last.split(/\r?\n/);
    const preview = media.length && lines.length > 1 ? lines.filter(line => {
      const attachment = line.trim().match(/^!?\[([^\]]*)\]\((.+)\)$/);
      return !attachment || !media.some(m => m.filePath === attachment[2]);
    }).join("\n").trim() : "";
    return { ...sample, preview: preview || sample.last, plan, media: media.slice(0, 4), key: rowKey(r), at: Date.now(),
      needsReview: data.queuedTurns?.some(q => q.needsReview) };
  }

  async function readRow(r) {
    if (!r || (retryAt.get(r.id) || 0) > Date.now() || loading.has(r.id) || !enabled || !isOnline() || r.t.partial || document.hidden ||
        state.activeThreadId || navigator.connection?.saveData) return;
    const prev = detail(r);
    if (prev && (!r.running || Date.now() - prev.at < 30000)) return;
    const version = generation;
    loading.add(r.id);
    try {
      const data = await api.inspect(r.id);
      const now = find(r.id);
      if (!enabled || generation !== version || !now || rowKey(now) !== rowKey(r) ||
          (data.thread || data).id !== r.id) return;
      details.set(r.id, summarize(r, data));
      refresh();
    } catch { retryAt.set(r.id, Date.now() + 30000); }
    finally { loading.delete(r.id); }
  }
  function prefetch() {
    if (!enabled || state.activeThreadId || home.hidden || tab === "all" || document.hidden || !sheet.hidden) return;
    const edge = board.getBoundingClientRect();
    if (!edge.height) return;
    let remaining = 2 - loading.size;
    const current = rows();
    for (const node of $("focusList").querySelectorAll("article[data-id]")) {
      if (remaining <= 0) break;
      const rect = node.getBoundingClientRect();
      if (!node.dataset.id || rect.bottom < edge.top || rect.top > edge.bottom + 32) continue;
      const r = current.find(row => row.id === node.dataset.id);
      if (!r || loading.has(r.id) || (retryAt.get(r.id) || 0) > Date.now()) continue;
      if (detail(r) && (!r.running || Date.now() - detail(r).at < 30000)) continue;
      remaining--;
      void readRow(r);
    }
  }

  function refresh() {
    if (!enabled || frame || document.hidden || state.activeThreadId) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!enabled || home.hidden || state.activeThreadId) return;
      try { render(); } catch {
        api.leave();
        toast("专注模式显示异常，已返回会话");
      }
    });
  }
  function remember() {
    if (!enabled || !isOnline()) return;
    book.seen = digestSnapshot(rows());
    book.seenAt = Date.now();
    save();
  }

  function hideDialog() {
    if (dialog) dialog.onClose?.();
    dialog = null;
    body.replaceChildren();
  }
  function close() {
    if (sheet.hidden) return;
    hideDialog();
    sheet.hidden = true;
    home.inert = false;
    home.classList.remove("fd-sheet-open");
    if (enabled && !home.hidden && sheetTrigger?.isConnected) sheetTrigger.focus({ preventScroll:true });
    sheetTrigger = null;
    refresh();
  }
  function show(title, html, extra = {}) {
    if (sheet.hidden) {
      sheetTrigger = home.contains(document.activeElement) ? document.activeElement : $("homeMenuBtn");
    }
    hideDialog();
    const current = dialog = { ...extra, scope };
    $("focusHeading").textContent = title;
    body.innerHTML = html;
    sheet.hidden = false;
    home.inert = true;
    home.classList.add("fd-sheet-open");
    sheet.firstElementChild.scrollTop = 0;
    sheet.querySelector('[data-do="close"]').focus({ preventScroll:true });
    return current;
  }
  function open(id) {
    close();
    void api.openThread(id);
  }

  const btn = (action, label, glyph = "", cls = "", attrs = "") =>
    `<button type="button" class="fd-btn ${cls}" data-do="${action}" ${attrs}>${glyph ? icon(glyph, 17) : ""}${esc(label)}</button>`;
  const label = r => `<div class="fd-target">${api.brand(r.t.provider,"is-sm")}<strong>${esc(titleOf(r.t))}</strong><small>${esc(api.providerName(r.t.provider))}</small></div>`;
  const idAttr = id => `data-id="${esc(id)}"`;
  const openButton = r => btn("open", "查看会话", "right", "fd-link", idAttr(r.id));
  function update(node, html) {
    if (node._markup === html) return;
    const focused = node.contains(document.activeElement) ? document.activeElement.dataset : null;
    node.innerHTML = html;
    node._markup = html;
    // A live update should not strand keyboard users at the start of the page.
    if (focused?.do) {
      const next = [...node.querySelectorAll("button[data-do]")].find(button =>
        button.dataset.do === focused.do && button.dataset.tab === focused.tab);
      next?.focus({ preventScroll:true });
    }
  }
  function ago(t) { return api.time(Math.floor(millis(t) / 1000)); }
  function withCard(r) {
    const data = detail(r);
    const phase = state.livePhaseByThread.get(r.id);
    const plan = data?.plan;
    const req = r.requests.find(item => item.isBlocking !== false) || r.requests[0];
    const headline = r.blocked ? requestSummary(req)
      : r.failed ? plain(r.t.lastError || "任务未完成，打开会话查看原因")
      : data?.needsReview ? "排队指令送达情况待核对"
      : r.review?.status === "needs_owner" ? r.review.missing || r.review.message
      : r.pending && !r.running ? requestSummary(req)
      : r.group === "later" && r.t.followUpNote ? r.t.followUpNote
      : plain(data?.preview || plan?.current?.title || r.t.preview || phase || "", 144);
    const action = r.blocked || r.pending ? "resolve" : data?.needsReview ? "open" : "compose";
    const primary = r.blocked ? (!req ? "查看" : req.kind === "userInput" ? "回答" : "核对请求") :
      r.pending ? "答复" : data?.needsReview ? "核对队列" : drafts.get(r.id) ? "继续编辑" : "追加";
    const important = r.group === "action";
    const extra = r.review?.active ? r.review.message : r.t.queuedCount ? "排队 " + r.t.queuedCount :
      r.optional && r.running ? "有可稍后回答的追问" : "";

    const files = data?.media || [];
    const cover = book.preview && !navigator.connection?.saveData && files.find(m =>
      m.kind === "image" && m.previewUrl.startsWith(api.base + "/api/thread/image?"));
    const output = important ? null : cover || files[0];
    const thumbnail = cover ? `<img class="fd-thumb" loading="lazy" decoding="async" alt="" src="${esc(cover.previewUrl.replace("&w=1280","&w=512"))}">` : "";
    const showStep = plan?.total && r.running && !important;
    const showAction=r.group==="action"||r.group==="result"||r.running||r.pending||drafts.has(r.id);
    const mark = r.following ? `<span class="thread-pin" aria-label="待跟进">${icon("pin", 14)}</span> ` : "";
    const online = isOnline();
    const liveMark = r.group === "live" && online ? icon("executing", 15, "fd-active-mark") : "";
    const stamp=ago(r.t.updatedAt) || api.providerName(r.t.provider);
    const copy=headline && headline !== titleOf(r.t) ? headline : r.running ? (phase || "等待本轮进度") : "";
    const progress = showStep ? `<progress aria-label="已完成步骤" max="${plan.total}" value="${plan.done}"></progress>` : "";
    if(tab==="home"&&!important){
      const subline = extra || (showStep ? (plan.current?.title || "本轮步骤") : copy || stamp);
      const measure = showStep && !extra ? `<span class="fd-measure">${plan.done} / ${plan.total}</span>` : "";
      return `<button class="fd-compact-open" type="button" data-do="open" aria-label="${esc([titleOf(r.t), online ? r.status : "上次 · " + r.status, measure ? plan.done + "/" + plan.total : "", subline].filter(Boolean).join("，"))}">
        <span class="fd-agent">${api.brand(r.t.provider,"is-sm")}${liveMark}</span>
        <span class="fd-short"><b>${mark}${esc(titleOf(r.t))}</b>
          <small>${measure}${esc(subline)}</small>
          ${measure ? progress : ""}
        </span>
        </button>
        ${r.group==="result" ? btn("accept","验收","","fd-small") : btn(action,primary==="继续编辑"?"草稿":primary,"","fd-small")}
        <button type="button" class="fd-more" data-do="more" aria-label="更多操作 · ${esc(titleOf(r.t))}">${icon("more",18)}</button>`;
    }
    return `<div class="fd-line">
      <button type="button" class="fd-title" data-do="open">${api.brand(r.t.provider,"is-sm")}<b>${mark}${esc(titleOf(r.t))}</b></button>
      ${important ? `<span class="fd-time">${esc(stamp)}</span>` :
        `<span class="fd-status">${liveMark}${esc(online ? r.status : "上次 · " + r.status)}</span>`}
      <button type="button" class="fd-more" data-do="more" aria-label="更多操作 · ${esc(titleOf(r.t))}">${icon("more",19)}</button></div>
      ${copy?`<button type="button" class="fd-copy" data-do="${r.pending && !r.running || r.blocked ? "resolve" : "open"}">
        <span class="fd-story">${esc(copy)}</span></button>`:""}
      ${output ? `<button class="fd-output" type="button" data-do="file" data-idx="${files.indexOf(output)}">
        ${thumbnail}<span>${icon(cover ? "photo" : "file",16)}<b>${esc(output.name)}</b>${files.length > 1 ? " +" + (files.length-1) : ""}${icon("right",15)}</span></button>` : ""}
      ${showStep ? `<div class="fd-step"><span>${esc(plan.current?.title || "本轮步骤")}</span><b>${plan.done} / ${plan.total}</b></div>
        ${progress}` : ""}
      ${extra ? `<div class="fd-note">${esc(extra)}</div>` : ""}
      <div class="fd-footer">
        ${important ? `<span class="fd-status">${esc(r.status)}</span>` :
          `<span class="fd-time">${esc(stamp)}</span>`}
        ${r.group === "result" ? btn("accept","验收","check","fd-small") : ""}
        ${r.blocked && req ? btn("open","原文","","fd-small") : r.review?.active ? btn("review","监督中","shield","fd-small") : ""}
        ${showAction ? btn(action,primary,action==="resolve"?"wait":action==="open"?"right":"write",important?"fd-accent":"fd-soft") : btn("compose","追加","write","fd-link")}
      </div>`;
  }

  function visibleRows(list) {
    const live = list.filter(r => r.group === "live");
    const action = list.filter(r => r.group === "action");
    const later = list.filter(r => r.group === "later" || r.group === "result" || r.optional);
    const changed = digestDiff(list, leaving);
    const saved = list.filter(r => r.following || drafts.has(r.id) || book.projects.get(r.id)?.ideas.length);
    // Home shows one decision and at most three compact activity rows.
    // Never pad the screen with unrelated historical sessions.
    const main=[...new Set([...live,...saved].filter(r=>r.group!=="action"))].slice(0,action.length?2:3);
    return { home: main, action, live, later, changed };
  }

  function render() {
    if (dialog?.reconcile) dialog.reconcile();
    const groups=visibleRows(rows());
    const connected=isOnline();
    const count=groups.action.length;
    const totals=Object.fromEntries(["home","action","live","later"].map(k=>[k,groups[k].length]));
    const liveCount = totals.live;
    const time = api.syncedAt();
    board.classList.toggle("has-decision",Boolean(count));
    const priority=$("focusPriority");
    const top=tab==="home" && groups.action[0];
    priority.hidden=!top;
    if(top){
      const more=groups.action.length-1;
      update(priority,`<article class="fd-card is-action" data-id="${esc(top.id)}">${withCard(top)}</article>`+
        (more?btn("tab","另有 "+more+" 件待处理","right","fd-link",'data-tab="action"'):""));
    } else update(priority,"");
    const headline = !connected ? (time ? "正在重新连接" : "正在同步会话")
      : count ? `${countMark(count)}件事等你处理`
      : liveCount ? `${countMark(liveCount)}个任务进行中` : "暂无待办";
    board.classList.toggle("is-offline", !connected);
    const since = !connected ? (time ? ago(time) + "同步过，当前进度未知" : "等待电脑确认当前任务")
      : "";
    update($("focusLead"), `<div><h2>${headline}</h2>${since?`<div>${esc(since)}</div>`:""}</div>
      ${btn("digest", groups.changed.length ? "简报 " + groups.changed.length : "简报","clock","fd-subtle", 'aria-label="工作简报' + (groups.changed.length ? '，' + groups.changed.length + ' 个会话有变化' : '') + '"')}
      ${btn("composeGlobal","","write","fd-compose",'aria-label="下指令" title="下指令"')}`);
    const tabs = [["home","总览"],...(tab==="action"?[["action","待办"]]:[]),["live","进行中"],["later","稍后"]];
    update($("focusFilters"), tabs.map(([key, name]) => `<button type="button" aria-pressed="${key === tab}" data-do="tab" data-tab="${key}">${name}${key !== "home" && totals[key] ? `<span>${totals[key]}</span>` : ""}</button>`).join(""));
    if (tab === "all") return;
    const sorted = board.scrollTop > 24 ? stableRows(groups[tab], order) : groups[tab];
    order = sorted.map(r => r.id);
    const root = $("focusRows");
    const chosen = sorted.slice(0, shownCount);
    const anchor = [...root.children].find(node => node.getBoundingClientRect().bottom > board.getBoundingClientRect().top);
    const anchorTop = anchor?.getBoundingClientRect().top, previous = board.scrollTop;
    const keep = new Set(chosen.map(r => r.id));
    for (const [id, node] of cards) if (!keep.has(id)) { node.remove(); cards.delete(id); }
    chosen.forEach((r, i) => {
      let node = cards.get(r.id);
      if (!node) {
        node = document.createElement("article");
        node.dataset.id = r.id;
        cards.set(r.id, node);
      }
      node.className = (tab==="home"?"fd-compact":"fd-card")+" is-"+r.group;
      update(node, withCard(r));
      if (root.children[i] !== node) root.insertBefore(node, root.children[i] || null);
    });
    if (previous > 0 && anchor?.isConnected) board.scrollTop += anchor.getBoundingClientRect().top - anchorTop;
    root.classList.toggle("is-summary",tab==="home");
    const empty = { home: "可以开始新任务了", live: "当前没有运行中的任务",
      action: "暂时没有任务需要你介入", later: "暂无待跟进或待验收的会话" };
    let tail = "";
    if (tab === "home" && groups.live.length > chosen.length) {
      tail = btn("tab","查看全部进行中的任务","right","fd-link",'data-tab="live"');
    } else if (!chosen.length && !top && (tab !== "home" || connected)) {
      const hasLater = tab === "home" && groups.later.length;
      const label = hasLater ? "还有 " + groups.later.length + " 个会话可以回看" : empty[tab];
      const action = tab !== "home" ? "" : hasLater
        ? btn("tab", "查看稍后", "clock", "fd-link", 'data-tab="later"')
        : btn("new", "新会话", "plus", "fd-link");
      const emptyMark = connected
        ? `<span class="fd-empty-mark">${countRibbon}${icon(hasLater ? "clock" : "check",20)}</span>`
        : icon("clock",28);
      tail = `<div class="fd-empty">${emptyMark}
        <span>${connected ? label : "等电脑同步后再查看"}</span>${action}</div>`;
    } else if (sorted.length > shownCount) tail = btn("moreRows","展开更多","down");
    update($("focusTail"), tail);
    window.clearTimeout(timer);
    api.syncRunningIcons(board);
    timer = setTimeout(prefetch, 160);
  }

  function pick(next) {
    if (tab === "all") listScroll = scroll.scrollTop;
    if (next === "all") scroll.scrollTop = listScroll;
    tab = next;
    home.classList.toggle("focus-all", tab === "all");
    board.hidden = tab === "all";
    if (board.hidden && !state.showArchived) $("homeSessions").setAttribute("aria-current", "page");
    else $("homeSessions").removeAttribute("aria-current");
    switchView.innerHTML = icon(board.hidden ? "layers" : "wait", 20);
    switchView.title = board.hidden ? "返回专注概览" : "查看会话";
    switchView.setAttribute("aria-label", switchView.title);
    order = [];
    shownCount = 12;
    board.scrollTop = 0;
    refresh();
  }
  function digest() {
    const list=rows(), g=visibleRows(list);
    const selected = [...new Set([...g.action, ...g.changed])];
    show("工作简报", `<p class="fd-hint">${!isOnline() ? "离线，下面是上次同步的记录。" :
      leaving ? "自上次离开以来，共 " + g.changed.length + " 个会话有变化。" : "首次使用，先看当前任务。下次回来将列出新增变化。"}</p>
      <div class="fd-stack">${(selected.length ? selected : g.live.slice(0,4)).map(r => `<button type="button" class="fd-item" data-do="open" ${idAttr(r.id)}><b>${esc(titleOf(r.t))}</b><span>${esc(r.status)}</span>${icon("right",16)}</button>`).join("")}</div>
      <div class="fd-stack">
      ${btn("resolveFirst", "逐件处理待答复请求","wait","",state.pendingRequests.length ? "" : "hidden")}
      ${btn("markSeen","从现在重新记录变化","check")}
      ${btn("settings","提醒与监督设置","settings")}</div>
      <p class="fd-hint">只重置变化记录，未解决的请求仍会保留。</p>`);
  }
  function settings() {
    const modes = [["all","按原设置提醒","沿用通知中心的开关。"],["batch","汇总普通进度","普通回合结束只记入通知中心。"],
      ["focus","只提醒关键变化","另将明确标为可稍后答的追问静默收起。"]];
    show("专注设置", `<div class="fd-stack">${modes.map(([id, name, desc]) =>
      `<button class="fd-item" type="button" data-do="quiet" data-policy="${id}" aria-pressed="${book.policy === id}">
        <div><b>${name}</b><p>${desc}</p></div>${book.policy === id ? icon("check") : ""}</button>`).join("")}</div>
      <p class="fd-hint">仅对本机的专注模式生效。审批与异常仍按原设置提醒，其他设备不受影响。</p>
      <div class="fd-stack">
        <button type="button" data-do="thumbnails" class="fd-item"><b>本地附件缩略图</b><span>${book.preview ? "已开启" : "已关闭"}</span></button>
        ${btn("manage","监督记录 · " + reviews.filter(r => r.active).length + " 项进行中","shield")}
        ${btn("library","灵感与常用要求","flag")}
        ${btn("import","微信导入","wx")}
        ${btn("exit","切回 1.0","undo")}
      </div>`);
  }
  function exit() {
    const active = reviews.filter(r => r.active);
    if (!active.length) return api.leave();
    show("切回 1.0", `<p class="fd-hint">当前有 ${active.length} 项监督。只切换界面时，电脑继续工作。结束监督不会撤回已发出的指令。</p>
      ${active.map(item => `<div class="fd-target">${esc(item.title || "未命名会话")}</div>`).join("")}
      ${btn("leave","保留监督，切回 1.0","","fd-accent fd-wide")}
      ${btn("stopAll","结束监督并切回","shield","fd-wide fd-danger")}`, { active });
  }
  function panels() {
    return { capability, reviews, at: reviewTime };
  }
  async function fetchReviews() {
    if (!enabled || document.hidden || !state.sseConnected) return;
    if (reviewLoading) { reviewAgain = true; return reviewFlight; }
    const version = generation;
    reviewLoading = true;
    try {
      reviewFlight = api.get("/api/focus/reviews").catch(e => ({ error:e }));
      const data = await reviewFlight;
      if (data.error) throw data.error;
      if (version !== generation || !enabled) return;
      if (!Array.isArray(data.reviews)) throw new Error("监督列表暂不可用");
      reviews = data.reviews;
      capability = data.available ? "ready" : "off";
      reviewTime = Date.now();
      refresh();
    } catch (e) {
      if (version === generation) capability = e.status === 404 ? "old" : "offline";
    } finally {
      reviewLoading = false;
      if (reviewAgain) { reviewAgain = false; reviewChanged(); }
    }
  }
  function reviewChanged() {
    if (!enabled) return;
    clearTimeout(reviewTimer);
    reviewTimer = setTimeout(fetchReviews, 150);
  }

  const shared = {
    api, body, sheet, project, show, close, open, btn, label, openButton, idAttr, rows, find,
    active: page => enabled && page === dialog && page.scope === scope,
    enabled: () => enabled, scope: () => scope, book: () => book, save, refresh,
    detail, drafts, posts, isOnline, panels, fetchReviews,
  };
  const ops = createFocusActions(shared);

  function resolve(r) {
    const request = r?.requests.find(req => req.isBlocking !== false) || r?.requests[0];
    if (!request) return r ? open(r.id) : close();
    const key = api.approvalKey(request);
    const card = api.card(request);
    const current = show(r.blocked ? "等你决定" : "可以稍后回答", `${label(r)}
      <div id="focusRequest"></div>
      <div class="fd-row">${openButton(r)}${btn("nextRequest", "稍后处理","clock","fd-link")}</div>`,
      { request, reconcile() {
        if (current.busy) return;
        if (!state.pendingRequests.some(item => api.approvalKey(item) === key)) {
          close();
          toast("请求已处理或已更新，请核对最新内容");
          return;
        }
        const busy = api.answering(key);
        card.setAttribute("aria-busy", String(busy));
        for (const field of card.querySelectorAll("button,input")) field.disabled = busy || !isOnline();
      } });
    $("focusRequest").append(card);
    current.reconcile();
  }
  function nextRequest(req, skip) {
    const list = rows().filter(r => r.requests.length);
    const next = list.find(r => r.id !== req.threadId) || (!skip && list[0]);
    if (next) resolve(next);
    else close();
  }
  async function answer(el) {
    const current = dialog;
    const req = current?.request;
    if (!req || current.busy || api.answering(api.approvalKey(req)) || !isOnline()) return;
    const { aprReq, decision, acpReq, optId, declineReq } = el.dataset;
    let payload = { requestId: req.id };
    if (aprReq) payload.decision = decision;
    else if (acpReq) payload.optionId = optId;
    else if (declineReq) payload.decision = "decline";
    else {
      const answers = Object.create(null);
      for (const block of el.querySelectorAll(".q-block")) {
        const values = [...block.querySelectorAll("input:checked")].map(i => i.value);
        const extra = block.querySelector("[data-q-free]")?.value.trim();
        if (extra) values.push(extra);
        if (!values.length) return toast("请先回答每个问题");
        answers[block.dataset.qId] = { answers: values };
      }
      payload = { ...payload, decision:"accept", answers };
    }
    current.busy = true;
    const card = api.card(req);
    const status = document.createElement("p");
    status.className = "fd-hint";
    status.textContent = "等待电脑确认…";
    card.after(status);
    for (const ctrl of card.querySelectorAll("button,input")) ctrl.disabled = true;
    card.setAttribute("aria-busy", "true");
    const message = await api.answer(el, aprReq ? "/api/approval" : "/api/server-request", payload, req.threadId);
    current.busy = false;
    status.remove();
    if (dialog !== current) {
      if (!card.isConnected) {
        card.setAttribute("aria-busy","false");
        for (const ctrl of card.querySelectorAll("button,input")) ctrl.disabled = false;
      }
      return;
    }
    if (message) {
      toast(message);
      nextRequest(req, false);
    } else current.reconcile();
  }

  async function act(event) {
    const el = event.target.closest("button[data-do]");
    if (!el || el.disabled) return;
    const r = find(el.closest("[data-id]")?.dataset.id || dialog?.id);
    const command = el.dataset.do;
    switch (command) {
      case "close": return close();
      case "open": if (r) open(r.id); return;
      case "tab": return pick(el.dataset.tab);
      case "moreRows": shownCount += 12; return refresh();
      case "import": close(); return $("wechatImportBtn").click();
      case "new": close(); return $("newTaskFab").click();
      case "settings": return settings();
      case "quiet": book.policy = el.dataset.policy; save(); return settings();
      case "thumbnails": book.preview = !book.preview; save(); refresh(); return settings();
      case "exit": return exit();
      case "leave": return api.leave();
      case "digest": return digest();
      case "markSeen": if (!isOnline()) return toast("电脑尚未连接"); remember(); leaving = book.seen; close(); return;
      case "resolveFirst": return resolve(rows().find(row => row.requests.length));
      case "resolve": return resolve(r);
      case "nextRequest": if (!dialog.busy) nextRequest(dialog.request, true); return;
      case "file": {
        const item = r && detail(r)?.media[Number(el.dataset.idx)];
        if (!item || !isOnline()) return toast("请等电脑同步后再打开");
        close();
        return api.preview(item.filePath, { name: item.name, threadId: r.id, lineAnchor: item.lineAnchor });
      }
      default: return ops.act(command, r, el, dialog);
    }
  }
  switchView.onclick = () => pick(tab === "all" ? "home" : "all");
  for (const root of [board, sheet]) {
    root.addEventListener("click", e => {
      if (e.target === sheet) return close();
      const target = e.target.closest("[data-apr-req],[data-acp-req],[data-decline-req]");
      if (target) return void answer(target);
      void act(e).catch(e => toast(e.message || "请检查任务状态后再试"));
    });
  }
  sheet.addEventListener("submit", e => {
    e.preventDefault();
    if (e.target.matches("form[data-req-form]")) void answer(e.target);
  });
  board.addEventListener("error", e => { if (e.target.matches?.(".fd-thumb")) e.target.hidden = true; }, true);
  let scrollTimer;
  board.addEventListener("scroll", () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(prefetch, 200);
  }, { passive:true });
  board.innerHTML = `<div id="focusLead"></div><div id="focusList"><div id="focusPriority" hidden></div>
    <div id="focusFilters" role="group" aria-label="按状态查看"></div>
    <div id="focusRows"></div></div><div id="focusTail"></div>`;
  document.addEventListener("visibilitychange", () => {
    if (!enabled) return;
    home.classList.toggle("fd-away",document.hidden);
    if (document.hidden) { remember(); leaving = book.seen; return; }
    refresh();
    void fetchReviews();
  });
  window.addEventListener("pagehide", remember);
  let clock;
  function ready() {
    if (!enabled) return;
    selectBook();
    reviewChanged();
    refresh();
  }
  function disable() {
    if (!enabled) return;
    remember();
    enabled = false;
    generation++;
    close();
    clearTimeout(timer);
    clearTimeout(reviewTimer);
    clearTimeout(scrollTimer);
    clearInterval(clock);
    cards.clear();
    details.clear();
    $("focusRows").replaceChildren();
    update($("focusPriority"), "");
    home.classList.remove("focus-mode", "focus-all", "fd-sheet-open", "fd-away");
    scroll.scrollTop = savedScroll;
  }
  return {
    enabled: () => enabled, onBoard: () => enabled && tab !== "all", ready, reviewChanged, settings, close, exit, disable, refresh,
    synced() { if (enabled) refresh(); },
    quiet: n => enabled && shouldQuiet(n, book.policy, state.pendingRequests),
    protected: () => posts.size > 0 || drafts.size > 0 || [...heldDrafts.values()].some(map => map.size > 0),
    enable() {
      if (enabled) return;
      enabled = true;
      selectBook();
      savedScroll = listScroll = scroll.scrollTop;
      home.classList.add("focus-mode");
      home.classList.toggle("fd-away",document.hidden);
      $("focusClassic").hidden = switchView.hidden = false;
      pick("home");
      ready();
      clock = setInterval(() => {
        if (document.hidden) return;
        if (reviews.some(j => j.active) || (capability !== "old" && Date.now()-reviewTime > 60000)) void fetchReviews();
        if (Date.now()-api.syncedAt() > 24000 && !state.activeThreadId) void api.refresh();
        refresh();
      }, 15000);
    },
  };
}
