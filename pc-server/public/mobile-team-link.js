import { modelRows, accountId, enabledProfile, teamError } from "./mobile-team-policy.js?v=5d569324cd81";
import { newTeam,controlTeam,tickTeam,runningTeam,viewJob } from "./mobile-team-run.js?v=1b7d39ff38eb";

// A 404 means an older host. Only that condition enables the explicit, text-only
// foreground path. A timeout NEVER transfers ownership of a host job to the phone.
export function createTeamLink(ctx,onUpdate) {
  const {api,scope,enabled,isOnline}=ctx;
  const path="/api/focus/teams";
  const books=new Map();
  let owner="",local,remote=[],channel="checking",timer,flight=null,pending=false,queuing=false;
  let lastSync=0;
  const key=()=> "cantor-team-session-v1:"+scope();
  function bind(){
    if(owner===scope())return;
    owner=scope();
    remote=[];channel="checking";lastSync=0;
    if(!books.has(owner)){
      const history=new Map();
      try{
        for(const j of JSON.parse(sessionStorage.getItem(key())||"[]")){
          if(!j.local)continue;
          if(runningTeam(j)){j.state="interrupted";j.statusText="页面重载，未重放指令，请核对原会话";}
          history.set(j.id,j);
        }
      }catch{}
      books.set(owner,history);
    }
    local=books.get(owner);
  }
  function persist(){
    try{sessionStorage.setItem(key(),JSON.stringify([...local.values()].slice(-6)));}
    catch{api.toast("此页面无法保存团队记录，请在离开前查看成员会话");}
  }
  const results=()=>[...(local?.values()||[]),...remote].sort((a,b)=>b.updatedAt-a.updatedAt);
  // A host SSE can arrive before the POST response. A submitter must await
  // the fresh snapshot too, even if another reader already owns the GET.
  function sync(){
    if(!enabled()||document.hidden)return;
    if(flight){pending=true;return flight;}
    flight=(async()=>{
      do{
        pending=false;
        await readOnce();
      }while(pending && enabled() && !document.hidden);
    })().finally(()=>{flight=null;});
    return flight;
  }
  async function readOnce(){
    bind();
    if(!isOnline()){channel="offline";onUpdate();return;}
    const token=owner;
    try{
      const res=await api.get(path);
      if(token!==scope())return;
      if(res?.version!==1 || !Array.isArray(res.jobs))throw teamError("团队接口未就绪");
      remote=res.jobs;
      channel="host";
      lastSync=Date.now();
    }catch(e){
      if(token===scope())channel=e.status===404?"phone":"offline";
    }finally{
      onUpdate();
    }
  }
  function profiles(){
    const map=new Map();
    for(const p of api.state.profiles)if(enabledProfile(p))map.set(accountId(p),p);
    return [...map.values()];
  }
  async function catalog(accounts) {
    const rows=profiles().filter(p=>accounts.includes(accountId(p)));
    const items=await Promise.allSettled(rows.map(async p=>{
      const query=new URLSearchParams({provider:p.provider,profileId:p.id||"default"});
      const data=await api.get("/api/models?"+query);
      const quota=api.state.quotas.find(q=>q.provider===p.provider && q.profileId===p.id)||p.quota;
      return modelRows(p,Array.isArray(data)?data:data.data,quota);
    }));
    return items.flatMap(r=>r.status==="fulfilled"?r.value:[]);
  }
  function localPort(origin) {
    return {
      allowed:()=>enabled() && !document.hidden && origin===scope() && isOnline(),
      catalog:j=>catalog(j.cfg.accounts),
      reserve:()=>persist(),
      start:async(j,m,text)=>{
        if(!enabled()||document.hidden||origin!==scope()||j.cfg.files||m.writable)throw teamError("前台调度已暂停");
        const {provider,profileId,model,effort}=m.pick;
        const receipt=await api.post("/api/thread/new",{
          provider,profileId,cwd:j.cwd,text,model,effort,permissionMode:provider==="codex"?"safe":"plan",
        });
        api.changed(receipt?.thread?.id||receipt?.threadId);
        return receipt;
      },
      read:async(j,m)=>api.inspect(m.threadId),
    };
  }
  async function pulse(){
    if(!enabled()||document.hidden || !isOnline() || queuing)return;
    const token=scope();
    bind(); queuing=true;
    try {
      const jobs=[...local.values()].filter(runningTeam);
      for(const j of jobs){
        const keyBefore=JSON.stringify(j);
        await tickTeam(j,localPort(token));
        if(token!==scope())return;
        if(keyBefore!==JSON.stringify(j)){
          j.updatedAt=Date.now();persist();onUpdate();
        }
      }
      if((channel!=="phone" && Date.now()-lastSync>(remote.some(runningTeam)?6500:60000))||channel==="offline")void sync();
    }finally{queuing=false;}
  }
  function wake(){
    bind();clearInterval(timer);
    timer=setInterval(()=>void pulse(),2300);
    void sync();
  }
  async function issue(input) {
    if(!enabled() || !isOnline())throw teamError("请等电脑连接恢复");
    const token=scope();
    bind();
    const prior=results().find(j=>j.id===input.id);
    if(input.action==="start" && prior)throw teamError("该指令已交接，请核对工作台");
    const inPhone=prior ? prior.local : channel==="phone";
    if(inPhone){
      if(input.action==="start"){
        if(input.files || [...local.values()].some(runningTeam))throw teamError("兼容模式仅支持一个文字团队");
        const models=await catalog(input.accounts);
        const data=await api.inspect(input.sourceThreadId);
        if(token!==scope() || !enabled() || document.hidden || data.thread?.cwd!==input.expectedCwd)throw teamError("工作区已变化，请重新核对");
        const j=newTeam(input,models,data.thread);
        j.local=true;local.set(j.id,j);
      }else controlTeam(prior,input);
      persist();onUpdate();void pulse();return;
    }
    if(channel!=="host")throw teamError("无法确定电脑端状态，请刷新后重试");
    try{
      const res=await api.post(path,input);
      if(res?.ok!==true)throw teamError("未收到团队回执");
    }finally{if(token===scope())await sync();}
  }
  return {wake,sync,profiles,catalog,issue,results,channel:()=>channel,
    sleep:()=>{clearInterval(timer);if(local)persist();}};
}
