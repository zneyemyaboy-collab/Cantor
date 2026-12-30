import { titleOf, plain, turnSummary, suggestedCriteria, withCriteria, selfCheckText, parseDispatch } from "./mobile-focus-model.js?v=c6b78aa26d72";

// All writes use the paired transport's receipt handling. A rejected steer
// never becomes a queue item unless the owner explicitly chooses "排队".
export function createFocusActions(ctx) {
  const { api, body, project, show, close, open, btn, label, openButton, idAttr, rows, find,
    active, scope, book, save, refresh, detail, drafts, posts, isOnline, panels, fetchReviews } = ctx;
  const { $, toast, escape: esc, icon } = api;
  const uncertain = new Set();
  const sending = new Set();
  let batchInFlight = false;
  const key = (id) => JSON.stringify([scope(), id]);
  const clear = (page) => { if (active(page)) close(); };
  const fld = id => body.querySelector("#" + id);
  const word = r => esc([titleOf(r.t), api.providerName(r.t.provider)].join(" · "));
  const note = text => `<p class="fd-hint">${esc(text)}</p>`;
  const rowIcons = { compose:"write", criteria:"flag", review:"shield", resolve:"wait",
    interrupt:"stop", undoAccept:"undo", open:"expand", self:"check", file:"file" };
  const rowBtn = (cmd, name, hint, attrs = "") => `<button type="button" class="fd-item" data-do="${cmd}" ${attrs}>
    ${rowIcons[cmd] ? icon(rowIcons[cmd], 18, "fd-row-icon") : ""}<b>${esc(name)}</b>
    <span>${esc(hint)}</span>${icon("right",16)}</button>`;
  const targets = () => rows().filter(r => !r.t.partial);
  const go = (r, cmd, text, glyph, cls = "") => btn(cmd, text, glyph, cls, idAttr(r.id));
  function status(page, message, busy = false) {
    if (!active(page)) return;
    page.busy = busy;
    const output = body.querySelector("[data-status]");
    if (output) output.textContent = message;
    for (const field of body.querySelectorAll("button:not([data-keep]),textarea,input,select")) {
      if (busy) {
        if (!field.disabled) { field.disabled = true; field.dataset.held = "1"; }
      } else if (field.dataset.held) { delete field.dataset.held; field.disabled = false; }
    }
  }
  const output = '<div role="status" class="fd-feedback" data-status></div>';
  function edit(page, input, initial = "") {
    input.value = initial;
    input.addEventListener("input", () => {
      if (!active(page)) return;
      if (input.value) drafts.set(page.draft, input.value);
      else drafts.delete(page.draft);
      refresh();
    });
  }
  function assertConnected() {
    if (!isOnline()) throw new Error("电脑未连接，草稿已保留");
  }
  async function inspect(r) {
    assertConnected();
    if (r.t.partial) throw new Error("请先打开原会话核对状态");
    const data = await api.inspect(r.id);
    const t = data?.thread || data;
    if (t?.id !== r.id || t.archived || !find(r.id) || t.provider !== r.t.provider) throw new Error("会话已变化，请重新打开");
    if (t.desktopLive && t.live) throw new Error("当前任务归桌面控制，请先在电脑上处理");
    return { data, t };
  }
  function checkTarget(r, t, data, kind) {
    assertConnected();
    const now = find(r.id);
    if (!now || api.pending(r.id) || t.permissionMode !== (r.t.permissionMode || t.permissionMode)
        || (r.t.model && t.model && r.t.model !== t.model)
        || (t.cwd && r.t.cwd && t.cwd !== r.t.cwd)) throw new Error("设置或工作区已变化，请核对后再发送");
    if (r.blocked || now.blocked || data.pendingRequests?.some(p => p.isBlocking !== false) || t.blockingPendingCount) {
      throw new Error("请先处理当前审批或问题，再追加指令");
    }
    if (data.queuedTurns?.some(q => q.needsReview)) throw new Error("原会话有待核实的指令，请先核对队列");
    const permission = t.permissionMode || r.t.permissionMode;
    if (["turbo","full"].includes(permission)) {
      if (kind === "queue" || t.pendingCount || data.pendingRequests?.length || !fld("fdPower")?.checked) {
        throw new Error("高权限任务仅可在核对权限后单独发送，也可以进入原会话处理");
      }
    }
    if (kind === "now" && (now.running !== r.running || !!t.live !== r.running)) {
      throw new Error("任务运行状态已变化，请核对后重新提交");
    }
    if (kind === "now" && !r.running && (t.queuedCount || data.queuedTurns?.length || t.goalState?.active)) {
      throw new Error("已有后续任务，请使用排队或进入原会话");
    }
  }
  async function deliver(page, r, input, kind, attach) {
    const id = r.id, k = key(id);
    if (uncertain.has(k)) throw new Error("上次发送结果未确认，请先查看会话");
    if (sending.has(k)) throw new Error("已有指令在提交，请勿重复操作");
    if (!input.trim()) throw new Error("请先填写指令");
    if (/^\/goal(?:\s|$)/i.test(input.trim())) throw new Error("目标续跑请从原会话开启");
    sending.add(k);
    posts.add(k);
    try {
      const { data, t } = await inspect(r);
      if (!active(page)) throw new Error("操作已取消");
      checkTarget(r, t, data, kind);
      const expectedTurnId = api.turns(t);
      if (kind === "now" && r.running && t.provider === "codex" && (!expectedTurnId ||
          (page.turnId && expectedTurnId !== page.turnId))) throw new Error("轮次已变化或尚未同步，请核对后追加，或选择排队");
      const payload = {
        threadId: id, text: attach ? withCriteria(input, project(id).criteria) : input.trim(),
        model: t.model || "", effort: t.reasoningEffort || "", permissionMode: t.permissionMode || r.t.permissionMode || "workspace",
      };
      if (kind !== "queue" && r.running) Object.assign(payload, { steer: true, allowInterruptOnSteerFallback: false, expectedTurnId });
      const res = await api.post(kind === "queue" ? "/api/thread/queue" : "/api/turn", payload);
      if (res?.ok === false) throw new Error(res.message || "电脑未接受指令");
      api.changed(id);
      if (page.scope === scope()) {
        const p = project(id);
        p.lastAction = { at: Date.now(), text: kind === "queue" ? "电脑已接收排队指令" : res?.steered ? "已追加到本轮" : "电脑已接收指令" };
        delete p.accepted;
        for (const c of p.criteria) c.checked = false;
        if (page.draft && drafts.get(page.draft)?.trim() === input.trim()) drafts.delete(page.draft);
        save();
        refresh();
        return p.lastAction.text;
      }
      return "已提交";
    } catch (e) {
      if (e.uncertain) uncertain.add(k);
      if (["thread_busy","active_turn","writer_conflict","external_writer"].includes(e.code)) throw new Error("当前无法直接介入，可选择排队。原任务没有被打断。");
      throw e;
    } finally { sending.delete(k); posts.delete(k); }
  }
  function compose(r, extra = "", selfCheck = false) {
    const p = project(r.id);
    const draft = selfCheck ? "self:" + r.id : r.id;
    const old = drafts.get(draft) || "";
    const text = selfCheck ? old || selfCheckText : [old, extra].filter(Boolean).join("\n");
    if (extra) drafts.set(draft, text);
    const pending = uncertain.has(key(r.id));
    const power = ["full","turbo"].includes(r.t.permissionMode);
    const page = show(selfCheck ? "让执行者自检一次" : "追加指令", `${label(r)}
      ${r.review?.active ? note("发送新指令将停止本次独立复核，不会打断当前任务。") : ""}
      ${pending ? note("上次提交结果不确定，请在原会话核对。") + openButton(r) + btn("confirmAbsent","已核实没有送达","check") : ""}
      <div class="fd-input"><textarea id="focusText" rows="4" placeholder="补充要求，或记下一个想法…" aria-label="追加内容"></textarea></div>
      <div class="fd-row">
        ${p.criteria.length ? `<label class="fd-choice"><input id="fdInclude" type="checkbox" checked>附带 ${p.criteria.length} 条要求</label>` : ""}
        ${go(r,"criteria","项目要求","flag","fd-link")}
        ${btn("idea","存灵感","save","fd-link")}
      </div>
      ${!selfCheck && p.ideas.length ? `<details><summary>未发送的灵感 · ${p.ideas.length}</summary>${ideas(p)}</details>` : ""}
      ${power ? `<label class="fd-choice"><input type="checkbox" id="fdPower">按原会话的${r.t.permissionMode==="turbo"?"极速全自动":"完全访问"}权限发送，可能无需审批</label>` : ""}
      ${output}
      <div class="fd-row fd-foot">
        ${power ? "" : btn("queue","排队","clock","", pending ? "disabled" : "")}
        ${btn("send", r.running ? "立即追加" : "发送指令","arrow","fd-accent",pending ? "disabled" : "")}
      </div>
      ${note("排队会在当前任务结束后提交，空闲时可能立即开始。未发送的草稿只在当前页面保留。")}
      ${openButton(r)}`, { id: r.id, r, draft, turnId: detail(r)?.turnId });
    edit(page, fld("focusText"), text);
    if (!pending && !extra && !selfCheck) fld("focusText").focus({preventScroll:true});
  }
  function ideas(p) {
    return p.ideas.map((idea, i) => `<div class="fd-line fd-idea">
      ${btn("pasteIdea",idea,"plus","fd-link", `data-i="${i}"`)}
      ${btn("removeIdea","移除","","fd-link",`data-i="${i}"`)}</div>`).join("");
  }
  function globalCompose() {
    if (batchInFlight) return toast("正在核对上次分发的回执，稍后再打开");
    const choices = targets();
    const page = show("下指令", `<div class="fd-row fd-foot">${btn("new","新会话","plus") }${btn("library","灵感库","flag")}</div>
      <div class="fd-input"><textarea rows="3" id="focusText" aria-label="全局指令" placeholder="写下指令，再选择会话。&#10;分发时每行写「项目名：指令」"></textarea></div>
      <div class="fd-row">${btn("split","分给多个项目","layers","fd-link")}${btn("idea","存灵感","save","fd-link")}</div>
      <h3>选一个会话继续编辑</h3>
      <input id="focusFind" type="search" class="fd-field" placeholder="搜索项目" aria-label="搜索项目">
      <div class="fd-stack" id="focusTargets"></div>`, { draft: "*" });
    edit(page, fld("focusText"), drafts.get("*") || "");
    const paint = () => {
      const q = fld("focusFind").value.trim().toLowerCase();
      fld("focusTargets").innerHTML = choices.filter(r => titleOf(r.t).toLowerCase().includes(q)).map(r =>
        rowBtn("choose",titleOf(r.t),api.providerName(r.t.provider),idAttr(r.id))).join("") || note("没有匹配的会话");
    };
    fld("focusFind").oninput = paint;
    paint();
  }
  function split() {
    const text = fld("focusText").value;
    const choices = targets();
    const lines = parseDispatch(text, choices.map(r => r.t));
    if (!lines.length || lines.length > 6) return toast("每次请填写 1 至 6 条指令，每行一条");
    const page = show("核对分发对象", `${note("仅发给下方选中的会话。逐条排队，空闲时可能立即执行。不会附带其他项目的数据。")}
      ${lines.map((line,i) => `<div class="fd-batch">
        <select class="fd-field" aria-label="第 ${i+1} 条的目标会话"><option value="">选择会话</option>
        ${choices.map(r => `<option value="${esc(r.id)}" ${line.id===r.id?"selected":""}>${word(r)}</option>`).join("")}</select>
        <textarea class="fd-field" aria-label="第 ${i+1} 条指令" rows="2">${esc(line.text)}</textarea><small></small></div>`).join("")}
      ${output}<div class="fd-row fd-foot">${btn("composeGlobal","返回编辑") }${btn("dispatch","确认排队","check","fd-accent")}</div>`, { choices });
    // Keep a copy of this batch independent of dialog lifetime. A late receipt
    // must remove the accepted item even after the owner has dismissed the sheet.
    const controls = [...body.querySelectorAll(".fd-batch")];
    const keep = () => {
      if (page.scope !== scope()) return;
      const remaining = controls.filter(el => !el.dataset.sent).map(el => {
        const r = choices.find(c => c.id === el.querySelector("select").value);
        return (r ? titleOf(r.t) + "：" : "") + el.querySelector("textarea").value;
      }).join("\n");
      if (remaining) drafts.set("*", remaining);
      else drafts.delete("*");
    };
    for (const input of body.querySelectorAll("select,textarea")) input.oninput = keep;
    page.keep = keep;
  }
  async function dispatch(page) {
    const batch = [...body.querySelectorAll(".fd-batch")].filter(el => !el.dataset.sent).map(el => ({
      el, r: page.choices.find(r => r.id === el.querySelector("select").value), text: el.querySelector("textarea").value.trim(),
    }));
    if (!batch.length || batch.some(x => !x.r || !x.text)) return toast("请核对每一项的目标和内容");
    if (new Set(batch.map(x => x.r.id)).size < batch.length) return toast("请合并同一会话的内容，避免重复提交");
    let n = 0;
    page.keep();
    status(page, "逐条等电脑确认…", true);
    for (const {el,r,text} of batch) {
      if (!active(page)) break;
      try {
        const result = await deliver(page, r, text, "queue", false);
        n++;
        el.dataset.sent = "1";
        el.querySelector("small").textContent = result;
        for (const input of el.querySelectorAll("select,textarea")) delete input.dataset.held;
        page.keep();
      } catch (e) {
        el.querySelector("small").textContent = e.message;
        if (e.uncertain || !isOnline()) break;
      }
    }
    if (!active(page)) return;
    status(page, "已确认 " + n + " / " + batch.length + " 条");
    if (n === batch.length) {
      drafts.delete("*");
      body.querySelector('[data-do="dispatch"]').hidden = true;
    }
  }
  function library() {
    const favorite = book().favorites;
    show("灵感与常用要求", `${note("只保存在当前设备的这条线路，不会自动发送。点灵感内容继续编辑。")}
      <div class="fd-stack">${[...book().projects].filter(([,p]) => p.ideas.length).map(([id,p]) => {
        const r = find(id);
        return `<div class="fd-library" ${idAttr(id)}><strong>${esc(r ? titleOf(r.t) : id === "*" ? "未指定项目" : "列表外的会话")}</strong>
          ${ideas(p)}</div>`;
      }).join("") || note("暂时没有保存的灵感")}</div>
      <h3>常用要求</h3>${favorite.map((text,i) => `<div class="fd-line fd-idea"><span>${esc(text)}</span>
        ${btn("unstar","移除","","fd-link",`data-i="${i}"`)}</div>`).join("") || note("在项目要求里收藏后，可用于其他项目。") }`);
  }

  function criteria(r) {
    const p = project(r.id);
    const latest = detail(r)?.ask || "";
    const suggestions = new Set([...book().favorites, ...suggestedCriteria(latest + "\n" + (drafts.get(r.id) || ""), p.criteria)]);
    const options = [...suggestions].filter(s => !p.criteria.some(c => c.text === s)).slice(0,8);
    const page = show("项目要求", `${label(r)}
      ${note("勾选代表你已核实。新指令会重置勾选。添加要求只保存在本机，随下次指令或新复核生效。")}
      <div class="fd-stack">
        ${p.criteria.map((c,i) => `<div class="fd-criterion">
          <label class="fd-choice"><input type="checkbox" data-check="${i}" ${c.checked ? "checked":""}>${esc(c.text)}</label>
          <div>${btn("star",book().favorites.includes(c.text)?"已收藏":"收藏","","fd-link",`data-i="${i}"`)}
          ${btn("drop","移除","","fd-link",`data-i="${i}"`)}</div></div>`).join("")}
      </div>
      <div class="fd-row"><input class="fd-field" id="criterionText" maxlength="180" placeholder="增加一条可验证的要求" aria-label="新增项目要求">
        ${btn("add","添加","plus","fd-soft")}</div>
      ${options.length ? `<h3>可选要求</h3><div class="fd-stack">${options.map((s,i)=>btn("suggest",s,"plus","fd-suggestion",`data-i="${i}"`)).join("")}</div>` : ""}
      <div class="fd-row fd-foot">${go(r,"compose","追加指令","write") }${go(r,"review","设置监督","shield","fd-accent")}</div>`,
      { id: r.id, options, draft:"criteria:" + r.id });
    edit(page, fld("criterionText"), drafts.get(page.draft) || "");
    fld("criterionText").onkeydown = e => { if (e.key === "Enter" && !e.isComposing) body.querySelector('[data-do="add"]').click(); };
    for (const input of body.querySelectorAll("[data-check]")) input.onchange = () => {
      p.criteria[Number(input.dataset.check)].checked = input.checked;
      save();
    };
  }
  function addCriterion(r, value) {
    const text = value.trim();
    if (!text) return toast("请填写验收要求");
    const p = project(r.id);
    if (p.criteria.some(c => c.text === text)) return toast("已经在清单里了");
    if (p.criteria.length >= 12) return toast("最多 12 条，请先合并相近要求");
    p.criteria.push({text,checked:false});
    if (drafts.get("criteria:" + r.id)?.trim() === text) drafts.delete("criteria:" + r.id);
    save();
    refresh();
    criteria(r);
  }
  function more(r) {
    const p = project(r.id), data = detail(r);
    const list = data?.media || [];
    const buttons = [
      ["compose","追加或记灵感",p.ideas.length ? p.ideas.length + " 条灵感" : ""],
      ["criteria","项目要求",p.criteria.length ? p.criteria.filter(c=>c.checked).length+" / "+p.criteria.length : "未设置"],
      ["review","质量监督",r.review?.message || "按需开启"],
      ...(r.requests.length ? [["resolve","处理请求",r.requests.length+" 条"]] : []),
      ...(r.running && !r.t.desktopLive ? [["interrupt","停止本轮","需确认"]] : []),
      ...(r.collected ? [["undoAccept","撤回收下",""]] : []),
      ["open","打开完整会话",""],
    ];
    show("任务操作", `${label(r)}${p.lastAction ? note(p.lastAction.text + " · " + api.time(Math.floor(p.lastAction.at/1000))) : ""}
      <div class="fd-stack">${buttons.map(([cmd,text,sub])=>rowBtn(cmd,text,sub)).join("")}</div>
      ${list.length ? `<h3>本轮文件</h3><div class="fd-stack">${list.map((m,i)=>rowBtn("file",m.name,m.label || "查看", `data-idx="${i}"`)).join("")}</div>` : ""}`, {id:r.id});
  }

  const levels = [
    ["inspect","仅复核","独立模型对照回复与要求，列出证据和缺口。",0],
    ["repair","自动纠偏","有明确遗漏时让原会话返修，再复核一次。",1],
    ["polish","主动优化","允许一次小幅优化，要求提供前后对比。",2],
    ["delegate","有限托管","按要求逐轮检查和返修，达标或遇到选择即停。",3],
  ];
  function report(review) {
    const left = Math.max(0,Math.ceil((review.deadline-Date.now())/60000));
    return `<div class="fd-report">
      <b>${esc(review.message)}</b>
      <p>返修 ${review.rounds} / ${review.limit} 轮 ${review.active ? " · 剩余 " + left + " 分钟" : " · 监督已结束"}</p>
      ${review.evidence ? note("原文依据 · " + review.evidence) : ""}
      ${review.missing ? note("仍待核对 · " + review.missing) : ""}
      <details><summary>查看过程</summary>${review.log.map(x=>note(new Date(x.at).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit"})+"  "+x.message)).join("")}</details>
    </div>`;
  }
  function manage() {
    const list = panels().reviews.slice().sort((a,b) => b.updatedAt-a.updatedAt);
    show("监督记录", `${note("仅列出当前电脑进程近 24 小时的复核。电脑服务重启后不会自动续发。")}
      ${list.map(j => `<section class="fd-record" ${idAttr(j.threadId)}><strong>${esc(j.title)}</strong>${report(j)}
        <div class="fd-row">${find(j.threadId) ? btn("open","打开会话","right","fd-link") : ""}
        ${j.active ? btn("stopReview","停止监督","stop","",`data-review="${esc(j.id)}"`) : ""}</div></section>`).join("") || note("还没有独立复核记录")}
      ${output}${btn("reloadReviews","刷新记录","refresh","fd-wide")}`);
  }
  async function review(r) {
    const initial = show("质量监督", label(r) + note("正在核对电脑端状态…"), { id:r.id });
    await fetchReviews();
    if (!active(initial)) return;
    const {reviews,capability} = panels();
    const current = reviews.find(j=>j.threadId===r.id);
    const p = project(r.id);
    const canRepair = r.t.permissionMode === "workspace" && !!p.criteria.length;
    const unavailable = {
      old:"此电脑进程尚未加载独立复核。可先让原会话自检，电脑服务下次正常更新后再启用独立复核。",
      off:"电脑上的独立复核模型未启用，可先让原会话自检。",
      offline:"未能连接复核服务，请稍后刷新。", unknown:"尚未确认电脑的复核能力，请稍后刷新。",
    };
    const form = capability === "ready" ? `<details class="fd-policy"><summary id="fdReviewSummary">仅复核 · 30 分钟</summary><div class="fd-stack">
      ${levels.map(([value,title,desc],i)=>`<label class="fd-mode"><input name="focusLevel" type="radio" value="${value}" ${i===0 ? "checked" : !canRepair ? "disabled" : ""}>
        <div><b>${title}</b><p>${desc}</p></div></label>`).join("")}
      </div>
      ${!canRepair ? note("自动返修需要已有工作区权限及至少一条项目要求。这里不会替你改权限。") : ""}
      <div class="fd-limits">
        <label>监督时限<select id="focusDeadline"><option value="10">10 分钟</option><option value="30" selected>30 分钟</option><option value="60">60 分钟</option></select></label>
        <label>返修上限<select id="focusLimit"><option value="0">不返修</option></select></label>
      </div>
      </details>${note("后台模型会读取本次要求和近期回复，消耗模型额度。请自行确认最终成果。")}
      ${output}${btn("startReview",r.running ? "本轮结束后复核" : "复核当前结果","shield","fd-wide fd-accent")}`
      : note(unavailable[capability]) + btn("review","重新检查","refresh","fd-wide") + output;
    const page = show("质量监督", `${label(r)}
      ${current ? report(current) : ""}
      ${current?.status === "needs_owner" && current.missing ? btn("revise","按缺口拟一条修改意见","write","fd-wide fd-soft") : ""}
      ${current?.active ? output + btn("stopReview","停止本次监督","stop","fd-wide",`data-review="${esc(current.id)}"`) + note("原任务会继续运行。") :
        `<div class="fd-stack">${rowBtn("criteria","项目要求",p.criteria.length+" 条")}
          ${rowBtn("self","让执行者自检一次","先看指令")}</div>
          <h3>独立复核</h3>${form}`}
      <div class="fd-row">${openButton(r)}${btn("manage","监督记录","clock","fd-link")}</div>`,
      { id:r.id, r, review:current });
    const summary=()=>{
      const chosen=body.querySelector('[name="focusLevel"]:checked');
      if(!chosen)return;
      const limit=Number(fld("focusLimit").value);
      fld("fdReviewSummary").textContent=levels.find(x=>x[0]===chosen.value)[1]+" · "+fld("focusDeadline").value+" 分钟"+(limit?" · 最多返修 "+limit+" 轮":"");
    };
    if(fld("focusDeadline")){fld("focusDeadline").onchange=summary;fld("focusLimit").onchange=summary;}
    for (const radio of body.querySelectorAll('[name="focusLevel"]')) radio.onchange = () => {
      const limit = levels.find(x=>x[0]===radio.value)[3];
      fld("focusLimit").innerHTML = limit ? Array.from({length:limit},(_,i)=>`<option value="${i+1}" ${i+1===limit?"selected":""}>${i+1} 轮</option>`).join("")
        : '<option value="0">不返修</option>';
      summary();
      body.querySelector('[data-do="startReview"]').textContent = limit ? "授权本次监督与返修" : "仅复核本轮";
    };
    page.turnId = detail(r)?.turnId;
  }
  async function startReview(page) {
    const r = page.r;
    const mode = body.querySelector('[name="focusLevel"]:checked').value;
    const criteria = project(r.id).criteria.map(c=>c.text);
    const minutes = Number(fld("focusDeadline").value);
    const maxRounds = Number(fld("focusLimit").value);
    status(page,"正在核对本轮和权限…",true);
    const { t } = await inspect(r);
    if (!active(page)) return;
    const expectedTurnId = turnSummary(t).turnId;
    if (!expectedTurnId || (page.turnId && expectedTurnId!==page.turnId) || api.pending(r.id)) throw new Error("当前轮次有变动，请核对后再试");
    const response = await api.post("/api/focus/reviews", { action:"start", threadId:r.id, expectedTurnId, criteria, mode, minutes, maxRounds });
    if (response?.ok === false) throw new Error(response.message || "监督未启动");
    await fetchReviews();
    if (active(page)) { clear(page); toast("电脑已接收本次监督"); }
  }
  async function stopReview(page, id, threadId) {
    status(page, "等待电脑确认…", true);
    assertConnected();
    await api.post("/api/focus/reviews", { action:"stop", id, threadId });
    await fetchReviews();
    clear(page);
    toast("监督已停止，原任务未中断");
  }
  async function interrupt(r) {
    const current = show("核对当前轮次", label(r) + note("正在确认电脑上的当前任务…"), { id:r.id });
    const {t} = await inspect(r);
    if (!active(current)) return;
    const turnId = api.turns(t);
    if (!turnId || !t.live) return show("请在会话中停止",label(r) + note("当前轮次无法安全定位，不会发送停止请求。") + openButton(r));
    show("停止本轮执行？", label(r) + note("将中断当前任务及其监督，保留会话和已有文件。队列仍按原规则运行。") + output +
      btn("confirmStop","停止这一轮","stop","fd-wide fd-danger"),{id:r.id,turnId});
  }
  function accept(r) {
    if (!isOnline() || !detail(r) || r.group !== "result") return open(r.id);
    show("确认收下", label(r) + note(plain(detail(r).last,350) || "请打开会话确认成果。") +
      (project(r.id).criteria.length ? go(r,"criteria","核对项目要求","flag","fd-wide") : "") +
      go(r,"compose","追加修改意见","write","fd-wide") +
      note("收下会从待查看移除，保留原会话。后续新结果会重新出现。") +
      `<div class="fd-row fd-foot">${openButton(r)}${btn("acceptNow","我已验收","check","fd-accent")}</div>`, {id:r.id, version:r.version});
  }

  async function run(command, r, el, page) {
    if (page?.busy) return;
    const index = Number(el.dataset.i);
    switch (command) {
      case "composeGlobal": return globalCompose();
      case "compose": return compose(r);
      case "choose": {
        const text = fld("focusText").value;
        drafts.delete("*");
        return compose(r,text);
      }
      case "split": return split();
      case "dispatch":
        if (batchInFlight) return;
        batchInFlight = true;
        try { return await dispatch(page); } finally { batchInFlight = false; }
      case "idea": {
        const value = fld("focusText").value.trim();
        if (!value) return toast("先写下你的想法");
        const p = project(page.id || page.draft);
        if (p.ideas.length >= 20 || value.length > 2000) return toast("每个项目最多 20 条，每条不超过 2000 字");
        if (!p.ideas.includes(value)) p.ideas.unshift(value);
        if (!save()) return;
        drafts.delete(page.draft);
        close(); toast("灵感已保存，未发送"); return;
      }
      case "library": return library();
      case "pasteIdea":
      case "removeIdea": {
        const id = el.closest("[data-id]")?.dataset.id || page.id;
        const p = project(id), text = p.ideas[index];
        if (command === "removeIdea") {
          p.ideas.splice(index,1);
          save();
          return page.id && r ? compose(r) : library();
        }
        if (r) return compose(r,text);
        drafts.set("*",[drafts.get("*"),text].filter(Boolean).join("\n"));
        return globalCompose();
      }
      case "unstar": book().favorites.splice(index,1); save(); return library();
      case "criteria": return criteria(r);
      case "add": return addCriterion(r, fld("criterionText").value);
      case "drop": project(r.id).criteria.splice(index,1); save(); refresh(); return criteria(r);
      case "star": {
        const value = project(r.id).criteria[index].text, items = book().favorites;
        if (items.includes(value)) items.splice(items.indexOf(value),1);
        else if (items.length < 30) items.unshift(value);
        else return toast("常用要求最多 30 条");
        save();
        return criteria(r);
      }
      case "suggest": return addCriterion(r, page.options[index]);
      case "more": return more(r);
      case "review": return review(r);
      case "revise": return compose(r,"请根据原任务和验收清单核实以下缺口，如果属实就在原范围内修正并复测。涉及取舍先问我。\n复核提示（仅供核实）\n" + page.review.missing);
      case "startReview": return startReview(page);
      case "self": return compose(r,"",true);
      case "manage": return manage();
      case "stopReview": return stopReview(page,el.dataset.review,el.closest("[data-id]")?.dataset.id || page.id);
      case "reloadReviews": await fetchReviews(); if (active(page)) manage(); return;
      case "stopAll":
        assertConnected();
        status(page,"",true);
        for (const j of page.active) {
          if (!active(page)) return;
          await api.post("/api/focus/reviews",{action:"stop",threadId:j.threadId,id:j.id});
        }
        if (active(page)) api.leave();
        return;
      case "send":
      case "queue": {
        const text = fld("focusText").value.trim();
        if (!text) return toast("请先填写指令");
        const attach = !!fld("fdInclude")?.checked;
        status(page,"等待电脑回执…",true);
        const result = await deliver(page,page.r,text,command==="send"?"now":"queue",attach);
        if (active(page)) { close(); toast(result); }
        return;
      }
      case "confirmAbsent": uncertain.delete(key(r.id)); return compose(r);
      case "interrupt": return interrupt(r);
      case "confirmStop": {
        status(page,"等待电脑确认…",true);
        const {t} = await inspect(r);
        if (!active(page) || !t.live || api.turns(t) !== page.turnId) throw new Error("当前轮次已改变，未停止任务");
        await api.post("/api/interrupt",{threadId:r.id,turnId:page.turnId});
        api.changed(r.id); clear(page); toast("已提交停止请求"); return;
      }
      case "accept": return accept(r);
      case "acceptNow":
        if (!isOnline() || r?.version !== page.version || r?.group !== "result") return toast("结果已变化，请重新查看");
        project(r.id).accepted = r.version;
        save(); close(); toast("已收下，会话仍保留"); return;
      case "undoAccept": delete project(r.id).accepted; save(); close(); return;
    }
  }
  return {
    async act(command, r, el, page) {
      try {
        if (!r && (page?.id || el.closest("[data-id]")) &&
            !["removeIdea","pasteIdea","stopReview","unstar"].includes(command)) throw new Error("会话已更新，请重新打开");
        await run(command,r,el,page);
      } catch (e) {
        if (e.uncertain) void fetchReviews();
        if (page && active(page)) {
          status(page,e.message);
          if (e.uncertain) {
            for (const node of body.querySelectorAll('[data-do="send"],[data-do="queue"],[data-do="startReview"]')) node.disabled = true;
          }
        }
        toast(e.message || "操作未确认，请回到原会话核对");
      }
    },
  };
}
