import { makeDotClient, newDotRequestId } from "./dot-wire.js?v=b3bd20f8f778";
import { canRememberDevice, createDevice, deviceRecord, normalizeDotPin, pairDot, reconnectDot } from "./dot-device.js?v=741b17235f28";
import { parseDotPreview, previewCard, withDotSummary } from "./dot-preview.js?v=e0d76c334e01";

const conditions = {
  ready: "已连接 · 后台可发", foreground: "正在等待电脑收起 Dot", draft: "电脑有未发草稿，已暂停发送",
  local: "电脑已接管，手机暂停发送", manual: "请在电脑切走 Dot 标签页",
  attachment: "电脑上有附件或引用，已暂停", dialog: "请在电脑处理弹窗后继续",
  busy: "正在等待 Dot", unavailable: "正在确认电脑状态…", uncertain: "请核对电脑上的本次对话",
  changed: "页面已变化，请重新绑定"
};
const receipts = {
  submitted: "电脑已收到，正在核对网页…", confirmed: "已在网页看到你的消息，等待回复…",
  replying: "Dot 正在回复…", answered: "",
  rejected: "扩展未点击发送，已保留手机草稿。", uncertain: "未收到发送回执。请先核对网页，不要重发。"
};
const pausedHints = {
  local: "在电脑的 Cantor · Dot 扩展点「交回手机」即可继续。",
  manual: "Dot 在固定、分组、分屏或全屏中时，请手动切换到同一窗口的其他标签页。",
  draft: "请在电脑上处理草稿。手机不会读取、覆盖或代发。"
};
function receiptText(receipt, state) {
  if (receipt?.stage === "rejected") {
    const why = {
      local:"电脑正在操作", foreground:"窗口回到前台或后台检查失效", newRow:"网页出现了新消息",
      edited:"输入框内容变化", timeout:"写入确认超时", dialog:"网页弹出了对话框",
      attachment:"电脑出现附件或引用", busy:"网页未准备好", draft:"电脑已有草稿"
    }[receipt.reason];
    return (why ? why + "。" : "") + receipts.rejected + (state === "draft" ? "请检查电脑输入框。" : "");
  }
  if (receipt?.stage === "uncertain") {
    if (["noReply","echoChanged","replyChanged"].includes(receipt.reason))
      return "已看到你的消息，但无法继续匹配回复。请核对原网页后重新绑定。";
    if (receipt.reason === "afterClick") return "已点击发送，但未能核对消息。请查看原网页，不要重发。";
    return "未能确认网页回显。请先核对电脑输入框和对话，再重新绑定。";
  }
  return pausedHints[state] || receipts[receipt?.stage] || "";
}
const mark = '<img src="./dot-avatar.svg?v=6134ea2ab579" width="72" height="72" alt="" draggable="false">';
const icon = path => '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">'+path+'</svg>';
const cross = icon('<path d="m6 6 12 12M6 18 18 6"/>');

function template() {
  return `
  <header class="cd-top">
    <button type="button" class="cd-icon" data-cd="back" aria-label="返回会话列表">${icon('<path d="m14.5 5-7 7 7 7"/>')}</button>
    <div class="cd-head">
      <div class="cd-avatar">${mark}</div>
      <div class="cd-caption"><h2 id="dotHeading">Dot</h2><span data-cd="state" role="status"></span></div>
    </div>
    <div class="cd-options" data-cd="options" hidden>
      <button type="button" class="cd-icon" data-cd="more" aria-label="对话选项" aria-expanded="false" aria-controls="dotMenu">
        ${icon('<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.65"/><circle cx="12" cy="12" r="1.65"/><circle cx="19" cy="12" r="1.65"/></g>')}
      </button>
      <section class="cd-menu" id="dotMenu" data-cd="menu" aria-label="连接信息" hidden>
        <div class="cd-menu-head">${icon('<rect x="2.5" y="4" width="19" height="13" rx="3"/><path d="M12 17v3M8 20h8"/>')}
          <div><strong data-cd="connection"></strong><small data-cd="mode"></small></div>
        </div>
        <button type="button" data-cd="end">${icon('<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M10 12h11m-4-4 4 4-4 4"/>')}断开连接</button>
      </section>
    </div>
  </header>
  <section class="cd-center" data-cd="welcome">
    <div class="cd-card"><div class="cd-mark">${mark}</div>
      <h3 data-cd="title">连接 Dot</h3><p data-cd="hint" role="status">正在检查连接…</p>
      <form data-cd="pair" hidden autocomplete="off">
        <label class="cd-sr" for="cantorDotCode">一次性配对码</label>
        <input id="cantorDotCode" data-cd="pin" type="text" inputmode="numeric" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" maxlength="32" placeholder="8 位配对码" />
        <label data-cd="rememberRow" class="cd-option" hidden>
          <span data-cd="rememberText">长期信任此手机</span><input type="checkbox" data-cd="remember" role="switch">
        </label>
        <small data-cd="keepHint" hidden></small>
        <button data-cd="link" class="cd-action" type="submit" disabled>连接 Dot</button>
      </form>
      <button class="cd-action" data-cd="again" type="button" hidden>重新检查</button>
      <p class="cd-privacy">请勿分享配对码。置顶提醒独立运行。</p>
    </div>
  </section>
  <div data-cd="chat" class="cd-chat" hidden>
    <section data-cd="log" class="cd-log" aria-label="本次对话" role="log" aria-live="polite" aria-relevant="additions text"></section>
    <div class="cd-bottom">
      <button type="button" data-cd="jump" class="cd-icon" hidden aria-label="回到最新消息">${icon('<path d="M12 4v16m-7-7 7 7 7-7"/>')}</button>
      <div class="cd-receipt" data-cd="receipt" role="status"></div>
      <div class="cd-composer">
        <section class="cd-preview" data-cd="card" hidden aria-live="polite">
          <button type="button" data-cd="dismiss" aria-label="收起预览">${cross}</button>
          <b data-cd="source"></b><div data-cd="preview"></div>
          <small data-cd="limited"></small>
          <label class="cd-option" data-cd="attachRow" hidden>
            <span>下条消息附上摘要</span><input type="checkbox" data-cd="attach" role="switch">
          </label>
        </section>
        <div class="cd-sources" data-cd="sources" role="group" aria-label="选择置顶来源" hidden>
          <button type="button" data-cd="wechat" aria-pressed="true">微信</button>
          <button type="button" data-cd="qq" aria-pressed="false">QQ</button>
          <small>仅查本机置顶预览</small>
        </div>
        <form class="cd-editor" data-cd="composer" autocomplete="off">
          <button type="button" data-cd="plus" aria-label="查询微信或 QQ 置顶预览" aria-expanded="false">
            ${icon('<path d="M5 12h14M12 5v14"/>')}
          </button>
          <textarea rows="1" data-cd="draft" placeholder="发消息给 Dot" aria-label="发消息给 Dot" maxlength="4000" autocomplete="off" autocorrect="off" spellcheck="false"></textarea>
          <input data-cd="contact" hidden placeholder="置顶联系人或群名" aria-label="置顶联系人或群名" maxlength="80" enterkeyhint="search" autocomplete="off">
          <button type="submit" data-cd="send" aria-label="发送给 Dot" disabled>
            ${icon('<path d="M12 20V4m-7 7 7-7 7 7"/>')}
            ${icon('<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>')}
          </button>
        </form>
      </div>
      <small data-cd="destination" role="status"></small>
    </div>
  </div>
  <section class="cd-center cd-cover" data-cd="cover" hidden>
    <div class="cd-card"><div class="cd-mark">${mark}</div>
      <h3 data-cd="coverTitle">对话已隐藏</h3><p data-cd="coverHint"></p>
      <button class="cd-action" data-cd="confirm" type="button">继续查看</button>
      <button class="cd-cancel" data-cd="cancel" type="button" hidden>取消</button>
    </div>
  </section>`;
}

export function createDotPage({ root, launch, base, get }) {
  if (!root || !launch || !root.showModal || window.self !== window.top) return null;
  root.innerHTML = template(); // fixed, local UI only. All remote text goes to textContent.
  const el = key => root.querySelector('[data-cd="' + key + '"]');
  let client, target, watching, checking = 0, sending = false, rev = -1, online = false;
  let view, awaiting, cover = "", preservedDraft = "", renderKey = "";
  let pairBusy = false, retryTimer;
  let finding=false, source="wechat", openQueued=false;
  let resumable=false, noticeId="", localCard=null, cardVersion=0;
  const supportsKeep=()=>!!target?.capabilities?.includes("dot-device-v1");
  const supportsTrust=()=>supportsKeep() && canRememberDevice() && target.capabilities.includes("dot-trust-v1");
  let permanent=false;
  let missingSince=0;
  const active = () => root.open && !root.hidden && !document.hidden && !cover;
  const draft = el("draft"), log = el("log"), pin = el("pin");
  const contact=el("contact");

  function menu(open) {
    el("menu").hidden=!open;
    el("more").setAttribute("aria-expanded", String(open));
  }
  function showState(label,ready=false) {
    root.dataset.hint=String(!ready && !!label);
    el("state").textContent=ready ? "" : label;
    el("connection").textContent=label;
    el("connection").dataset.ready=String(ready);
    el("more").title=label || "对话选项";
  }
  function nearEnd() {
    return log.scrollHeight-log.clientHeight-log.scrollTop < 68;
  }
  function alignLog(stick) {
    if (!active() || el("chat").hidden) return;
    if (stick) log.scrollTop=log.scrollHeight;
    el("jump").hidden=nearEnd();
  }
  function lookupMode(on) {
    const stick=nearEnd();
    finding=on;
    root.dataset.lookup=String(on);
    el("plus").setAttribute("aria-expanded",String(on));
    el("plus").setAttribute("aria-label",on?"返回消息输入":"查询微信或 QQ 置顶预览");
    el("sources").hidden=contact.hidden=!on;
    draft.hidden=on;
    if (!on) contact.value="";
    updateComposer();
    alignLog(stick);
  }
  function lookupSource(next) {
    source=next;
    for (const key of ["wechat","qq"]) el(key).setAttribute("aria-pressed",String(key===next));
    contact.focus({preventScroll:true});
  }

  function updateComposer() {
    const atEnd=nearEnd();
    const preview=finding || parseDotPreview(draft.value);
    el("destination").textContent=finding ? "" : preview ? "仅查 Cantor 已采集的置顶预览，不发送给 Dot" :
      el("attach").checked && localCard?.summary ? "将问题和提醒摘要一起发送给 Dot" : "";
    el("send").setAttribute("aria-label",preview ? "查询置顶预览" : "发送给 Dot");
    el("send").dataset.search=String(!!preview);
    draft.readOnly = contact.readOnly = !!awaiting || sending;
    el("plus").disabled=!!awaiting || sending || !online;
    el("send").disabled = !client || !active() || !online || sending || !!awaiting ||
      (!preview && view?.state !== "ready") || !(finding ? contact : draft).value.trim();
    if (!finding && !el("chat").hidden) {
      draft.style.height = "auto";
      draft.style.height = Math.min(138, Math.max(24, draft.scrollHeight)) + "px";
    }
    el("link").disabled = pairBusy || !/^[0-9]{8}$/.test(normalizeDotPin(pin.value));
    alignLog(atEnd);
  }
  function renderCard() {
    const atEnd=nearEnd();
    const visible=!!localCard && active() && !!client;
    el("card").hidden=!visible;
    for (const [field,content] of [["source",localCard?.label],["preview",localCard?.body],["limited",localCard?.hint]]) {
      const node=el(field);
      const next=visible && content ? content : "";
      if (node.textContent!==next) {
        node.textContent=next;
        if (field==="preview") node.scrollTop=0;
      }
    }
    el("attachRow").hidden=!visible || !localCard.summary;
    if (!visible || !localCard.summary) el("attach").checked=false;
    alignLog(atEnd);
  }
  async function showPreview(query) {
    if (!client) return;
    const key=++cardVersion, current=client;
    el("attach").checked=false;
    localCard={label:"Cantor",body:"正在核对本机记录…"};
    renderCard();
    let data;
    if (target?.capabilities?.includes("dot-preview-v1")) {
      try { data=await current.call("preview",{query}); } catch { /* keep the question local */ }
    }
    if (key!==cardVersion || current!==client) return;
    localCard=previewCard(data,query.kind);
    renderCard();
    updateComposer();
  }
  function size() {
    if (root.hidden) return;
    const atEnd=nearEnd();
    const area = window.visualViewport;
    root.style.setProperty("--cd-height", Math.round(area?.height || window.innerHeight) + "px");
    root.style.setProperty("--cd-top", Math.round(area?.offsetTop || 0) + "px");
    root.dataset.compact=String((area?.height || window.innerHeight)<510);
    alignLog(atEnd);
  }
  function phase(title, hint, pairing = false, retry = true) {
    menu(false);
    root.dataset.screen="welcome";
    showState("");
    el("welcome").hidden = false;
    el("chat").hidden = true;
    el("options").hidden = !client;
    el("title").textContent = title;
    el("hint").textContent = hint;
    el("pair").hidden = !pairing;
    el("again").hidden = !retry;
    pin.value = "";
    pin.removeAttribute("aria-invalid");
    updateComposer();
  }
  function cancelWatch() {
    clearTimeout(retryTimer);
    watching?.abort();
    watching = null;
    online = false;
  }
  function clearDisplay() {
    log.replaceChildren();
    renderKey = "";
    pin.value = "";
    draft.value = "";
    renderCard();
    el("receipt").textContent = "";
  }
  function reset() {
    ++checking;
    cancelWatch();
    client?.close();
    localCard=null;
    cardVersion++;
    resumable=false;
    permanent=false;
    missingSince=0;
    noticeId="";
    openQueued=false;
    client = target = view = awaiting = null;
    sending = pairBusy = false;
    preservedDraft = "";
    rev = -1;
    clearDisplay();
    launch.removeAttribute("data-linked");
    el("options").hidden = true;
    menu(false);
    lookupMode(false);
  }
  function paint(next) {
    if (!client || !Number.isSafeInteger(next?.rev) || next.rev < rev) return;
    const pinned=!renderKey || nearEnd();
    online = true;
    if (!next.unchanged) {
      rev = next.rev;
      view = next;
      const receipt = next.lastSend;
      if (awaiting && receipt?.requestId === awaiting && ["confirmed","replying","answered","rejected"].includes(receipt.stage)) {
        if (receipt.stage !== "rejected") draft.value = preservedDraft = "";
        awaiting = null;
      }
    }
    if (!active() || !view) return;
    root.dataset.screen="chat";
    el("welcome").hidden = true;
    el("chat").hidden = el("options").hidden = false;
    const replying=view.lastSend?.stage==="replying" && view.state==="busy";
    showState(replying?"正在回复…":conditions[view.state] || conditions.unavailable,view.state==="ready");
    if (noticeId && target) {
      const id=noticeId;
      noticeId="";
      void showPreview({kind:"alert",id});
    } else renderCard();
    const receipt = view.lastSend;
    const note=awaiting && receipt?.requestId !== awaiting ? "正在核对发送结果，请勿重发" : receiptText(receipt, view.state);
    el("receipt").textContent=replying ? "" : note;
    el("receipt").dataset.warning=String(["uncertain","rejected"].includes(receipt?.stage));
    const incoming = view.messages || [];
    const key = JSON.stringify(incoming);
    if (renderKey !== key) {
      const atEnd = pinned || incoming.at(-1)?.role==="me";
      renderKey = key;
      if (!incoming.length) {
        const intro = document.createElement("div");
        intro.className = "cd-intro";
        intro.innerHTML = '<h3>想聊点什么？</h3><p>从下一条消息开始同步</p>';
        log.replaceChildren(intro);
      } else {
        log.querySelector(".cd-intro")?.remove();
        incoming.forEach(({role, text}, index) => {
          let row = log.children[index];
          if (!row) {
            row = document.createElement("article");
            row.append(document.createElement("div"));
            log.append(row);
          }
          const who = role === "me" ? "我" : "Dot";
          row.className = role === "me" ? "cd-me" : "cd-dot";
          row.setAttribute("aria-label",who);
          row.classList.toggle("cd-before",incoming[index-1]?.role===role);
          row.classList.toggle("cd-after",incoming[index+1]?.role===role);
          if (row.lastElementChild.textContent !== text) row.lastElementChild.textContent = text;
        });
        while (log.children.length > incoming.length) log.lastElementChild.remove();
      }
      alignLog(atEnd);
    }
    updateComposer();
    if (pinned) alignLog(true);
  }
  async function watch() {
    if (!client || !active() || watching) return;
    const current = client;
    const abort = watching = new AbortController();
    try {
      while (current === client && active() && !abort.signal.aborted) {
        const next = await current.call("watch", { rev }, abort.signal);
        if (current !== client || abort.signal.aborted) return;
        missingSince=0;
        paint(next);
      }
    } catch (err) {
      if (current !== client || abort.signal.aborted) return;
      online = false;
      if (permanent && !awaiting && !sending && [403,404,410,502,503].includes(err.status)) {
        const old=target;
        try {
          const entries=dotEntries(await get("/api/apps"));
          if (current!==client || abort.signal.aborted || !active()) return;
          // The old registration can disappear before the new host starts.
          // Only retry a view. Never replay a send or carry a draft to another Dot.
          if (!entries.length) {
            missingSince ||= Date.now();
            if (Date.now()-missingSince<60000) {
              showState("等待电脑重新连接原 Dot…");
              updateComposer();
              retryTimer=setTimeout(()=>void watch(),3000);
              return;
            }
          }
          if (entries.length===1 && entries[0].id===old.id &&
              entries[0].enabledInstanceIds?.[0]===old.enabledInstanceIds?.[0] &&
              entries[0].capabilities.includes("dot-bound-v1") &&
              entries[0].capabilities.find(x=>x.startsWith("dot-v1:"))!==old.capabilities.find(x=>x.startsWith("dot-v1:"))) {
            current.close();
            client=view=null;
            rev=-1;
            watching=null;
            return void discover(entries[0]);
          }
        } catch { /* Keep the current session across transient network errors. */ }
        if (current!==client || abort.signal.aborted) return;
      }
      if ([401,403,404,410].includes(err.status)) {
        const uncertain = !!awaiting;
        reset();
        phase("连接已结束", uncertain ? "未确认发送结果，请在电脑核对，避免重复发送。" : "请在电脑的 Dot 页面重新绑定。");
        return;
      }
      showState("正在重新连接…");
      updateComposer();
      retryTimer = setTimeout(() => void watch(), 3000);
    } finally { if (watching === abort) watching = null; }
  }
  async function post(path, data, signal) {
    const abort = new AbortController();
    const cancel = () => abort.abort();
    const timeout = setTimeout(cancel, 23000);
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      if (signal?.aborted) cancel();
      const res = await fetch(base + path, {
        method: "POST", credentials: "same-origin", mode: "same-origin", redirect: "error", cache: "no-store",
        referrerPolicy: "no-referrer", headers: { "Content-Type": "application/json" },
        signal: abort.signal, body: JSON.stringify(data)
      });
      if (!res.ok) throw Object.assign(new Error("connection"), { status: res.status });
      return await res.json();
    } finally { clearTimeout(timeout); signal?.removeEventListener("abort", cancel); }
  }
  function accept(candidate,data) {
    if (!Number.isSafeInteger(data?.rev)) throw new Error("bad session");
    client=candidate;
    missingSince=0;
    resumable=!!data.resumable;
    permanent=data.permanent===true && resumable;
    el("mode").textContent=permanent?"长期配对 · 直到解除":resumable?"这台手机保持配对 24 小时":data.remembered?"本页保持配对 24 小时":"仅此会话";
    el("end").textContent=permanent?"解除长期配对":"断开连接";
    launch.dataset.linked="true";
    paint(data);
    void watch();
  }
  const dotEntries=data=>data.apps?.filter(a=>/^cantor-dot-[0-9a-f]{24}$/.test(a.id)) || [];
  function rememberHelp() {
    el("rememberRow").hidden=!supportsKeep();
    el("keepHint").hidden=!supportsKeep();
    if (supportsTrust()) {
      el("rememberText").textContent="长期信任此手机";
      el("keepHint").textContent="仅限这台电脑上的当前 Dot。可随时在手机或电脑解除配对。";
      return;
    }
    el("rememberText").textContent=canRememberDevice()?"在这台手机保持配对 24 小时":"在本页保持配对 24 小时";
    el("keepHint").textContent=canRememberDevice()?
      "仅用于恢复同一标签页。关闭电脑标签页或断开后失效。" :
      "当前环境不支持安全保存。可离开聊天，重新加载手机页面后仍要配对。";
  }
  async function discover(recoveryTarget=null) {
    if (!active() || pairBusy || client) return;
    const check = ++checking;
    target = null;
    phase("连接你的 Dot", "正在检查电脑上的连接…", false, false);
    try {
      const data = recoveryTarget ? {apps:[recoveryTarget]} : await get("/api/apps");
      if (!active() || checking !== check) return;
      const entries = dotEntries(data);
      if (entries?.length === 1) {
        target = entries[0];
        el("remember").checked=supportsTrust();
        rememberHelp();
        if (supportsKeep() && canRememberDevice()) {
          const saved=await deviceRecord(target.id).catch(()=>null);
          if (!active() || checking!==check) return;
          if (saved?.privateKey) {
            phase("恢复 Dot 对话","正在验证这台手机…",false,false);
            const candidate=makeDotClient(target,post);
            try {
              const state=await reconnectDot(target,candidate,saved.privateKey);
              if (checking!==check || !active()) {candidate.close();return;}
              if (state.needsPin) {
                candidate.close();
                await deviceRecord(target.id,null);
                if (checking===check) phase("请重新输入","上次配对未完成，没有消耗尝试次数。请使用电脑上当前显示的 8 位数字。",true);
                return;
              }
              accept(candidate,state);
            } catch {
              candidate.close();
              if (active() && check === checking) phase("未能恢复连接","请先重新检查。换手机或丢失配对时，在原 Dot 的电脑扩展中解除长期配对，再重新连接。");
            }
            return;
          }
        }
        if (target.capabilities.includes("dot-bound-v1")) {
          phase("此 Dot 已有长期配对","请使用原手机和原连接线路。换手机或清除数据后，请在电脑扩展中解除长期配对，再重新连接。");
        } else phase("连接 Dot", "输入电脑上 Cantor · Dot 扩展显示的 8 位配对码，3 分钟内有效。", true);
      } else {
        phase("等待电脑配对", "在电脑 Chrome 打开 Dot，点击 Cantor · Dot 扩展，选择「只连接这个标签页」。已绑定时选「显示手机配对码」。");
      }
    } catch {
      if (active() && check === checking) phase("未连到电脑", "请检查 Cantor 电脑连接和手机配对状态。");
    }
  }
  async function pair() {
    const code=normalizeDotPin(pin.value);
    if (!active() || !target || pairBusy || client || !/^[0-9]{8}$/.test(code)) return;
    const attempt = ++checking;
    pairBusy = true;
    const selected=target, remember=supportsKeep() && el("remember").checked;
    pin.value = "";
    updateComposer();
    let candidate, saved=false;
    try {
      const latest=dotEntries(await get("/api/apps"));
      if (attempt!==checking || !active()) return;
      if (latest.length!==1 || latest[0].id!==selected.id ||
          latest[0].enabledInstanceIds?.[0]!==selected.enabledInstanceIds?.[0] ||
          latest[0].capabilities?.find(s=>s.startsWith("dot-v1:"))!==selected.capabilities?.find(s=>s.startsWith("dot-v1:"))) {
        target=null;
        phase("配对码已更新或失效","本次没有提交配对码。请核对电脑扩展中显示的数字，再点「重新检查」。");
        return;
      }
      const fields={pin:code,remember};
      if (remember && canRememberDevice()) {
        try {
          const pair=await createDevice();
          fields.permanent=supportsTrust();
          await deviceRecord(selected.id,{...pair,permanent:fields.permanent});
          saved=true;
          fields.device=pair.device;
        } catch {
          phase("本机暂时无法保存配对","本次没有提交配对码。可以先点「重新检查」恢复原配对，或取消勾选后连接。",true);
          return;
        }
      }
      if (attempt!==checking || !active()) {
        if (saved) await deviceRecord(selected.id,null).catch(()=>{});
        return;
      }
      candidate = makeDotClient(selected, post);
      const data = await pairDot(candidate,fields);
      if (attempt !== checking) { candidate.close(); return; }
      if (data.error) {
        candidate.close();
        if (saved) await deviceRecord(selected.id,null).catch(()=>{});
        if (data.error==="locked") {
          target=null;
          phase("本次配对码已停用","输错已达 5 次。在电脑 Chrome 的 Dot 原页面点 Cantor · Dot → 只连接这个标签页，再回来点「重新检查」。无需等待。");
        } else if (data.error==="pin") {
          phase("配对码不匹配",Number.isInteger(data.remaining)?
            "本次还可尝试 "+data.remaining+" 次。请核对 Cantor · Dot 扩展显示的数字。如果电脑刚换过码，先点「重新检查」。" :
            "请使用电脑扩展上最新的 8 位数字，输错 5 次后此码失效。",true);
        } else phase("未完成设备验证","请点「重新检查」或取消保持配对后再连接。",true);
        return;
      }
      accept(candidate,data);
    } catch {
      candidate?.close();
      if (attempt === checking) phase("未确认配对结果", "不要反复输码。请先点「重新检查」。若电脑已显示配对而本机无法恢复，请在电脑断开旧连接，再生成新码。");
    } finally { pairBusy = false; updateComposer(); }
  }
  async function send() {
    updateComposer();
    if (el("send").disabled) return;
    const current = client;
    const query=finding ? {kind:"latest",source,name:contact.value.trim()} : parseDotPreview(draft.value);
    if (query) {
      sending=true;
      if (finding) lookupMode(false);
      else draft.value=preservedDraft="";
      updateComposer();
      try { await showPreview(query); }
      finally { if (current===client) {sending=false;updateComposer();} }
      return;
    }
    const text=withDotSummary(draft.value.trim(),el("attach").checked ? localCard?.summary : "");
    if (text.length>4000) {
      el("receipt").textContent="加上摘要后超过 4000 字，请缩短提问或取消附加。";
      return;
    }
    sending = true;
    awaiting = newDotRequestId();
    el("receipt").textContent = "正在提交到电脑…";
    updateComposer();
    try {
      const data = await current.call("send", { requestId: awaiting, text, rev });
      if (current !== client) return;
      if (!data.error) el("attach").checked=false;
      if (data.error && data.error !== "duplicate") awaiting = null;
      paint(data);
      if (data.error && active()) el("receipt").textContent = data.error === "duplicate" ?
        "本次请求已处理，请核对网页。" : "当前无法发送，已保留草稿。";
    } catch {
      if (client === current && awaiting) el("receipt").textContent = receipts.uncertain;
    } finally {
      if (current === client) { sending = false; updateComposer(); }
    }
  }
  function conceal(kind) {
    cover = kind;
    menu(false);
    lookupMode(false);
    el("cover").hidden = false;
    el("coverTitle").textContent = kind === "end" ? (permanent?"解除长期配对？":"断开与 Dot 的连接？") : "对话已隐藏";
    el("coverHint").textContent = kind === "end" ? "手机上的临时消息和草稿将被清除。电脑上的对话仍会保留。" : "继续查看时会同步最新消息。";
    el("confirm").textContent = kind === "end" ? "确认断开" : "继续查看";
    if (kind==="end" && permanent) {
      el("coverHint").textContent="将清除本次手机对话和草稿。下次连接需要新的配对码。";
      el("confirm").textContent="解除配对";
    }
    el("cancel").hidden = kind !== "end";
    if (kind === "hide") {
      // Revoke automatic window handling immediately. If connectivity is lost,
      // the desktop also lets this short presence signal expire on its own.
      if (client && watching) void client.call("leave").catch(() => {});
      cancelWatch();
      if (draft.value) preservedDraft = draft.value;
      clearDisplay();
      el("chat").hidden = el("welcome").hidden = true;
    }
    updateComposer();
  }
  function resume() {
    cover = "";
    el("cover").hidden = true;
    if (client) {
      draft.value = preservedDraft || draft.value;
      preservedDraft = "";
      if (!online) {
        rev = -1;
        showState(conditions.unavailable);
        el("chat").hidden = false;
        el("welcome").hidden = true;
      } else if (view) paint(view);
      void watch();
      updateComposer();
    } else void discover();
  }
  function back() {
    openQueued=false;
    if (!el("menu").hidden) {menu(false);el("more").focus();return;}
    if (finding) {lookupMode(false);return;}
    if (cover === "end") { resume(); return; }
    if (pairBusy) return;
    if (!client) ++checking;
    conceal("hide");
    root.close();
    root.hidden = true;
    launch.focus({ preventScroll: true });
  }
  function open(alertId="") {
    menu(false);
    if (alertId) {noticeId=alertId;lookupMode(false);}
    // Harmony's onNewWant can run before the WebView is visible. Opening
    // the dialog at that point would dismiss the privacy cover while both
    // discovery and watch are still deliberately inactive.
    if (document.hidden) {openQueued=true;return;}
    openQueued=false;
    root.hidden = false;
    if (!root.open) root.showModal();
    size();
    resume();
  }
  el("again").addEventListener("click", () => void discover());
  el("more").addEventListener("click",()=>menu(el("menu").hidden));
  root.addEventListener("pointerdown",e=>{
    if (!el("options").contains(e.target)) menu(false);
  });
  root.addEventListener("focusin",e=>{
    if (!el("options").contains(e.target)) menu(false);
  });
  el("jump").addEventListener("click",()=>alignLog(true));
  log.addEventListener("scroll",()=>alignLog(false),{passive:true});
  el("plus").addEventListener("click",()=>{
    lookupMode(!finding);
    (finding?contact:draft).focus({preventScroll:true});
  });
  for (const key of ["wechat","qq"]) el(key).addEventListener("click",()=>lookupSource(key));
  contact.addEventListener("input",updateComposer);
  el("dismiss").addEventListener("click",()=>{
    localCard=null;
    cardVersion++;
    renderCard();
    updateComposer();
  });
  el("attach").addEventListener("change", updateComposer);
  el("back").addEventListener("click", back);
  el("end").addEventListener("click", () => conceal("end"));
  el("cancel").addEventListener("click", resume);
  el("confirm").addEventListener("click", async () => {
    if (cover === "end") {
      if (permanent) {
        el("confirm").disabled=true;
        try {
          if (!(await client.call("end"))?.ended) throw Error("unconfirmed");
        } catch {
          el("coverHint").textContent="未确认解绑，请在电脑扩展中核对或解除长期配对。";
          return;
        } finally { el("confirm").disabled=false; }
      } else if (client) void client.call("end").catch(() => {});
      if (resumable && target) void deviceRecord(target.id,null).catch(()=>{});
      reset();
      cover = "";
      back();
    } else resume();
  });
  root.addEventListener("cancel", event => { event.preventDefault(); back(); });
  root.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.isComposing) { event.preventDefault(); event.stopPropagation(); back(); }
  });
  pin.addEventListener("input", () => {
    pin.value=normalizeDotPin(pin.value);
    pin.setAttribute("aria-invalid",String(pin.value.length>8 || /\D/.test(pin.value)));
    updateComposer();
  });
  draft.addEventListener("input", updateComposer);
  draft.addEventListener("keydown", event => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault(); void send();
    }
  });
  el("pair").addEventListener("submit", event => { event.preventDefault(); void pair(); });
  el("composer").addEventListener("submit", event => { event.preventDefault(); void send(); });
  function openWhenVisible() {
    if (!document.hidden && openQueued) open();
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && !root.hidden) conceal("hide");
    else openWhenVisible();
  });
  window.addEventListener("focus",openWhenVisible);
  window.addEventListener("pagehide", () => {
    if (client) void client.call(resumable?"leave":"end").catch(() => {});
    reset();
  });
  window.addEventListener("pageshow",event=>{
    if (openQueued) {openWhenVisible();return;}
    if (event.persisted && !root.hidden && root.open && !client) conceal("hide");
  });
  window.visualViewport?.addEventListener("resize", size);
  window.visualViewport?.addEventListener("scroll", size);
  return { open, back, protected: () => openQueued || !root.hidden || !!(preservedDraft || awaiting || sending || pairBusy) };
}
