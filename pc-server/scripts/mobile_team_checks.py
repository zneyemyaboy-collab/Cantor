"""Team mode mobile tests. All routes and model responses are fixtures."""
team_fixture = r"""
const oldFetchTeam=window.fetch;
const tId=f.threads[0].id;
f.jobs=[];
f.launches=[];
f.older=false;
f.inputs=[];
window.f=window.fixture;
const normalTimer=window.setInterval;
window.setInterval=(fn,ms,...args)=>normalTimer(fn,ms===2300?125:ms,...args);
const step=(n)=>({title:n===1?"交互方案":"兼容性检查",task:n===1?"核对点击路径":"核对窄屏尺寸",
 level:n===1?"critical":"light",check:"保留所有入口",after:[]});
const buildPlan=(mode)=>({summary:"分析两个方案，比较操作步数和触达范围。",mode,steps:[step(1),step(2)]});
const profileList=[{provider:"codex",id:"a"},{provider:"antigravity",id:"c"},{provider:"deepseek",id:"d"}];
const models=[{model:"large-pro",displayName:"旗舰推理",supportedReasoningEfforts:["low","medium","high","xhigh"]},
 {model:"standard",displayName:"通用推理",supportedReasoningEfforts:["medium"]},
 {model:"quick-flash",displayName:"快速模型",supportedReasoningEfforts:["low","medium"]}];
window.fetch=async(path,opt={})=>{
 const u=new URL(path,location.href);
 if(!u.pathname.startsWith(base+"/")){f.errors.push("wrong prefix");throw new Error("prefix")}
 const route=u.pathname.slice(base.length);
 const b=opt.body?JSON.parse(opt.body):{};
 if(route==="/api/providers")return ok({profiles:profileList});
 if(route==="/api/models") {
   const i=profileList.findIndex(p=>p.provider===u.searchParams.get("provider"));
   return ok({data:[models[i]]});
 }
 if(route==="/api/focus/teams") {
   if(f.older)return ok({},404);
   if(opt.method==="POST"){
     f.inputs.push(b);
     const resolve=f.jobs.find(r=>r.id===b.id);
     if(b.action==="start"){
       const j={id:b.id,cfg:{...b},sourceThreadId:tId,sourceName:"移动端布局优化",createdAt:Date.now(),updatedAt:Date.now(),
         deadline:Date.now()+3600000,state:"confirm",phase:"plan",statusText:"核对计划后再执行",revision:1,
         calls:1,round:0,brief:{goal:b.goal,criteria:b.criteria,additions:[]},members:[],plan:buildPlan(b.mode),log:[]};
       j.members.push({key:"m1",role:"lead",threadId:"codex:a:newjob",task:{title:"负责人"},pick:{provider:"codex",profileId:"a",
         display:"旗舰推理",effort:"xhigh",reason:"关键步骤"},answer:"已提交计划",state:"complete",revision:1});
       f.jobs=[j];
     }else if (b.action==="approve"){
       resolve.state="running";resolve.phase="arena";resolve.calls=3;resolve.statusText="正在独立比较两个候选方案";
       resolve.members.push(...[1,2].map(i=>({key:"m"+(1+i),role:"worker",threadId:"codex:a:job"+i,task:{title:"方案 "+i},
         pick:{provider:profileList[i].provider,profileId:profileList[i].id,display:models[i].displayName,effort:"medium",reason:"已锁定"},state:"running",revision:1})));
     }else if(b.action==="revise"){
       resolve.brief.additions.push(b.text);resolve.revision++;resolve.state="confirm";resolve.statusText="等你确认新计划";
     }else if(b.action==="stop")resolve.state="stopped";
     else if(b.action==="pause")resolve.state="paused";
     else if(b.action==="resume")resolve.state="running";
     return ok({ok:true,teamId:b.id});
   }
   return ok({version:1,jobs:f.jobs});
 }
 if(route==="/api/thread/new"){
    f.launches.push(b);
    const id=b.provider+":"+b.profileId+":sim"+f.launches.length;
    let answer="已汇总测试";
    if(b.text.includes("团队 · 负责人"))answer=JSON.stringify(buildPlan("swarm"));
    if(b.text.includes("团队 · 验收"))answer=JSON.stringify({decision:"pass",summary:"逐条复核记录",
      evidence:[{from:1,criterion:1,quote:"已汇总测试"}]});
    const turn={id:"turn"+f.launches.length,status:"completed",items:[{type:"agentMessage",text:answer}]};
    const thread={id,provider:b.provider,model:b.model,profileId:b.profileId,cwd:b.cwd,live:false,turns:[turn]};
    f.threads.push(thread);
    return ok({thread,turn});
 }
 return oldFetchTeam(path,opt)
};
"""

def check_team(page, width, dark, prefix, errors, screens):
    ev=page.evaluate
    def hit(sel): page.locator(sel).first.click()
    def visible(sel): page.locator(sel).first.wait_for(state="visible")
    def press(cmd): hit('#focusSheet [data-do="tm-'+cmd+'"]')
    def close(): hit('#focusSheet [data-do="close"]')
    def wait(test): page.wait_for_function(test,timeout=12000)
    def photo(label):
        page.wait_for_timeout(220)
        if screens: page.screenshot(path=str(screens/f"{label}-{width}.png"), animations="disabled",scale="css")
        assert not errors,errors
        broken=ev("""[...document.querySelectorAll('#homeView,#focusBody,#focusNav,.tm-row,.tm-pair,.tm-lock,.tm-modes,.tm-crew,.tm-roster,.tm-terms,.tm-controls,.tm-banner,.tm-person,.tm-accounts')].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.id,el.scrollWidth,el.clientWidth])""")
        assert not broken,broken
    def home():
        assert "1.0" in page.inner_text("#conversationHeading")
        hit("#homeMenuBtn")
        photo("menu")
        hit("#focusToggle")
        visible("#teamPortal [data-do=tm-new]")
        assert "2.0" in page.inner_text("#conversationHeading")
        assert "1.0" in page.inner_text("#focusClassic")
    def create():
        hit("#teamPortal [data-do=tm-new]")
        visible("#tmGoal")
        page.fill("#tmGoal","优化工作台，让拇指更容易点到常用入口")
        page.fill("#tmCriteria","保留所有入口")
    visible("#threadListRoot .thread-row")
    home()
    create()
    assert not page.is_visible("#tmLocks") and not page.is_visible("#tmModels") and not page.is_visible("#tmAuto") and not page.is_visible(".tm-modes")
    wait('!document.querySelector("#tmPrepare").disabled')
    page.locator("#focusSheet .sheet-panel").evaluate("el=>el.scrollTop=0")
    assert ev("""document.querySelector('#tmPrepare').getBoundingClientRect().bottom<=innerHeight""")
    photo("simple")
    hit('#tmAdvanced>summary')
    hit('#focusBody [data-mode="hybrid"]')
    page.check('input[data-account="antigravity:c"]')
    page.check('input[data-account="deepseek:d"]')
    wait('!document.querySelector("#tmPrepare").disabled')
    page.locator("#focusSheet .sheet-panel").evaluate("el=>el.scrollTop=0")
    photo("setup")
    hit(".tm-tuning summary")
    page.select_option('select[data-lock="worker"]','antigravity:c:standard')
    page.select_option('select[data-level="worker"]','medium')
    assert page.locator("select[data-level=worker] option").count()==2
    page.locator("#tmLocks").scroll_into_view_if_needed()
    photo("assign")
    assert ev("f.inputs.length===0&&f.launches.length===0")
    press("prepare")
    photo("handoff")
    press("start")
    visible("#focusBody [data-do=tm-approve]")
    assert ev('f.inputs[0].locks.worker.effort==="medium" && f.inputs[0].clientRequestId && f.inputs[0].mode==="hybrid"')
    photo("plan")
    press("approve")
    visible('#focusBody [data-do=tm-pause]')
    assert page.locator('#focusBody .crew-flow[data-live=true] [data-progress=active]').count()==1
    assert page.locator('#focusBody .crew-wire.is-flow').count()==1
    photo("progress")
    close()
    photo("active")
    assert ev("""document.querySelector('#teamPortal .tm-direct').getBoundingClientRect().width<110""")
    assert page.locator('#teamPortal .crew-flow[data-live=true]').count()==1
    page.emulate_media(reduced_motion="reduce")
    assert ev("""document.querySelector('#teamPortal').getAnimations({subtree:true}).length===0""")
    page.emulate_media(reduced_motion="no-preference")
    hit('#focusFilters [data-tab="live"]')
    visible("#teamPortal [data-do=tm-view]")
    assert "3" in page.inner_text('#focusFilters [data-tab="live"]')
    hit('#focusFilters [data-tab="home"]')
    hit("#teamPortal .tm-direct")
    visible('#focusBody #tmGoal')
    close()
    hit("#teamPortal [data-do=tm-view]")
    press("pause")
    visible('#focusBody [data-do=tm-resume]')
    assert page.locator("#focusBody .crew-flow[data-live=false]").count()==1
    press("resume")
    press("revise")
    page.fill("#tmGoal","保留本次验收依据")
    press("submitEdit")
    wait('f.jobs[0].revision===2')
    close()
    photo("board")
    hit("#focusClassic")
    hit('#focusBody [data-do="leave"]')
    visible('#threadListRoot')
    assert ev('f.jobs[0].state==="confirm"')
    home_btn=page.locator("#homeMenuBtn")
    home_btn.click()
    hit("#focusToggle")
    visible("#teamPortal [data-do=tm-view]")
    hit("#focusClassic")
    hit('#focusBody [data-do="stopAll"]')
    visible("#threadListRoot")
    assert ev('f.jobs[0].state==="stopped"')
    ev('f.older=true')
    home()
    create()
    wait('!document.querySelector("#tmPrepare").disabled')
    assert "前台" in page.inner_text("#tmScope")
    page.fill("#tmCriteria","")
    press("prepare")
    assert "逐项核对" in page.inner_text("#focusBody")
    assert ev('fixture.launches.length===0')
    press("back")
    page.fill("#tmCriteria","保留所有入口")
    assert ev('document.querySelector("#tmFiles option[value=\\"1\\"]").disabled')
    hit('#tmAdvanced>summary')
    hit('#focusBody [data-mode="swarm"]')
    hit('#tmAdvanced>summary')
    press("prepare")
    press("start")
    visible("#focusBody [data-do=tm-approve]")
    press("approve")
    wait('f.launches.length===5')
    visible('#focusBody [data-do=tm-accept]')
    assert ev('f.launches.every(x=>x.permissionMode==="safe" && x.provider==="codex" && x.model==="large-pro" && x.clientRequestId)')
    photo("verified")
    press("accept")
    close()
    hit("#focusClassic")
    visible("#threadListRoot")
    assert not errors and not ev("fixture.errors"),(errors,ev("fixture.errors"))
    print("PASS Team host and phone",prefix or "direct",width,flush=True)
