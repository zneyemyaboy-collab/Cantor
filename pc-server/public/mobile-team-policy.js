// Shared by the paired phone and the host. The planner can propose assignments,
// never an endpoint, new permissions, a filesystem path, or a larger budget.
export const modes = Object.freeze({ auto:"自动", single:"单人", arena:"Arena", swarm:"Swarm", hybrid:"混合" });
export const strategies = Object.freeze({ quality:"质量优先", balanced:"均衡", economy:"节省", speed:"速度优先" });
export const roles = Object.freeze({ lead:"负责人", worker:"执行", judge:"独立评审", merge:"整合", verify:"验收", repair:"返修" });
export const providers = Object.freeze({codex:"Codex",antigravity:"Antigravity",deepseek:"DeepSeek"});
export const effortNames = Object.freeze({ minimal:"最低", low:"低", medium:"中", high:"高", xhigh:"极高", max:"最高", ultra:"最高", persistent:"持续" });
const strength = { none:0, minimal:0, low:1, medium:2, normal:2, high:3, xhigh:4, max:4, ultra:4 };
const difficulty = { light:1, standard:2, critical:3 };
export const teamError = message => Object.assign(new Error(message), { status:409, code:"team_conflict" });
export const clip = (s,n=200) => typeof s === "string" ? s.trim().slice(0,n) : "";
const required = (s,n,label) => {
  if (typeof s !== "string" || !s.trim() || s.length > n) throw teamError(label+"为空或过长");
  return s.trim();
};
export function accountId(p) { return p.provider + ":" + (p.profileId || p.id || "default"); }
export function enabledProfile(p) {
  return p && Object.hasOwn(providers,p.provider) && p.installed !== false && !p.health?.disabled &&
    !["unavailable","auth_error","rate_limited","limited","disabled"].includes(p.health?.status) &&
    p.authenticated !== false && p.loggedIn !== false;
}
export function remaining(q) {
  if (!q || q.stale || q.available === false || q.statusTone === "unknown") return null;
  const nums = [q.remainingPercent, ...(q.buckets || []).map(b=>b.remainingPercent)]
    .filter(v=>v!==null && v!=="" && v!==undefined && Number.isFinite(Number(v))).map(Number);
  return nums.length ? Math.max(0,Math.min(100,...nums)) : null;
}
function capability(model,levels) {
  // A hint for routing, not a price or quality guarantee. Manual assignments win.
  const s = model.toLowerCase();
  if (/(?:mini|lite|nano|haiku|flash|fast|instant|small|quick)/.test(s)) return 1;
  if (/(?:opus|pro\b|ultra|flagship|reasoner|thinking|astra|sol\b)/.test(s) ||
      levels.some(v=>strength[v]>=4)) return 3;
  return 2;
}
export function modelRows(profile,models,quota=profile.quota) {
  if (!enabledProfile(profile)) return [];
  const key = accountId(profile);
  const profileId = profile.profileId || profile.id || "default";
  const output = new Map();
  for (const item of models || []) {
    const model = clip(item.model || item.id,160);
    if (!model || item.disabled || item.hidden || item.available === false ||
        (item.provider && item.provider !== profile.provider) || (item.profileId && item.profileId !== profileId)) continue;
    const levels = [...new Set((item.supportedReasoningEfforts || []).map(x=>clip(
      typeof x === "string" ? x : x?.reasoningEffort || x?.value || x?.id,32)).filter(Boolean))];
    const preferred = levels.includes(item.defaultReasoningEffort) ? item.defaultReasoningEffort : "";
    const id = key + ":" + model;
    output.set(id,{id,model,account:key,provider:profile.provider,profileId,display:clip(item.displayName,90)||model,
      levels, preferred, tier:capability(model,levels), isDefault:!!item.isDefault, remaining:remaining(quota)});
  }
  return [...output.values()];
}
export function matchEffort(entry, requested, manual = false) {
  if (manual && requested && !entry.levels.includes(requested)) throw teamError("所选模型不再支持已锁定的思考档位");
  if (entry.levels.includes(requested)) return requested;
  const known = entry.levels.filter(x=>Object.hasOwn(strength,x));
  const want = strength[requested] ?? 2;
  return known.sort((a,b)=>Math.abs(strength[a]-want)-Math.abs(strength[b]-want) || strength[b]-strength[a])[0] ||
    (entry.preferred !== "persistent" ? entry.preferred : "") || "";
}
export function validOptions(input, catalog) {
  if (!input || !Object.hasOwn(modes,input.mode) || !Object.hasOwn(strategies,input.strategy)) throw teamError("请选择团队模式和调度策略");
  const int = (name,min,max) => {
    if (!Number.isInteger(input[name]) || input[name]<min || input[name]>max) throw teamError("请核对成员数和本轮预算");
    return input[name];
  };
  const cfg = {
    mode:input.mode, strategy:input.strategy, size:int("size",2,4), parallel:int("parallel",1,4),
    budget:int("budget",3,24), minutes:int("minutes",5,180), repairs:int("repairs",0,2),
    reserve:int("reserve",0,95), unattended:input.unattended===true, files:input.files===true,
    locks:{}, accounts:[...new Set(Array.isArray(input.accounts)?input.accounts:[])],
  };
  if (!cfg.accounts.length || cfg.accounts.length>8 || cfg.accounts.some(x=>typeof x!=="string" || !catalog.some(c=>c.account===x))) throw teamError("所选账号不可用，请刷新模型目录");
  for (const role of ["lead","worker","verify"]) {
    const lock = input.locks?.[role];
    if (!lock?.id) continue;
    const entry = catalog.find(e=>e.id===lock.id && cfg.accounts.includes(e.account));
    if (!entry) throw teamError("已锁定的模型不可用，请重新选择");
    if (lock.effort) matchEffort(entry,lock.effort,true);
    cfg.locks[role] = { id:entry.id,effort:lock.effort || "" };
  }
  if (input.mode!=="auto" && cfg.budget < requiredCalls(input.mode,cfg.size)) throw teamError("调用上限不足以完成规划、执行和验收");
  return cfg;
}

export function requiredCalls(mode,size) {
  // Includes a lead, workers, synthesis and an independent verdict.
  return mode==="single" ? 3 : mode==="arena" ? size+4 : mode==="hybrid" ? size+6 : size+3;
}

export function eligible(catalog,cfg) {
  return catalog.filter(m=>cfg.accounts.includes(m.account) && (m.remaining==null || (m.remaining>0 && m.remaining>=cfg.reserve)));
}
export function assign(catalog,cfg,role,{level="standard", number=0, used=[], previous=[], preferred=""}={}) {
  const pool=eligible(catalog,cfg);
  const lead=role==="lead" || role==="merge";
  const judge=role==="judge" || role==="verify";
  const fix=role==="repair";
  const lock=cfg.locks[judge?"verify":lead?"lead":"worker"];
  const critical=lead || judge || fix || level==="critical";
  const tier = critical ? 3 : level==="light" ? 1 : cfg.strategy==="quality" ? 3 : cfg.strategy==="balanced" ? 2 : 1;
  const effort = critical ? "xhigh" : level==="light" ? "low" : tier===3 ? "high" : tier===2 ? "medium" : "low";
  const order=pool.filter(m=>!lock || m.id===lock.id);
  if (!order.length) throw teamError(lock ? "锁定模型不可用或额度低于保留值" : "可用模型不足，请检查账号或保留额度");
  const score=m=>{
    const distance=Math.abs(tier-m.tier);
    const alternative = !previous.some(p=>p.provider===m.provider);
    const independent = !previous.some(p=>p.model===m.model);
    return -distance*30 + (m.isDefault?3:0) + (m.remaining==null?0:m.remaining/25)
      + (preferred===m.id?15:0) + (judge&&alternative?18:0) + (judge&&independent?14:0)
      - used.filter(p=>p.id===m.id).length*18 - used.filter(p=>p.provider===m.provider).length*6
      + (fix && independent?17:0);
  };
  order.sort((a,b)=>score(b)-score(a) || a.id.localeCompare(b.id));
  const pick=order[0];
  const actual=matchEffort(pick,lock?.effort||effort,!!lock?.effort);
  const source=lock ? "已锁定" : preferred===pick.id ? "负责人建议" : critical ? "关键步骤" :
    level==="light" ? "常规任务" : strategies[cfg.strategy];
  const fallback=!actual?"使用引擎默认档":(!lock?.effort && actual!==effort)?"按支持档位调整":"";
  const label=judge && previous.length ? previous.some(p=>p.model===pick.model) ? "同模型新会话" : "异模型复核" : "";
  return { ...pick,effort:actual,role,number,reason:[source,fallback,label,pick.remaining==null?"额度未知":""].filter(Boolean).join(" · ") };
}
export function makeBrief(input) {
  const goal=required(input.goal,5000,"目标");
  const criteria=Array.isArray(input.criteria) ? input.criteria : [];
  if (!criteria.length || criteria.length>12) throw teamError("请填写 1 至 12 条验收要求");
  return {goal,criteria:criteria.map(c=>required(c,240,"验收要求")),additions:[]};
}

export function jsonAnswer(raw) {
  const text=clip(raw,48000).replace(/^```(?:json)?\s*/i,"").replace(/\s*```$/,"");
  try{
    const value=JSON.parse(text);
    if (value && typeof value==="object" && !Array.isArray(value)) return value;
  }catch{}
  throw teamError("回复格式不符合要求，已停止自动派发");
}
export function decodePlan(raw,cfg,models) {
  const input=jsonAnswer(raw);
  const mode=cfg.mode==="auto" ? input.mode : cfg.mode;
  if (!["single","arena","swarm","hybrid"].includes(mode)) throw teamError("负责人没有明确选择执行模式");
  const list=input.steps;
  if (!Array.isArray(list) || list.length<(mode==="single"?1:2) || list.length>(mode==="single"?1:cfg.size)) throw teamError("负责人给出的分工超出人数限制");
  const steps=list.map((s,index)=>{
    const deps=s?.after ?? [];
    if (!Array.isArray(deps) || deps.some(n=>!Number.isInteger(n)||n<1||n>=index+1)) throw teamError("计划依赖应指向前面的成员");
    const level=Object.hasOwn(difficulty,s.level)?s.level:"standard";
    const preferred=models.find(m=>m.id===s.model)?.id || "";
    return { title:required(s.title,60,"成员职责"),task:required(s.task,900,"子任务"),
      check:required(s.check,300,"检查方法"),level,preferred,after:mode==="arena"?[]:[...new Set(deps)] };
  });
  return { mode,steps,summary:required(input.summary,450,"目标复述") };
}

export function decide(raw, reports, {count=0, arena=false, files=false}={}) {
  const verdict=jsonAnswer(raw);
  const hold=reason=>({decision:"hold",reason});
  if (!["pass","repair","hold"].includes(verdict.decision)) return hold("评审结论不明确");
  const summary=clip(verdict.summary,500);
  if (!summary || verdict.decision==="hold") return hold(summary||"需要你判断");
  if (arena && (!Number.isInteger(verdict.winner) || verdict.winner<1 || verdict.winner>reports.length)) return hold("评审未选出有效候选");
  const refs=verdict.evidence;
  if (!Array.isArray(refs)||!refs.length||refs.length>12) return hold("评审缺少直接证据");
  const receipts=[];
  for (const ref of refs) {
    const text=clip(ref?.quote,220);
    const item=reports[ref?.from-1];
    if (!Number.isInteger(ref?.from) || !item || text.length<4 || !item.includes(text) ||
        (count && (!Number.isInteger(ref.criterion)||ref.criterion<1||ref.criterion>count))) return hold("证据无法与本轮成果对应");
    receipts.push({from:ref.from,criterion:ref.criterion||0,quote:text});
  }
  if (arena && (!refs.some(r=>r.from===verdict.winner) || new Set(refs.map(r=>r.from)).size!==reports.length)) return hold("还没有比较全部候选");
  if (verdict.decision==="repair") {
    const gap=clip(verdict.gap,360);
    if (!gap || !Number.isInteger(verdict.criterion) || verdict.criterion<1 || verdict.criterion>count ||
        !refs.some(r=>r.criterion===verdict.criterion) || /(?:无法|缺少|未能|没有|尚未).{0,6}(?:验证|核实|证据)|[?？]/.test(gap)) return hold("尚未证实具体缺陷，未返修");
    return {decision:"repair",reason:summary,criterion:verdict.criterion,gap,refs:receipts};
  }
  if (count && new Set(refs.map(r=>r.criterion)).size!==count) return hold("验收要求尚未逐条核对");
  if (files && !refs.some(r=>r.from===reports.length)) return hold("缺少对实际文件检查记录的引用");
  return {decision:"pass",reason:summary,winner:arena?verdict.winner:undefined,refs:receipts};
}
