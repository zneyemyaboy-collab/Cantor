import { welcomeCrew, crewFlow, crewState } from "./mobile-crew.js?v=5202c37b10c0";
import { modes,strategies,roles,providers,accountId,assign,validOptions,makeBrief,effortNames,requiredCalls,teamError } from "./mobile-team-policy.js?v=5d569324cd81";
import { stateNames,phaseNames,runningTeam } from "./mobile-team-run.js?v=1b7d39ff38eb";
import { createTeamLink } from "./mobile-team-link.js?v=48a0df882391";

const explain={
  auto:"负责人先判断难度，再选择单人、比选、分工或混合。",
  single:"一位成员完成，另开独立会话验收。",
  arena:"同一目标独立尝试，评委逐一比较，负责人整合胜出方案。",
  swarm:"负责人分解任务，独立部分并行，按依赖顺序交接。",
  hybrid:"先比较两条路线，再拆分实施，最后独立核验。",
};
const effort=e=>effortNames[e]||e||"引擎默认";
const title=t=>t.name||t.title||"未命名会话";
const time=t=>new Date(t).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit"});
const channelNames={checking:"核对电脑中",host:"电脑接管",phone:"前台协作",offline:"连接待确认"};
const memberStates={starting:"正在交接",running:"执行中",waiting:"等你答复",failed:"需核对",complete:"已返回",withdrawn:"已撤回"};
const initial = (r,criteria)=>({sourceThreadId:r.id,expectedCwd:r.t.cwd,mode:"auto",goal:"",size:3,parallel:2,
  strategy:"quality",criteria:criteria.map(c=>c.text).join("\n"),locks:{},budget:12,minutes:60,repairs:1,reserve:15,
  accounts:[],unattended:false,files:false});
export function createTeamPanel(ctx){
  const {api,body,show,close,refresh,active,scope,btn,project,drafts,posts}=ctx;
  const { $,escape:esc,icon,toast,state,brand }=api;
  const link=createTeamLink(ctx,refresh);
  const saved=new Map(),notes=new Map();
  const jobs=()=>link.results();
  const lookup=id=>jobs().find(j=>j.id===id);
  const ownRows=()=>new Set(jobs().flatMap(j=>j.members.map(m=>m.threadId).filter(Boolean)));
  const chosen=()=>state.threads.filter(t=>t.cwd&&!t.archived&&!t.internal&&!ownRows().has(t.id));
  const activeJobs=()=>jobs().filter(j=>!["stopped","done"].includes(j.state));
  const pending=()=>activeJobs().filter(j=>["confirm","blocked","interrupted","review"].includes(j.state)||j.members.some(m=>m.state==="waiting"));
  const action=(cmd,label,glyph="",cls="",attr="")=>btn("tm-"+cmd,label,glyph,cls,attr);
  const choice=(key,label,now)=>`<option value="${esc(String(key))}" ${key===now?"selected":""}>${esc(String(label))}</option>`;
  const input=(id,label,value,min,max)=>`<label>${label}<input type="number" data-num="${id}" min="${min}" max="${max}" value="${value}" inputmode="numeric"></label>`;
  const status=()=>'<div role="status" class="fd-feedback" id="tmFeedback"></div>';
  const rowStatus=j=>j.members.some(m=>m.state==="waiting") && j.state==="running" ? "等你答复":stateNames[j.state];
  const tip=text=>`<p class="fd-hint">${esc(text)}</p>`;
  const identify=id=>`data-job="${esc(id)}"`;
  const lines=t=>`<p class="tm-prose">${esc(t)}</p>`;
  const caption=j=>j.brief.goal.replace(/\s+/g," ").slice(0,80);
  const rolePicker=(m,name="")=>`<span class="tm-person">${brand(m.provider,"is-sm")}<span><b>${esc(name||m.display)}</b><small>${esc(name?m.display+" · ":"")}${esc(effort(m.effort))} · ${esc(m.reason)}</small></span></span>`;
  const progress=j=>crewState(j,ctx.isOnline()&&(j.local||link.channel()==="host"));
  const revisable=j=>!["done","interrupted","stopped"].includes(j.state)&&j.calls+3<=j.cfg.budget&&Date.now()<j.deadline;
  function portal(tab){
    const current=activeJobs();
    const sets={ home:current,live:current.filter(j=>j.state==="running"&&!j.members.some(m=>m.state==="waiting")),
      result:current.filter(j=>j.state==="review"),later:current.filter(j=>j.state==="paused") };
    const totals=Object.fromEntries(Object.entries(sets).map(([key,items])=>[key,items.length]));
    const open=sets[tab]||[],first=(tab==="home"&&pending()[0])||open[0];
    const root=$("teamPortal");
    const hidden=tab!=="home" && !first;
    if (root.hidden!==hidden)root.hidden=hidden;
    if (hidden)return totals;
    const model=first&&progress(first);
    // A compact, single point of entry. No empty counters or decorative progress.
    const html=first ? `<div class="tm-current${first.state==="running"&&revisable(first)?" tm-has-direct":""}">
      <button type="button" class="tm-job tm-summary" data-do="tm-view" ${identify(first.id)}>
        <span class="tm-key">${esc(model.lead)}${icon("right",16)}</span>
        <b>${esc(caption(first))}</b>
        ${crewFlow(model,"home")}
      </button>
      ${first.state==="running"&&revisable(first)?action("revise","追加","write","tm-direct",identify(first.id)):""}
      ${open.length>1?action("list","查看全部 "+open.length+" 个团队","layers","fd-link fd-wide"):""}
    </div>`:
      `<button type="button" class="tm-launch" data-do="tm-new">
        <span class="tm-invite"><b>交给 AI 团队 ${icon("next",17)}</b><small>说出目标，自动分工</small></span>
        ${welcomeCrew()}
      </button>`;
    if(root._html!==html){root.innerHTML=html;root._html=html;}
    return totals;
  }
  function listView(){
    const origin=link.channel();
    const entries=jobs().map(j=>`<button type="button" class="tm-job" data-do="tm-view" ${identify(j.id)}>
      <span class="tm-key">${esc(modes[j.plan?.mode||j.cfg.mode])} · ${esc(rowStatus(j))} · ${j.local?"手机":"电脑"}</span>
      <b>${esc(caption(j))}</b><span>${esc(j.sourceName)} · ${j.calls} 次派发 · ${time(j.updatedAt)}</span>
    </button>`).join("");
    const page=show("AI 团队", `<div class="tm-banner"><strong>${channelNames[origin]}</strong>
      ${action("sync","刷新","refresh","fd-link")}</div>
      ${origin==="phone"?tip("当前仅支持文字协作。离开页面会暂停新派发。"):""}
      ${action("new","发起团队任务","plus","fd-accent fd-wide")}
      <div class="tm-history">${entries||tip("还没有团队任务。给负责人一个目标和验收要求，即可开始。")}</div>`);
    const signature=JSON.stringify([origin,jobs().map(j=>[j.id,j.state,j.calls])]);
    page.reconcile=()=>{if(active(page)&&signature!==JSON.stringify([link.channel(),jobs().map(j=>[j.id,j.state,j.calls])]))listView();};
  }
  function selectedEntry(data,role){
    const lock=data.locks[role];
    return lock?.id || "";
  }
  function readConfig(data){
    const {bySource,intentId,...request}=data;
    return {...request,criteria:(data.criteria.trim() || "按目标逐项核对，提供可查看的成果和依据").split(/\r?\n/).map(x=>x.trim()).filter(Boolean)};
  }
  function notify(page,text){
    if(active(page) && $("tmFeedback"))$("tmFeedback").textContent=text;
    else if(text)toast(text);
  }
  function track(page){
    const value=page.data;
    if(value.goal || value.criteria)drafts.set("team-input","editing");
    else drafts.delete("team-input");
  }
  function mountSetup(page){
    const {data,roster}=page;
    const credits=data.accounts.map(a=>roster.find(r=>r.account===a)).filter(Boolean);
    const limits=body.querySelector(".tm-limits");
    if(!limits)return;
    const names=data.accounts.map(a=>providers[a.split(":")[0]]).filter(Boolean);
    $("tmSummary").textContent=[modes[data.mode],strategies[data.strategy],
      data.unattended?"自动执行":names.length>1?names.length+" 个账号":names[0]].filter(Boolean).join(" · ");
    $("tmPrepare").textContent=data.unattended?"核对自动执行范围":"下一步 · 确认任务";
    const selector=body.querySelector("#tmLocks");
    let suggestion=null;
    try{
      const cfg=validOptions(readConfig(data),roster);
      const lead=assign(roster,cfg,"lead");
      const worker=assign(roster,cfg,"worker",{level:"standard"});
      const judge=assign(roster,cfg,"verify",{previous:[lead,worker]});
      suggestion=[lead,worker,judge];
      $("tmModels").innerHTML=`<div class="tm-roster">${suggestion.map((m,i)=>rolePicker(m,["负责人","执行参考","独立验收"][i])).join("")}</div>`;
      notify(page,"");
    }catch(e){
      if(!page.loading)$("tmAdvanced").open=true;
      $("tmModels").innerHTML=tip(e.message);
      notify(page,e.message);
    }
    const available=roster.filter(m=>data.accounts.includes(m.account));
    selector.innerHTML=["lead","worker","verify"].map(role=>{
      const selected=selectedEntry(data,role);
      const entry=available.find(m=>m.id===selected);
      return `<div class="tm-lock"><label>${roles[role]}模型<select data-lock="${role}">
        ${choice("","自动选择",selected)}
        ${available.map(m=>choice(m.id,providers[m.provider]+" · "+m.profileId+" · "+m.display,selected)).join("")}
      </select></label>
      <label>思考档<select data-level="${role}" ${entry?.levels?.length?"":"disabled"}>
        ${choice("","自动",data.locks[role]?.effort||"")}
        ${(entry?.levels||[]).map(x=>choice(x,effort(x),data.locks[role]?.effort||"")).join("")}
      </select></label></div>`;
    }).join("");
    for(const field of selector.querySelectorAll("select"))field.onchange=()=>{
      const role=field.dataset.lock||field.dataset.level;
      if(field.dataset.lock)data.locks[role]={id:field.value,effort:""};
      else data.locks[role].effort=field.value;
      mountSetup(page);
    };
    $("tmAllocation").textContent=credits.map(m=>providers[m.provider]+" "+(m.remaining==null?"额度未知":Math.floor(m.remaining)+"%")).join(" · ");
    $("tmPrepare").disabled=!suggestion || page.loading || !ctx.isOnline();
    page.reconcile=()=>{if(active(page))$("tmPrepare").disabled=!suggestion || page.loading || !ctx.isOnline();};
  }
  async function reloadModels(page){
    const seq=++page.lookup;
    page.loading=true;
    $("tmPrepare").disabled=true;
    $("tmModels").innerHTML=tip("正在读取所选账号的模型与思考档…");
    const roster=await link.catalog(page.data.accounts);
    if(!active(page)||seq!==page.lookup)return;
    page.loading=false;page.roster=roster;
    mountSetup(page);
  }
  function options(page){
    const {data:d,profiles,sources}=page;
    const fields=`<div class="tm-source">
      <label>${icon("folder",17)}<select id="tmSource" aria-label="项目工作区">
      ${sources.map(t=>choice(t.id,title(t)+" · "+api.providerName(t.provider),d.sourceThreadId)).join("")}</select></label>
      <small class="tm-channel">${link.channel()==="host"?"电脑接管":"前台协作"}</small></div>
    <div class="tm-prompt">
      <div class="fd-input"><textarea id="tmGoal" rows="3" maxlength="5000" aria-label="团队目标" placeholder="希望团队帮你完成什么？">${esc(d.goal)}</textarea>
      </div>
      <label class="tm-require">${icon("check",17)}<textarea id="tmCriteria" rows="1" aria-label="验收要求" placeholder="验收要求（可选，每行一条）">${esc(d.criteria)}</textarea></label>
    </div>
    <div class="tm-delivery">
      <label ${link.channel()==="host"?"":"hidden"}>交付方式<select id="tmFiles"><option value="0">文字方案</option><option value="1" ${link.channel()!=="host"?"disabled":""} ${d.files?"selected":""}>隔离副本</option></select></label>
      <p class="fd-hint" id="tmScope"></p>
    </div>
    <details id="tmAdvanced" class="tm-advanced"><summary>${icon("settings",17)}<b>团队设置</b><small id="tmSummary"></small>${icon("down",16)}</summary>
    <div class="tm-settings">
    <div class="tm-modes">${Object.entries(modes).map(([value,name])=>`<button type="button" data-mode="${value}" aria-pressed="${value===d.mode}">${name}</button>`).join("")}</div>
    <p class="fd-hint" id="tmExplain">${explain[d.mode]}</p>
    <label class="fd-choice tm-auto"><input id="tmAuto" type="checkbox" ${d.unattended?"checked":""}>计划生成后自动执行</label>

    <small id="tmPath">${esc(d.expectedCwd)}</small>
    <label class="tm-strategy">调度策略<select class="fd-field" id="tmStrategy">${Object.entries(strategies).map(([k,n])=>choice(k,n,d.strategy)).join("")}</select></label>
    <h3>允许参与的账号</h3>
    <div class="tm-accounts">${profiles.map(p=>`<label><input type="checkbox" data-account="${esc(accountId(p))}" ${d.accounts.includes(accountId(p))?"checked":""}>${brand(p.provider,"is-sm")}${esc(providers[p.provider])} · ${esc(p.id)}</label>`).join("")}</div>
    <small class="fd-hint" id="tmAllocation"></small>
    <div id="tmModels"></div>
    <details class="tm-tuning"><summary>指定模型和思考强度</summary><div id="tmLocks"></div>
      ${tip("锁定后不会擅自换模型。未声明思考档时沿用引擎默认值。")}</details>
    <details class="tm-tuning"><summary>人数、调用上限与时限</summary>
      <div class="tm-limits">${input("size","成员上限",d.size,2,4)}${input("parallel","并行上限",d.parallel,1,4)}
      ${input("budget","会话总上限",d.budget,3,24)}${input("repairs","返修上限",d.repairs,0,2)}
      ${input("minutes","时限 / 分钟",d.minutes,5,180)}${input("reserve","额度保留 %",d.reserve,0,95)}</div>
      ${tip("单次时限限制新派发，已启动会话不会被强停。额度未知时无法执行百分比预留。会话数不等于固定费用。")}</details>
    </div></details>
    ${status()}
    ${action("prepare","下一步 · 确认任务","right","fd-wide fd-accent",'id="tmPrepare" disabled')}`;
    body.innerHTML=fields;
    const scopeNote=()=>{
      $("tmScope").textContent=d.files?"在电脑上创建独立目录，复制项目常规文件。默认排除隐藏文件、依赖和常见凭据。合并只写副本。":
        link.channel()==="host"?"新建会话，只交付文字结果。":"仅支持前台文字协作，离开页面会暂停新派发。";
    };
    scopeNote();
    const resizeCriteria=()=>{
      const field=$("tmCriteria");
      field.style.height="auto";
      field.style.height=Math.min(108,Math.max(24,field.scrollHeight))+"px";
    };
    resizeCriteria();
    const criteriaBySource=d.bySource ||= new Map();
    $("tmSource").onchange=e=>{
      criteriaBySource.set(d.sourceThreadId,d.criteria);
      const src=sources.find(t=>t.id===e.target.value);
      d.sourceThreadId=src.id;d.expectedCwd=src.cwd;$("tmPath").textContent=src.cwd;
      d.criteria=criteriaBySource.get(src.id)??project(src.id).criteria.map(x=>x.text).join("\n");$("tmCriteria").value=d.criteria;resizeCriteria();
      d.accounts=profiles.filter(p=>accountId(p)===accountId({provider:src.provider,id:src.profileId||src.id.split(":")[1]})).map(accountId);
      d.locks={};
      for (const c of body.querySelectorAll("[data-account]"))c.checked=d.accounts.includes(c.dataset.account);
      void reloadModels(page);
    };
    $("tmGoal").oninput=e=>{d.goal=e.target.value;track(page);};
    $("tmCriteria").oninput=e=>{d.criteria=e.target.value;resizeCriteria();track(page);};
    $("tmStrategy").onchange=e=>{d.strategy=e.target.value;mountSetup(page);};
    $("tmFiles").onchange=e=>{d.files=e.target.value==="1";scopeNote();};
    $("tmAuto").onchange=e=>{d.unattended=e.target.checked;mountSetup(page);};
    for(const c of body.querySelectorAll("[data-account]"))c.onchange=()=>{
      d.accounts=[...body.querySelectorAll("[data-account]:checked")].map(item=>item.dataset.account);
      for(const k of Object.keys(d.locks))if(!d.accounts.some(a=>d.locks[k].id?.startsWith(a+":")))delete d.locks[k];
      void reloadModels(page);
    };
    for(const n of body.querySelectorAll("[data-num]"))n.oninput=()=>{d[n.dataset.num]=Number(n.value);mountSetup(page);};
    for(const b of body.querySelectorAll("[data-mode]"))b.onclick=()=>{
      d.mode=b.dataset.mode;
      $("tmExplain").textContent=explain[d.mode];
      for(const item of body.querySelectorAll("[data-mode]"))item.setAttribute("aria-pressed",String(item===b));
      mountSetup(page);
    };
    if(page.opened)$("tmAdvanced").open=true;
    if(!page.roster?.length)void reloadModels(page);
    else mountSetup(page);
  }

  async function setup(source) {
    const token=show("发起团队任务",tip("核对电脑和可用账号…"));
    await link.sync();
    if(!active(token))return;
    const sources=chosen();
    if(!sources.length){
      show("选择项目",tip("先建立一个已有工作区的会话，再从这里组建团队。")+btn("new","新建会话","plus","fd-wide fd-accent"));
      return;
    }
    if(!ctx.isOnline() || !["phone","host"].includes(link.channel())){
      show("暂时无法派发",tip("请等待配对电脑同步，未下发任何任务。")+action("new","重新连接","refresh"));return;
    }
    let previous=saved.get(scope());
    if(previous && !sources.some(t=>t.id===previous.sourceThreadId)){
      const goal=previous.goal;
      const requirements=previous.criteria;
      show("原工作区暂不可用",tip("请复制要保留的内容。重新选择工作区时不会自动转交给其他项目。")+
        lines(goal)+lines(requirements)+action("reset","清除这份未发草稿，重新选择","refresh","fd-wide"));
      return;
    }
    const t=sources.find(x=>x.id===(source||previous?.sourceThreadId)) || sources[0];
    if(previous && previous.sourceThreadId!==t.id && previous.goal){
      show("保留已有目标",tip("另一个项目有尚未派发的团队目标。先打开原草稿，再调整工作区。")+action("new","继续编辑原目标","write","fd-wide fd-accent"));
      return;
    }
    const profiles=link.profiles();
    if(!profiles.length){show("尚未读取账号",tip("检查电脑上的可用账号后重试。")+action("new","重新读取","refresh"));return;}
    const d=previous?.sourceThreadId===t.id?previous:initial({id:t.id,t},project(t.id).criteria);
    if(link.channel()!=="host")d.files=false;
    if(!d.accounts.length){
      const key=t.provider+":"+(t.profileId||t.id.split(":")[1]);
      d.accounts=profiles.map(accountId).filter(k=>k===key);
    }
    saved.set(scope(),d);
    const page=show("发起团队任务","",{data:d,profiles,sources,roster:[],lookup:0});
    options(page);
  }
  function prepare(page) {
    if(page.loading)throw teamError("请先等当前操作完成");
    const d=page.data,input=readConfig(d),cfg=validOptions(input,page.roster);
    if(!d.goal.trim()) { $("tmGoal").focus();return notify(page,"先写下希望完成的目标"); }
    const brief=makeBrief(input);
    const participants=page.profiles.filter(p=>cfg.accounts.includes(accountId(p)));
    const lead=assign(page.roster,cfg,"lead");
    const count=requiredCalls(d.mode,d.size);
    const currentChannel=link.channel();
    d.intentId ||= api.createId();
    if(!["host","phone"].includes(currentChannel) || d.files&&currentChannel!=="host")throw teamError("电脑状态变化，请重新选择");
    show("确认团队任务",`<div class="tm-banner"><strong>${modes[d.mode]} · ${strategies[d.strategy]}</strong><small>${channelNames[currentChannel]}</small></div>
      <div class="tm-brief">${lines(brief.goal)}
        ${brief.criteria.map(c=>`<div>${icon("check",16)}<span>${esc(c)}</span></div>`).join("")}
      </div>
      <div class="tm-terms">
        <p>项目目录 <b>${esc(d.expectedCwd)}</b></p>
        <p>可用账号 <b>${esc(participants.map(accountId).join("、"))}</b></p>
        <p>负责人 <b>${esc(lead.display)} · ${esc(effort(lead.effort))}</b></p>
        <p>最多 ${cfg.size} 人 · 并行 ${cfg.parallel} 人 · ${cfg.minutes} 分钟 · 上限 ${cfg.budget} 次 · 返修 ${cfg.repairs} 轮</p>
        ${cfg.mode!=="auto"?`<p>按最大规模预计基础派发 ${count} 次。</p>`:""}
        <p>${d.files?"项目文件会复制到独立目录，不写回原项目。请勿选择含密钥的目录。":"仅文字协作。"}所选账号可接收任务内容与成员成果，使用模型额度。</p>
        ${currentChannel==="phone"?"<p>请保留手机页面。此服务无法确认实际模型档位。</p>":""}
      </div>
      ${tip(cfg.unattended?"你已选择计划生成后自动执行。":"先生成计划，等你确认再执行。")}
      ${status()}
      <div class="fd-row fd-foot">${action("back","调整") }${action("start",cfg.unattended?"确认并执行":"生成计划","arrow","fd-accent")}</div>`,
      {data:d,profiles:page.profiles,sources:page.sources,roster:page.roster,lookup:0,currentChannel,
        opened:$("tmAdvanced").open,request:{...input,id:d.intentId,action:"start"}});
  }
  function briefBlock(j) {
    const {goal,criteria,additions}=j.brief;
    return `<details class="tm-details"><summary>原始目标与验收要求 · ${criteria.length}</summary>
      ${lines(goal)}${criteria.map((c,i)=>lines((i+1)+". "+c)).join("")}
      ${additions.map((c,i)=>lines("补充 "+(i+1)+" · "+c)).join("")}</details>`;
  }
  function planBlock(j) {
    const plan=j.plan;
    if(!plan)return "";
    return `<details class="tm-details" ${j.state==="confirm"?"open":""}><summary>负责人方案 · ${modes[plan.mode]}</summary>
      ${lines(plan.summary)}
      ${plan.steps.map((s,i)=>`<div class="tm-step"><b>${i+1} · ${esc(s.title)}</b>
        ${lines(s.task)}${tip("核对 "+s.check+(s.after.length?" · 等待第 "+s.after.join("、")+" 项":""))}</div>`).join("")}</details>`;
  }
  function members(j){
    return j.members.filter(m=>m.state!=="withdrawn").map(m=>{
      const issue=m.state==="waiting"||m.error;
      return `<button class="tm-member ${issue?"tm-issue":""}" data-do="tm-member" data-member="${esc(m.key)}" type="button">
        ${brand(m.pick.provider,"is-sm")}
        <span><b>${esc(m.task.title)}${m.revision!==j.revision?" · 旧计划":""}</b>
        <small>${esc(m.pick.display)} · ${esc(effort(m.pick.effort))}</small></span>
        <span class="tm-pill">${esc(memberStates[m.state]||"核对中")}</span>${icon("right",15)}
      </button>`;
    }).join("");
  }
  function view(j){
    if(!j)return listView();
    const latest=j.members.find(m=>m.key===j.finalKey);
    const busy=runningTeam(j);
    const model=progress(j);
    const canRevise=revisable(j);
    const last=latest?.proof;
    const summary=j.verdict;
    const crew=j.members.filter(m=>m.state!=="withdrawn");
    const content=`<div class="tm-scene">
      <div class="tm-banner"><strong>${esc(model.lead)}</strong><small>${j.local?"手机前台":"电脑端"} · 第 ${j.revision} 版</small></div>
      ${crewFlow(model,"sheet")}
      <h3 class="tm-caption">${esc(caption(j))}</h3>
      ${j.state==="blocked"||j.state==="interrupted"||j.changePending?tip(j.statusText):""}
    </div>
    ${j.local&&busy?tip("离开手机页面后，暂停新派发。"):""}
      ${j.state==="confirm"?planBlock(j):""}
      ${j.state==="confirm"?action("approve","确认计划并执行","check","fd-wide fd-accent"):""}
      ${summary ? `<div class="tm-check"><b>独立验收</b>${lines(summary.reason)}
        ${summary.gap?tip(summary.gap):""}
        ${(summary.refs||[]).map(x=>tip("要求 "+x.criterion+" · "+x.quote)).join("")}</div>`:""}
      ${j.judgment?tip("选用候选 "+j.judgment.winner+" · "+j.judgment.reason):""}
      ${latest?`<div class="tm-result"><h3>本轮成果</h3>${lines(latest.answer.slice(0,760))}
        ${action("original","查看完整交付","right","fd-link",`data-member="${latest.key}"`)}
        ${last?`<details><summary>文件核对 · ${last.count} 项</summary>${tip(last.folder)}
          ${last.files.map((f,i)=>`<button type="button" class="tm-file" data-do="tm-file" data-i="${i}"><b>${esc(f.path)}</b><small>${esc(f.result)} · ${f.bytes} B · ${f.sha.slice(0,10)}</small></button>`).join("")}</details>`:""}</div>`:""}
      ${j.state==="review"?action("accept","我已检查并收下","check","fd-wide fd-accent"):""}
      <div class="tm-controls">
        ${canRevise?action("revise","追加要求","write",j.state==="running"||j.state==="paused"?"fd-accent":"fd-soft"):""}
        ${j.state==="running"?action("pause","暂停派发","clock"):j.state==="paused"?action("resume","继续派发","arrow"):""}
      </div>${status()}
      ${crew.length>4&&!crew.some(m=>m.state==="waiting"||m.error)?`<details class="tm-details"><summary>团队成员 · ${crew.length} 个会话</summary><div class="tm-crew">${members(j)}</div></details>`:crew.length?`<div class="tm-crew">${members(j)}</div>`:""}
      <details class="tm-details tm-record"><summary>任务详情 <small>${j.calls} / ${j.cfg.budget} 次派发</small></summary>
        ${tip("调度截止 "+time(j.deadline)+" · 已返修 "+j.round+" 轮")}
        ${briefBlock(j)}
        ${j.state!=="confirm"?planBlock(j):""}
        ${j.snapshot?tip("项目副本 "+j.snapshot.count+" 个常规文件，排除了 "+j.snapshot.skipped+" 项。"):""}
        <details class="tm-details"><summary>调度记录</summary>${j.log.map(x=>tip(time(x.at)+"  "+x.text)).join("")}</details>
        ${!["done","stopped"].includes(j.state)?action("stopAsk","结束调度","stop","fd-link fd-danger"):""}
      </details>
      ${action("list","全部团队任务","layers","fd-wide fd-link")}`;
    const page=show("团队进度",content,{teamId:j.id,rev:j.revision});
    const fingerprint=job=>JSON.stringify([ctx.isOnline(),link.channel(),job.revision,job.state,job.phase,job.statusText,job.members.map(m=>m.state)]);
    const key=fingerprint(j);
    page.reconcile=()=>{
      const job=lookup(j.id);
      if(!page.busy && job && key!==fingerprint(job)){
        const node=body.parentElement,top=node.scrollTop;
        const expanded=[...body.querySelectorAll("details[open]")].map(x=>x.querySelector("summary")?.firstChild?.textContent);
        view(job);
        for(const el of body.querySelectorAll("details"))if(expanded.includes(el.querySelector("summary")?.firstChild?.textContent))el.open=true;
        node.scrollTop=top;
      }
    };
  }
  function member(j,m){
    if(!m)return view(j);
    show("成员详情",`${rolePicker(m.pick,m.task.title)}
      ${tip(providers[m.pick.provider]+" · "+m.pick.profileId+" · "+(m.confirmed?"执行端已接受参数":"已请求，未确认实际档位"))}
      ${lines(m.task.task||phaseNames[m.phase])}
      ${m.task.check?tip("检查要求 · "+m.task.check):""}
      ${m.error?tip(m.error):""}
      ${m.threadId?action("original","打开成员会话","right","fd-wide fd-accent",`data-member="${m.key}"`):""}
      ${m.answer?lines(m.answer):""}
      ${m.proof?tip(m.proof.description):""}
      ${action("view","返回团队进度","back","fd-wide",identify(j.id))}`,{teamId:j.id});
  }
  function revise(j){
    const token=scope()+":"+j.id;
    const page=show("给负责人追加要求",`${briefBlock(j)}
      <div class="fd-input"><textarea id="tmGoal" rows="4" aria-label="团队追加要求" maxlength="1200" placeholder="说清希望调整的方向和不能改动的内容">${esc(notes.get(token)||"")}</textarea>
      </div>
      ${tip("已派任务不强停。负责人保留原始目标，收到补充后重新规划并等你确认，计入原预算。")}
      ${status()}${action("submitEdit","补充并重新规划","write","fd-accent fd-wide")}`,
      {teamId:j.id,rev:j.revision});
    $("tmGoal").oninput=e=>{
      if(!active(page))return;
      const value=e.target.value;
      notes.set(token,value);
      if(value)drafts.set("team:"+j.id,"editing");else drafts.delete("team:"+j.id);
    };
  }

  async function act(cmd,el,page,r){
    if(page?.busy)return;
    const id=el.dataset.job||page?.teamId;
    const j=lookup(id);
    try {
      switch(cmd) {
        case "list":return listView();
        case "new":return setup(el.dataset.source||r?.id);
        case "reset":saved.delete(scope());drafts.delete("team-input");return setup();
        case "sync":await link.sync();if(active(page))listView();return;
        case "view":return view(j);
        case "back":{
          const update=show("发起团队任务","",{data:page.data,sources:page.sources,profiles:page.profiles,lookup:0,roster:page.roster});
          options(update);return;
        }
        case "prepare":return prepare(page);
        case "member":return member(j,j.members.find(m=>m.key===el.dataset.member));
        case "original":{
          const m=j?.members.find(m=>m.key===el.dataset.member);
          if(m?.threadId)ctx.open(m.threadId);
          return;
        }
        case "file":{
          const m=j.members.find(m=>m.key===j.finalKey);
          const item=m?.proof?.files[Number(el.dataset.i)];
          if(item&&m.threadId){
            close();
            return api.preview(m.proof.folder+"/"+item.path,{threadId:m.threadId,name:item.path.split(/[\\/]/).pop()});
          }
          return;
        }
        case "revise":return revise(j);
        case "stopAsk":
          show("结束这次调度？",lines(caption(j))+tip("不再派发新任务。已经启动的成员会继续完成本轮，可到各自的会话中手动停止。")+status()+
            action("stop","确认结束调度","stop","fd-danger fd-wide")+action("view","返回进度","back","fd-wide",identify(id)),{teamId:id,rev:j.revision});return;
      }
      if(!["start","approve","pause","resume","submitEdit","stop","accept"].includes(cmd))return;
      if(cmd==="start" && page.currentChannel!==link.channel())throw teamError("运行线路已变化，请重新核对");
      const request=cmd==="start"?page.request:{action:cmd==="submitEdit"?"revise":cmd,id,revision:page.rev,
        ...(cmd==="submitEdit"?{text:$("tmGoal").value}:{})};
      page.busy=true;
      posts.add(page);
      el.disabled=true;
      notify(page,"等待电脑确认…");
      try {
        await link.issue(request);
        if(page.scope!==scope())return;
        if(cmd==="start" && saved.get(scope())===page.data){
          saved.delete(scope());drafts.delete("team-input");
        }
        if(cmd==="submitEdit"){notes.delete(scope()+":"+id);drafts.delete("team:"+id);}
        if(active(page))view(lookup(request.id));
        refresh();
      }finally{
        posts.delete(page);page.busy=false;el.disabled=false;
      }
    }catch(e){
      if(e.uncertain){el.disabled=true;void link.sync();}
      notify(page,e.message||"请重新核对工作台");
    }
  }
  return {portal,act,jobs,pending,activeJobs,ownRows,wake:link.wake,sleep:link.sleep,sync:link.sync,
    stop:async j=>link.issue({id:j.id,action:"stop",revision:j.revision})};
}
