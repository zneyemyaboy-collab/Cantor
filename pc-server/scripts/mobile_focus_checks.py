"""Paired phone UI simulator. All traffic is handled by mobile-browser.py."""
focus_fixture = r"""
const now = Math.floor(Date.now()/1000);
const task=(p,provider,name,preview,live,age,changes={})=>({
  id:provider+":"+p+":sample",profileId:p,provider,model:"model-"+p,name,preview,
  cwd:"C:/workspace",permissionMode:"workspace",live,updatedAt:now-age,
  turns:[{id:"t"+p,status:live?"inProgress":"completed",items:[
    {id:"u"+p,type:"userMessage",content:[{type:"text",text:"请保留原始文件。必须检查输出结果。"}]},
    {id:"r"+p,type:"agentMessage",text:preview,phase:"final_answer"}]}],...changes,
});
f.threads=[
  task("a","codex","移动端布局优化","两个版本都已导出。",true,135,{pendingCount:1,blockingPendingCount:1}),
  task("b","codex","逆变器仿真","稳态误差已降到 2.4%，正在对照不同负载下的波形。",true,18),
  task("c","antigravity","山谷摄影集","已完成前 6 页的图文排版，正在核对跨页裁切。",true,82),
  task("d","deepseek","课程讲义校对","校对完成，附修订清单。",false,620),
  task("e","codex","上周的记录","保留归档前的备注。",false,846000,{followUp:true,followUpNote:"周末看资料"}),
];
f.threads[1].turns[0].plan=[{step:"读取波形",status:"completed"},{step:"满载验证",status:"completed"},
 {step:"轻载测试",status:"in_progress"},{step:"导出报告",status:"pending"}];
f.threads[2].turns[0].items[1].text+="\n![排版预览](C:/workspace/album-wide.png)";
f.threads[3].turns[0].items[1].text+="\n[讲义](C:/workspace/notes.pdf)";
f.ask={kind:"userInput",id:"req-a",threadId:f.threads[0].id,requestVersion:"version-one",title:"导出设置",isBlocking:true,
  questions:[{id:"size",question:"先导出手机预览版，还是直接出高清版？",options:["手机预览版","高清版"]}]};
f.perm={kind:"command",id:"req-c",threadId:f.threads[2].id,requestVersion:"v-c",isBlocking:true,title:"运行排版测试？",command:"npm run test:layout"};
f.reviews=[];
f.veil=false;
const originalFetch=window.fetch;
window.fetch=async (path,opts={})=>{
  const url=new URL(path,location.href);
  const route=url.pathname.slice(base.length);
  if(route==="/api/focus/reviews"){
    if(!url.pathname.startsWith(base+"/")) f.errors.push("Review path");
    if(f.oldHost) return ok({},404);
    if(opts.method==="POST"){
      const input=JSON.parse(opts.body);
      f.requests.push({route,...input});
      if(input.action==="start"){
        f.reviews=[{...input,id:"review-123",title:"逆变器仿真",active:true,status:"waiting",
          message:"等本轮结束后复核",updatedAt:Date.now(),rounds:0,limit:input.maxRounds,log:[],deadline:Date.now()+1800000}];
      } else f.reviews=[];
      return ok({ok:true,threadId:input.threadId,review:f.reviews[0]});
    }
    return ok({available:true,reviews:f.reviews});
  }
  if(f.ambiguous && route==="/api/turn"){f.ambiguousCount=(f.ambiguousCount||0)+1;throw new TypeError("offline");}
  return originalFetch(path,opts);
};
"""

def check_focus(page,width,dark,prefix,errors,screens):
    ev, wait = page.evaluate, page.wait_for_function
    def click(s): page.locator(s).first.click()
    def visible(s): page.locator(s).first.wait_for(state="visible")
    def closed(): page.locator("#focusSheet").wait_for(state="hidden")
    def check_header():
        # Search and the board shortcut share the header on the session list.
        assert ev("""() => {
            const buttons = [...document.querySelectorAll('#homeView .top-header button')]
              .filter(b => b.offsetWidth).map(b => b.getBoundingClientRect());
            return buttons.every((b,i) => b.left >= 0 && b.right <= innerWidth &&
              (!i || b.left >= buttons[i-1].right - .1));
        }"""), ("overlapping header controls", width)
    def press(cmd): click('#focusSheet [data-do="'+cmd+'"]')
    def card(key,cmd): click(f'#focusList [data-id*=":{key}:"] [data-do="{cmd}"]')
    def write_events():
        return ev('fixture.requests.filter(r=>r.clientRequestId&&r.route!=="/api/delivery/status").map(x=>[x.route,x.threadId,x.text])')
    def shot(name):
        if screens:
            page.wait_for_timeout(180)
            if name not in ("focus","classic") and page.locator("#toast").is_visible():
                page.locator("#toast").wait_for(state="hidden")
            page.screenshot(path=str(screens/f"{name}-{width}.png"), animations="disabled",scale="css")
    def clean():
        assert not errors, errors
        assert not ev("fixture.errors"), ev("fixture.errors")
        assert ev("document.documentElement.scrollWidth <= innerWidth")
        assert not ev("""[...document.querySelectorAll('#focusList article,#focusBody,#focusLead,.fd-row,.fd-card button')]
            .some(x=>x.clientWidth>0&&x.scrollWidth>x.clientWidth+2)"""),ev("""[...document.querySelectorAll('#focusList article,#focusBody,#focusLead,.fd-row,.fd-card button')]
            .filter(x=>x.clientWidth&&x.scrollWidth>x.clientWidth+2).map(x=>[x.className,x.clientWidth,x.scrollWidth])""")
    def enter():
        click("#homeMenuBtn")
        click("#focusToggle")
        visible("#focusBoard")
        visible("#focusList article")
        assert not page.is_visible("#threadListRoot")
        assert ev('document.getElementById("app").dataset.cantorUi === "2.0"')
        check_header()
    def classic():
        click("#focusClassic")
        visible("#threadListRoot")
        assert not page.is_visible("#focusBoard")
        assert ev('!document.getElementById("app").hasAttribute("data-cantor-ui") && !homeView.inert')
        check_header()
    visible('[data-open-thread="codex:b:sample"]')
    assert not page.locator("#focusNav,#homeFooter").count() and not page.is_visible("#focusSwitch")
    assert not ev("performance.getEntriesByType('resource').some(r=>/mobile-focus/.test(r.name))")
    click('[data-open-thread="codex:b:sample"]')
    visible("#promptInput")
    page.fill("#promptInput","原版尚未提交的草稿")
    click("#backBtn")
    visible("#homeView")
    ev('fixture.source.fire("server_request",{request:fixture.ask})')
    shot("classic")
    enter()
    page.wait_for_timeout(950)
    shot("focus")
    clean()
    assert ev('document.querySelector("#focusLead h2").textContent.includes("1")')
    assert page.locator("#focusPriority article").count()==1
    assert page.locator("#focusRows article").count()<=2
    assert page.locator("#focusRows .is-live .fd-active-mark .cc-spin").count()>=1
    wait("""() => {
        const bar = document.querySelector('#focusRows [data-id*=":b:"] progress');
        return bar && bar.value === 2 && bar.max === 4;
    }""")
    assert page.locator(".fd-number").inner_text().strip()=="1"
    assert not page.locator('#teamPortal, [data-do^="tm-"], .crew-welcome').count()
    assert not page.locator("#focusNav,#homeFooter,[data-do=results],[data-do=board],[data-tab=result]").count()
    assert page.locator("#focusLead [data-do=composeGlobal]").get_attribute("aria-label")=="下指令"
    assert not page.is_visible("#dotLaunch") and not page.is_visible("#focusSwitch")
    assert page.is_visible("#homeSessions")
    assert not write_events(),write_events()
    page.set_viewport_size({"width": 750, "height": 360})
    clean()
    page.set_viewport_size({"width": width, "height": {320:640,371:768,430:932}.get(width,855)})
    card("b","compose")
    assert ev('homeView.inert && document.activeElement === focusText')
    page.fill("#focusText","改变输入电压后再测一组")
    shot("compose")
    clean()
    press("close")
    assert ev('!homeView.inert')
    classic()
    click('[data-open-thread="codex:b:sample"]')
    wait('document.querySelector("#promptInput").value==="原版尚未提交的草稿"')
    click("#backBtn")
    enter()
    card("b","compose")
    assert page.input_value("#focusText")=="改变输入电压后再测一组"
    assert ev("!window.LoomaCanSwitchLine(true)")
    press("idea")
    closed()
    card("b","compose")
    assert page.input_value("#focusText")==""
    click("#focusBody details summary")
    press("pasteIdea")
    assert page.input_value("#focusText")=="改变输入电压后再测一组"
    press("criteria")
    page.fill("#criterionText","保留旧波形")
    press("add")
    press("star")
    press("compose")
    assert page.is_checked("#fdInclude")
    press("queue")
    closed()
    events=write_events()
    assert len(events)==1 and events[0][0]=="/api/thread/queue" and "保留旧波形" in events[0][2],events
    card("b","more")
    press("review")
    click("#fdReviewSummary")
    visible('#focusBody [value="repair"]')
    shot("review")
    clean()
    click('#focusBody [value="repair"]')
    press("startReview")
    closed()
    assert ev('fixture.reviews[0].maxRounds===1&&fixture.reviews[0].expectedTurnId==="tb"')
    click("#focusClassic")
    press("stopAll")
    closed()
    visible("#threadListRoot")
    assert not ev("fixture.reviews") and len(write_events())==3
    enter()
    card("a","resolve")
    page.fill('#focusRequest [data-q-free]',"先出手机预览")
    shot("resolve")
    clean()
    press("close")
    classic()
    enter()
    card("a","resolve")
    assert page.input_value('#focusRequest [data-q-free]')=="先出手机预览"
    ev('fixture.source.fire("server_request",{request:fixture.perm})')
    ev('fixture.threads[0].pendingCount=fixture.threads[0].blockingPendingCount=0')
    click('#focusRequest [type="submit"]')
    visible('#focusRequest [data-apr-req]')
    assert ev('fixture.requests.find(x=>x.route==="/api/server-request").answers.size.answers[0]==="先出手机预览"')
    assert ev('fixture.requests.find(x=>x.route==="/api/server-request").requestVersion==="version-one"')
    ev('fixture.source.fire("server_request",{request:{...fixture.perm,requestVersion:"replacement"}})')
    closed()
    assert len(write_events())==4
    card("c","resolve")
    click('#focusRequest [data-decision="decline"]')
    closed()
    assert ev('fixture.requests.find(x=>x.route==="/api/approval").requestVersion==="replacement"')
    click('[data-do="tab"][data-tab="live"]')
    visible(".fd-thumb")
    shot("running")
    click(".fd-output")
    visible("#mediaLightbox")
    ev('window.LoomaHandleBackPress()')
    page.locator("#mediaLightbox").wait_for(state="hidden")
    click('[data-do="tab"][data-tab="home"]')
    shot("quiet")
    click('#focusLead [data-do="composeGlobal"]')
    page.fill("#focusText","逆变器：增加一组对照\n山谷：导出预览文件")
    press("split")
    assert page.locator(".fd-batch select").first.input_value()=="codex:b:sample"
    shot("dispatch")
    clean()
    press("dispatch")
    wait('document.querySelectorAll(".fd-batch[data-sent]").length===2')
    assert write_events()[-2:]==[["/api/thread/queue","codex:b:sample","增加一组对照"],["/api/thread/queue","antigravity:c:sample","导出预览文件"]]
    press("close")
    # Close after bytes have left, before the first acknowledged item comes
    # back. Reopening the batch must never show that accepted line again.
    ev('fixture.delay["/api/thread/queue"]=950')
    click('#focusLead [data-do="composeGlobal"]')
    page.fill("#focusText","逆变器：已发出的一条\n山谷：尚未发送的一条")
    press("split")
    press("dispatch")
    wait('fixture.requests.some(x=>x.text==="已发出的一条")')
    press("close")
    closed()
    page.wait_for_timeout(1130)
    click('#focusLead [data-do="composeGlobal"]')
    visible("#focusText")
    assert page.input_value("#focusText")=="山谷摄影集：尚未发送的一条"
    ev('fixture.delay["/api/thread/queue"]=0')
    press("split")
    press("dispatch")
    wait('document.querySelectorAll(".fd-batch[data-sent]").length===1')
    assert [x[2] for x in write_events()[-2:]]==["已发出的一条","尚未发送的一条"]
    press("close")
    click('[data-do="tab"][data-tab="later"]')
    visible('#focusList [data-id*=":d:"] .fd-output')
    card("d","file")
    visible("#filePreviewModal")
    click("#filePreviewCloseBtn")
    page.locator("#filePreviewModal").wait_for(state="hidden")
    card("d","accept")
    press("acceptNow")
    closed()
    wait('!document.querySelector(\'#focusList [data-id*=":d:"]\')')
    click("#homeSessions")
    visible("#threadListRoot")
    check_header()
    click('#focusSwitch')
    visible("#focusBoard")
    page.reload()
    visible("#focusBoard")
    visible("#focusList article")
    card("b","compose")
    assert page.is_checked("#fdInclude")
    page.fill("#focusText","补充记录")
    press("send")
    closed()
    assert ev('fixture.last.steer && fixture.last.expectedTurnId==="tb"&&!fixture.last.allowInterruptOnSteerFallback')
    ev('fixture.oldHost=true')
    card("b","more")
    press("review")
    visible('#focusBody [data-do="self"]')
    assert "尚未加载" in page.inner_text("#focusBody")
    press("self")
    assert "只检查和汇报" in page.input_value("#focusText")
    press("queue")
    closed()
    assert "只检查和汇报" in write_events()[-1][2]
    page.context.set_offline(True)
    ev('window.dispatchEvent(new Event("offline"))')
    wait('document.querySelector("#focusLead").textContent.includes("当前进度未知")')
    card("c","compose")
    page.fill("#focusText","断线不送")
    press("send")
    wait('document.querySelector("#focusBody [data-status]").textContent.includes("未连接")')
    assert len(write_events())==2 and page.input_value("#focusText")=="断线不送"
    page.context.set_offline(False)
    ev('window.dispatchEvent(new Event("online"))')
    press("close")
    wait('document.querySelector("#connDot").classList.contains("is-online")')
    card("c","compose")
    page.fill("#focusText","不可重发")
    ev('fixture.ambiguous=true')
    press("send")
    wait('document.querySelector("#focusBody [data-status]").textContent.includes("无法确认")')
    assert ev('fixture.ambiguousCount')==1
    assert page.input_value("#focusText")=="不可重发"
    press("close")
    classic()
    clean()
    enter()
    page.goto("https://cantor.invalid"+prefix+"/m?mode=classic")
    visible("#threadListRoot")
    assert not page.locator("#focusNav,#homeFooter").count() and not page.is_visible("#focusSwitch")
    assert not ev("localStorage.getItem('cantor-focus-mode-v1:'+fixture.base)")
    assert not write_events()
    assert ev('fixture.requests.some(r=>r.route==="/api/delivery/status")'), "recover by read only"
    # A direct 2.0 link must not lock the next visit into that version.
    page.goto("https://cantor.invalid"+prefix+"/m?mode=focus")
    visible("#focusBoard")
    visible("#focusRows article")
    assert ev('location.search === "" && localStorage.getItem("cantor-focus-mode-v1:"+fixture.base)==="on"')
    click("#focusLead [data-do=digest]")
    assert ev('homeView.inert && focusSheet.contains(document.activeElement)')
    page.keyboard.press("Escape")
    closed()
    assert ev('!homeView.inert && document.activeElement.dataset.do==="digest"')
    classic()
    page.reload()
    visible("#threadListRoot")
    visible('[data-open-thread="codex:b:sample"]')
    assert not page.is_visible("#focusBoard")
    assert not ev("performance.getEntriesByType('resource').some(r=>/mobile-focus/.test(r.name))")
    print("PASS focus",prefix or "direct",width,"dark" if dark else "light",flush=True)
