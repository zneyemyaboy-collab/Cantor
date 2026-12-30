"""Interaction checks for the real mobile assets with the local browser fixture.

Run via python scripts/mobile-browser.py --dusk. The fixture has no live endpoints.
"""
import json


dusk_fixture = r"""
const [first, second] = f.threads;
Object.assign(first, {name:"山谷晨雾 · 两版选图", cwd:"C:/workspace/山野画册", reasoningEffort:"high",
  permissionMode:"workspace", pendingCount:1, preview:"清晨和黄昏两版都准备好了。", turns:[{
    id:"album", status:"completed", items:[
      {type:"userMessage",id:"brief",content:[{type:"text",text:"用同一构图，试试清晨和黄昏两种光线。"}]},
      {type:"agentMessage",phase:"commentary",id:"intro",text:"我保留了山脊和水面的层次，只调整光线与雾气。"},
      {type:"commandExecution",command:"echo preview",status:"completed",id:"create",aggregatedOutput:"ok",
        media:[1,2].map(i=>({kind:"image",path:"C:/workspace/valley-study-"+i+".png"}))},
      {type:"agentMessage",phase:"final_answer",id:"final",text:"两版都准备好了。清晨版的远山更淡，黄昏版的湖面多了一层暖光。\n\n建议用第一张做封面，标题放在左上角。"}
    ]}]});
const now = Math.floor(Date.now()/1000);
Object.assign(second,{name:"秋日画册 · 导出印刷版",model:"model-a",reasoningEffort:"persistent",cwd:first.cwd,live:true,startedAt:now-263,updatedAt:now-34});
const sample = (provider, name, workspace, age, live=false)=>({
  id:provider+":"+age, provider, profileId:provider, cwd:"C:/workspace/"+workspace, live,
  startedAt:now-age, name, lastTurnStatus:live?"inProgress":"completed", updatedAt:now-age, turns:[]
});
f.threads.push(sample("deepseek","整理访谈中的修改意见","城市漫游",400,true),
  sample("antigravity","移动端目录与阅读动效","山野画册",900),
  sample("deepseek","汇总校对清单","城市漫游",2400),
  sample("antigravity","换一组暖色封面","印刷样稿",4400));
f.wxItems=[];
f.threads.push(sample("codex","闲置讲稿",first.cwd,72*3600+60));
Object.assign(f.threads[3], {followUp:true, preview:"这段长消息不应撑开首页"});
Object.assign(f.threads[4], {followUp:true, followUpNote:"核对封面的色彩和字号"});
second.pinned=true;
second.preview="正在检查第 16 页的图文间距";
f.threads[2].desktopLive=true;
const arch=sample("deepseek","整理往期封面","山野画册",86500);
second.turns=[{id:"running-turn",status:"inProgress",startedAt:now-263,items:[
  {type:"userMessage",id:"new-brief",content:[{type:"text",text:"导出印刷版，特别留意第 16 页的图文间距。"}]},
  {type:"agentMessage",phase:"commentary",id:"progress",text:"前 15 页已检查完，页脚统一留出 3 毫米出血。"},
  {type:"commandExecution",id:"work",command:"echo layout",status:"completed"},
  {type:"agentMessage",phase:"commentary",id:"next",text:"正在复核第 16 页，检查图片边缘和标题的位置。"}
]}];
f.threads[3].turns=[{id:"doc",status:"completed",items:[
  {type:"userMessage",id:"task",content:[{type:"text",text:"把目录和动效的检查结果整理成一份清单。"}]},
  {type:"agentMessage",phase:"final_answer",id:"done",text:"已整理好检查清单。重点标出了目录跳转、返回位置和弱网下的图片加载。\n\n[下载阅读体验检查清单](file:///C:/workspace/阅读体验检查清单.md)"}
]}];
const ag=["Gemini 5h","Gemini 周","Claude / GPT 5h","Claude / GPT 周"].map((label,i)=>({
  label,windowKind:i%2?"weekly":"five_hour", remainingPercent:[76,46,100,80][i],
  resetsAt:now+(i%2?235000:9300)}));
quotas.push({provider:"antigravity",profileId:"antigravity",buckets:ag,primary:ag[1],statusTone:"ok"});
const ds={provider:"deepseek",profileId:"deepseek",credits:{formatted:"¥26.80",updatedAt:Date.now()-740000},
  source:"dsh-snapshot",canRefreshBalance:true,stale:true,planLabel:"按量计费",statusTone:"ok"};
quotas.push(ds);
const defaults=[
 {id:"model-a",displayName:"GPT-6.3-Astra",isDefault:true,supportedReasoningEfforts:["low","medium","high","xhigh","max","ultra","persistent"],defaultReasoningEffort:"high",
  serviceTiers:[{id:"priority",name:"Fast",description:"2x speed, increased usage"}]},
 {id:"lite",displayName:"GPT Mini",supportedReasoningEfforts:["low","medium"],defaultReasoningEffort:"medium"},
 {id:"fixed",displayName:"Studio",description:"使用内置配置"},
];
const inbox=[
  ["approval_required","选出画册封面","请确认清晨版是否可以交付。",0,80],
  ["task_completed","移动端目录与阅读动效","动效与目录都已更新。",3,900],
  ["task_completed","汇总校对清单","整理了 6 处修改建议。",4,2400]
].map(([kind,title,body,index,age],i)=>({id:"note"+i,kind,title,body,provider:f.threads[index].provider,
 threadId:f.threads[index].id,createdAtMs:(now-age)*1000}));
const fallback = window.fetch;
f.prefWrites=[];
window.fetch=async (path,opt={})=>{
  const url=new URL(path,location.href);
  if (url.origin!==location.origin || !url.pathname.startsWith(base+"/")) return fallback(path,opt);
  const api=url.pathname.slice(base.length);
  const body=opt.body?JSON.parse(opt.body):{};
  if(api==="/api/models") {
    if(url.searchParams.get("provider")==="antigravity")return ok({data:[{
      id:"gemini", displayName:"Gemini Pro", supportedReasoningEfforts:["low","high"], defaultReasoningEffort:"high"
    }]});
    if(url.searchParams.get("provider")==="deepseek")return ok({data:[{
      id:"deepseek", displayName:"DeepSeek V4", supportedReasoningEfforts:["off","low","high","max"], defaultReasoningEffort:"high"
    }]});
    return ok({data:defaults});
  }
  if(api==="/api/thread/file" && opt.method==="HEAD")
    return new Response(null,{headers:{"content-length":"5260"}});
  if(api==="/api/thread/activity" && url.searchParams.get("id")===second.id)
    return ok({live:true,changed:false,queuedTurns:[]});
  if(api==="/api/threads" && url.searchParams.get("archived")==="all")return ok({threads:[
    ...f.threads,{...arch,archived:true},{...sample("antigravity","跨工作区旧记录","资料库",302401),pinned:true},
    {...sample("deepseek","其他目录旧稿","其他目录",302402),followUp:true}
  ]});
  if(api==="/api/notifications/config")return ok({config:{enabled:true,...body},recentNotices:inbox});
  if(api==="/api/thread/prefs"){
    f.prefWrites.push(body);
    if(f.rejectPrefs)return ok({error:{message:"模拟写入失败"}},400);
    const t=f.threads.find(x=>x.id===body.threadId);
    if(!t)return ok({},404);
    if(body.permissionMode && f.pausePermission) await new Promise(done=>f.ackPermission=done);
    if(body.permissionMode)t.permissionMode=body.permissionMode;
    if(body.model && body.model!==t.model) delete t.serviceTier;
    if(body.model)t.model=body.model;
    if(body.serviceTier)t.serviceTier=body.serviceTier;
    if("effort" in body)t.reasoningEffort=body.effort;
    return ok({ok:true,prefs:{model:t.model,serviceTier:t.serviceTier,permissionMode:t.permissionMode,reasoningEffort:t.reasoningEffort}});
  }
  return fallback(path,opt);
};
"""


def check_dusk(page, width, dark, prefix, errors, screens):
    ev = page.evaluate
    wait = page.wait_for_function
    loc = page.locator
    theme = "深色" if dark else "浅色"
    views = []

    def click(selector):
        loc(selector).first.click()

    def escape():
        page.keyboard.press("Escape")

    def snap(name):
        views.append(name)
        assert ev("document.body.scrollWidth<=innerWidth+1"), name
        overflow = ev("""() => Array.from(document.querySelectorAll(
            '.sheet-panel, .page-body, .compose-card, .thread-dialog, .home-footer, .thread-list-root, .chat-header, .chat-stream'
        )).filter(el=>el.clientWidth && el.scrollWidth > el.clientWidth+2).map(el=>el.id||el.className)""")
        assert not overflow, (name, overflow)
        assert not errors, (name, errors[:3])
        if screens:
            page.wait_for_timeout(110)
            page.screenshot(path=str(screens / f"Cantor_简洁输入与回执_{theme}_{name}_v5.png"), animations="disabled")

    def prefs(n):
        wait(f"fixture.prefWrites.length>={n}")
        wait("!document.querySelector('#chatModelChip').disabled")
        assert ev("fixture.prefWrites.length") == n
        return ev("fixture.prefWrites.at(-1)")

    page.set_default_timeout(7000)
    def check_editor(selector, label):
        field = loc(selector)
        field.fill("一行")
        small = field.bounding_box()["height"]
        field.fill("第一行\n第二行\n第三行")
        assert field.evaluate("el=>el.clientHeight>=80 && el.scrollHeight<=el.clientHeight+1"), label
        field.fill("输入的文字应该随可用宽度自然换行，同时下方按钮始终可以点按。")
        assert field.evaluate("el=>el.clientHeight>40 && el.scrollHeight<=el.clientHeight+1")
        assert field.evaluate("""el=>el.getBoundingClientRect().bottom <=
          el.parentElement.querySelector('.composer-box').getBoundingClientRect().top""")
        if label: snap(label)
        field.fill("长段落"*100)
        assert field.evaluate("el=>el.scrollHeight>el.clientHeight && el.clientHeight<=176 && el.scrollWidth<=el.clientWidth+1")
        # Resize the visible area as the phone keyboard opens, with a long draft
        # already in the editor. The end caret must stay in view on each opening.
        original = page.viewport_size
        def layout(height=None):
            if height:
                page.set_viewport_size({"width": original["width"], "height": height})
            ev("""async () => {
              for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
            }""")
        field.evaluate("el=>el.setSelectionRange(el.value.length,el.value.length)")
        page.keyboard.insert_text("\n最后一行")
        layout()
        assert field.evaluate("el=>el.scrollHeight-el.clientHeight-el.scrollTop<=1"), label
        layout(415)
        assert field.evaluate("""el=>el.clientHeight<=104 && el.scrollHeight-el.clientHeight-el.scrollTop<=1 &&
            el.getBoundingClientRect().bottom<=el.parentElement.querySelector('.composer-box').getBoundingClientRect().top"""), label
        layout(original["height"])
        field.evaluate("el=>{el.setSelectionRange(3,3);el.scrollTop=0}")
        layout(415)
        assert field.evaluate("el=>el.selectionStart===3 && el.scrollTop<2"), label
        layout(original["height"])
        field.fill("")
        assert field.bounding_box()["height"] <= small+1
    loc(".thread-row").first.wait_for()
    assert loc(".model-speed, #chatSpeedChip, #newSpeedChip, [data-pick-mode$='-speed']").count() == 0
    assert loc("#connectBtn #connDot.is-online").count()==1
    assert not loc("#activeCount,#pendingCount,.cc-summary").count()
    assert "工作电脑" in loc("#connectBtn").get_attribute("aria-label")
    assert ev("parseFloat(getComputedStyle(document.querySelector('#conversationHeading')).fontSize)<=25")
    assert loc("#connectBtn img#ccMark").is_visible()
    assert not loc("#homeView footer,#focusNav,#homeFocus,#homeResults,#homeMore,#homeTop").count()
    assert loc("#homeBar #newTaskFab").is_visible()
    assert loc("#homeBar button").count()==3
    assert loc("#listStart").is_visible()
    # The initial view groups different agents by working directory.
    ws = loc('.workspace-group').filter(has_text="山野画册")
    assert ws.count()==1
    assert not loc('[data-open-thread="codex:259260"]').count()
    assert ws.locator('[data-open-thread="codex:a:sample"]').count()==1
    assert ws.locator('[data-open-thread="antigravity:900"]').count()==1
    assert not ws.locator('.folder-count').count()
    assert ws.locator('.folder-state.is-running .cc-spin').count()==1
    ws.locator('[data-workspace]').click()
    assert not ws.locator(".thread-row").count()
    assert ws.locator('.folder-count.running .cc-spin').is_visible()
    assert ws.locator('.folder-count.running').inner_text().strip()=="1"
    click("#searchBtn")
    page.fill("#threadQuery", "山野 晨雾")
    assert loc(".thread-row").count()==1
    click("#cancelSearch")
    assert not ws.locator(".thread-row").count()
    ws.locator('[data-workspace]').click()
    click("#homeMenuBtn")
    click('[data-group-mode="status"]')
    follow = loc('[data-thread-group="follow"]')
    # One pin glyph, no separate pin action. Removing an existing note
    # still asks for confirmation and cancel preserves the note.
    assert not loc('#toggleThreadPin, #pinLabel').count()
    assert loc("#toggleThreadFollow [data-icon=pin] svg").count() == 1
    assert loc('[data-open-thread="antigravity:900"] .thread-pin').count()==1
    click('[data-thread-menu="deepseek:2400"]')
    assert "取消待跟进" in loc("#followLabel").inner_text()
    click("#toggleThreadFollow")
    assert "跟进备注" in loc("#confirmThreadText").inner_text()
    click("#closeThreadMenu")
    loc("#threadDialog").wait_for(state="hidden")
    assert follow.locator(".thread-entry").count() == 2
    assert loc('[data-collapse="waiting"]').get_attribute("aria-label")=="待处理 1"
    assert follow.locator("[data-collapse]").get_attribute("aria-label")=="待跟进 2"
    assert follow.locator("[data-collapse]").inner_text().strip()=="2"
    assert follow.locator("[data-collapse] > svg:first-child path").count()>0
    assert "这段长消息" not in follow.inner_text()
    assert follow.locator(".thread-snippet").count() == 1
    assert follow.locator(".thread-snippet").inner_text() == "核对封面的色彩和字号"
    compact = follow.locator('[data-open-thread="antigravity:900"]')
    assert 44 <= compact.bounding_box()["height"] <= 54
    click('[data-collapse="follow"]')
    assert compact.is_hidden()
    click('[data-collapse="follow"]')
    assert compact.is_visible()
    snap("01_会话")
    click("#searchBtn")
    page.fill("#threadQuery", "山野 晨雾")
    assert loc(".thread-row").count() == 1
    click("#cancelSearch")
    click('[data-collapse="running"]')
    assert loc('[data-collapse="running"]').get_attribute("aria-expanded") == "false"
    click('[data-collapse="running"]')
    click("#homeMenuBtn")
    snap("02_菜单")
    click("#themeBtn")
    assert loc("#skinSheetBackdrop .sheet-panel").bounding_box()["height"] >= page.viewport_size["height"] - 1
    snap("03_外观")
    ev("""() => {
      fixture.palette = [];
      window.HarmonyBridge = {syncPalette:(mode,colors)=>fixture.palette.push([mode,...colors.split(",")])};
    }""")
    click("[data-skin-accent=teal]")
    current = ev("fixture.palette.at(-1)")
    assert current[0] == dark and len(current) == 7
    assert current[5] == ("#2DD4BF" if dark else "#0D9488"), current
    ev("""() => {
      const field = document.querySelector("#skinCustomAccentInput");
      field.value = "#123abc";
      field.dispatchEvent(new Event("input",{bubbles:true}));
    }""")
    assert ev("fixture.palette.at(-1)[5].toLowerCase()") == "#123abc"
    click("[data-skin-mode="+("light" if dark else "dark")+"]")
    assert ev("fixture.palette.at(-1)[0]") != dark
    click("[data-skin-mode=system]")
    assert ev("fixture.palette.at(-1)[0]") == dark
    ev("window.HarmonyBridge={syncTheme:mode=>{fixture.legacyTheme=mode}}")
    click("[data-skin-accent=terracotta]")
    assert ev("fixture.legacyTheme") == dark
    ev("delete window.HarmonyBridge")
    click("#skinBack")
    click("#connectBtn")
    loc("#connSheetBackdrop").wait_for()
    snap("04_设备连接")
    ev("fixture.source.fire('host_offline',{})")
    wait("document.getElementById('refreshAllBtn').innerText.includes('重新连接')")
    snap("28_断线重连")
    click("#refreshAllBtn")
    wait("document.getElementById('connDot').classList.contains('is-online')")
    click("#closeConnSheetBtn")
    click("#homeMenuBtn")
    click("#archiveViewBtn")
    loc("#archiveBack").wait_for()
    page.get_by_text("整理往期封面", exact=True).first.wait_for()
    assert loc('[data-open-thread="antigravity:302401"]').count()==0
    assert loc('[data-open-thread="deepseek:302402"]').count()==0
    snap("05_归档")
    idle = loc('[data-open-thread="codex:259260"]')
    idle.wait_for()
    click('[data-thread-menu="codex:259260"]')
    assert "恢复" in loc("#archiveLabel").inner_text()
    click("#toggleThreadArchive")
    idle.wait_for(state="detached")
    assert ev("!fixture.requests.some(r=>r.route==='/api/thread/unarchive')")
    click("#homeSessions")
    loc("#archiveBack").wait_for(state="hidden")
    loc("#newTaskFab").wait_for()
    idle.wait_for()
    click("#notifyBtn")
    loc(".notice-entry").first.wait_for()
    snap("06_通知中心")
    click('[data-notice-filter="unread"]')
    click('[data-notice-filter="all"]')
    click("#noticeManage")
    assert loc("#notifySoundChip").bounding_box()["width"]>=width*0.65
    snap("07_通知设置")
    click("#notifySoundChip")
    assert loc("#notifySoundChip").get_attribute("aria-pressed")=="false"
    click("#notifySoundChip")
    click("label:has(#noticeQuota) .switch-slider")
    assert not loc("#noticeQuota").is_checked()
    assert loc("#noticeConnection").is_checked() and loc("#notifyModelIssueSwitch").is_checked()
    click("label:has(#noticeQuota) .switch-slider")
    click("#openWebhook")
    snap("08_电脑端推送")
    for _ in range(3):
        click("#closeNotifySheetBtn")
    loc("#notifySheetBackdrop").wait_for(state="hidden")
    click("#homeMenuBtn")
    click("#quotaBtn")
    loc("[data-balance]").first.wait_for()
    assert "26.80" in loc("#quotaCardsRoot").inner_text()
    snap("09_额度与余额")
    click('[data-balance="detail"]')
    assert "26.80" in loc("#balanceReadout").inner_text()
    assert ev("document.querySelector('#balanceReadout').innerText.includes('上次成功同步') && !/\\d{5,}\\//.test(document.querySelector('#balanceReadout').innerText)")
    snap("10_余额详情")
    page.go_back()
    loc("#balanceBackdrop").wait_for(state="hidden")
    assert loc("#quotaSheetBackdrop").is_visible()
    click('[data-balance="qr"]')
    loc("#balanceTopUp img").wait_for()
    assert loc("#balanceTopUp img").evaluate("async el=>{await el.decode();return el.naturalWidth>16}")
    snap("11_充值入口")
    escape()
    click("#closeQuotaSheetBtn")
    click("#newTaskFab")
    snap("12_新会话")
    click("#chooseWorkspace")
    snap("13_工作区")
    click("#closeAction")
    click("#newAttachBtn")
    snap("14_附件")
    click("#closeAction")
    click("#newEffortChip")
    slider = loc(".effort-bar input")
    slider.press("End")
    wait("document.querySelector('#newEffortLabel').textContent==='持续'")
    click("#newEffortChip")
    assert slider.get_attribute("max") == "6"
    assert loc(".effort-track b svg").is_visible()
    assert loc(".effort-track").bounding_box()["height"] == 30
    click(".effort-reset")
    assert loc("#newEffortLabel").inner_text() == "高"
    click('#newProviderSeg [data-provider="deepseek"]')
    wait("document.querySelector('#newModelLabel').textContent==='DeepSeek V4'")
    click("#newEffortChip")
    assert not loc(".effort-fast").count()
    assert slider.get_attribute("max") == "3"
    slider.press("Home")
    assert loc("#newEffortLabel").inner_text() == "关闭"
    click('#newProviderSeg [data-provider="antigravity"]')
    wait("document.querySelector('#newModelLabel').textContent==='Gemini Pro'")
    click("#newEffortChip")
    assert slider.get_attribute("max") == "1"
    assert slider.get_attribute("aria-valuetext") == "高"
    click(".effort-name")
    click("[data-pick-val=gemini]")
    click('#newProviderSeg [data-provider="codex"]')
    wait("document.querySelector('#newModelLabel').textContent==='GPT-6.3 Astra'")
    assert loc("#newEffortLabel").inner_text() == "高"
    click("#newSettingsBtn")
    snap("15_会话设置")
    click("#closeAction")
    check_editor("#newPromptInput","")
    page.fill("#newPromptInput", "保留草稿")
    click("#newEffortChip")
    page.go_back()
    loc("#pickerSheetBackdrop").wait_for(state="hidden")
    assert loc("#newPromptInput").input_value()=="保留草稿"
    page.fill("#newPromptInput", "")
    page.go_back()
    loc("#newSheetBackdrop").wait_for(state="hidden")
    assert ev("!fixture.prefWrites.length")
    # The document must work without a CDN, on both direct and /i/<line>/ pages.
    assert not ev("performance.getEntriesByType('resource').some(r=>/katex|mermaid/.test(r.name))")
    ev(r"""fixture.threads[4].turns=[{id:"note",status:"completed",items:[
      {type:"userMessage",id:"upload",content:[{type:"localImage",path:"C:/example/recover-input.png"}]},
      {type:"agentMessage",id:"pictures",phase:"commentary",text:"![A](./recover-a.png) ![B](./recover-b.png)"},
      {type:"agentMessage",id:"motion",phase:"final_answer",text:
       "### 位移\n\\[\ns(t)=s_0+v_0t+\\frac{1}{2}at^2\n\\]\n\n速度 \\(v_0\\)\n\n~~~mermaid\nflowchart TD\n A[观测] --> B[预测]\n~~~"}
    ]}]""")
    click('[data-open-thread="deepseek:2400"]')
    loc("#chatStream .katex-display .mfrac").first.wait_for(timeout=15000)
    loc("#chatStream .md-math-inline .katex").first.wait_for()
    diagram = loc("#chatStream [data-mermaid-block]")
    diagram.locator("[data-mermaid-stage] svg").wait_for(timeout=15000)
    assert not diagram.locator("pre").is_visible()
    diagram.locator("[data-mermaid-toggle]").click()
    assert "flowchart TD" in diagram.locator("pre").inner_text()
    diagram.locator("[data-mermaid-toggle]").click()
    assert not diagram.locator("pre").is_visible()
    loc("#chatStream .user-media-thumb").first.scroll_into_view_if_needed()
    wait("""() => {
      const imgs = document.querySelectorAll('#chatStream .user-media-thumb, #chatStream .gallery .media-img');
      return imgs.length === 3 && [...imgs].every(i => i.naturalWidth > 0 && i.src.includes("retry=2"));
    }""", timeout=12000)
    assert not loc("#chatStream [data-image-status]").count()
    assert ev("document.body.scrollWidth<=innerWidth+1")
    click("#backBtn")
    click('[data-open-thread="antigravity:900"]')
    loc(".file-card-main").first.wait_for()
    assert loc(".file-card-main").count() == 1
    wait("document.querySelector('.file-card-meta').textContent.includes('KB')")
    snap("30_文件交付")
    click(".file-card-main")
    loc("#filePreviewModal").wait_for()
    wait("document.querySelector('#filePreviewBody').textContent.includes('mock file')")
    page.go_back()
    loc("#filePreviewModal").wait_for(state="hidden")
    ev("window.HarmonyBridge={downloadFile:(url,name)=>{fixture.saved={url,name}}}")
    click(".file-card .media-dl-btn")
    loc("#downloadNotice a").wait_for()
    assert ev("""() => {
        const {download:name,href}=document.querySelector("#downloadNotice a");
        const link=new URL(fixture.lastDownload);
        return !fixture.saved && href.startsWith("blob:") && name.endsWith(".md") && link.pathname===fixture.base+"/api/thread/file" &&
          link.searchParams.get("threadId")==="antigravity:900" && link.searchParams.get("download")==="1";
    }""")
    click("#downloadNotice [data-dismiss]")
    ev("delete window.HarmonyBridge")
    click("#backBtn")
    click('[data-open-thread="codex:b:sample"]')
    cube = loc("#liveTurnBox .agent-cube-canvas")
    cube.wait_for()
    assert cube.count()==1 and not loc(".activity-wave").count()
    # The whole chat may still be entering on the first visible frame.
    # Check the layout box first and also verify the settled rendered size.
    assert cube.evaluate("el=>el.offsetWidth===20 && el.offsetHeight===20")
    page.wait_for_function("""() => {
      const b = document.querySelector('#liveTurnBox .agent-cube-canvas')?.getBoundingClientRect();
      return b && Math.abs(b.width - 20) < 0.01 && Math.abs(b.height - 20) < 0.01;
    }""", timeout=1300)
    assert cube.evaluate("""async el => {
      const first=el.toDataURL();
      await new Promise(done=>setTimeout(done,180));
      return el.isConnected && first!==el.toDataURL() &&
        el.getContext('2d').getImageData(0,0,el.width,el.height).data.some(v=>v>0)
    }""")
    if screens:
        loc("#toast").wait_for(state="hidden")
    snap("31_运行中")
    assert cube.is_visible() and loc("#stopBtn").is_visible()
    assert loc("#sendBtn").is_hidden()
    page.fill("#promptInput","把前两段保留，标题改小一些。\n请同时确认右边按钮的位置。")
    assert loc("#stopBtn").is_visible() and loc("#sendBtn").is_visible()
    both = ev("""() => {
      const rect=id=>document.getElementById(id).getBoundingClientRect();
      return rect("promptInput").bottom <= rect("chatModelChip").top &&
        rect("chatModelChip").right <= rect("chatPermissionBtn").left + 1 &&
        rect("chatPermissionBtn").right <= rect("stopBtn").left + 1 &&
        rect("stopBtn").right <= rect("sendBtn").left && rect("sendBtn").right<=innerWidth;
    }""")
    assert both
    snap("40_运行时输入")
    page.fill("#promptInput","")
    click("#backBtn")
    click("#wechatImportBtn")
    assert not ev("document.querySelector('#wxOptions').open")
    assert not loc("#wxSubmitRow").is_visible()
    ev("""fixture.wxSampleFiles=['配图.png','教学说明.docx','课件.pptx','记录截图.png'].map((name,i)=>({
        name,path:'C:/sample/'+name,size:[1200,8000,38556058,1000][i],kind:i===3?'screenshot':'file',
        isImage:i===0||i===3,previewUrl:i===1||i===2?'/api/wechat/file?name=doc':''
    }))""")
    click("#wxCaptureTransferBtn")
    wait("document.querySelectorAll('.wx-captured-item').length===4")
    assert ev("fixture.requests.filter(x=>x.route==='/api/wechat/capture').at(-1).selection==='latest'")
    assert not ev("document.querySelector('#wxInboxSection').open")
    assert "3 个原件、1 张截屏" in loc("#wxMediaSummary").inner_text()
    assert ev("""[...document.querySelectorAll('.wx-captured-item')].every(e=>{
        const rect=e.getBoundingClientRect();
        return rect.height>0 && rect.top>=0 && rect.bottom<=innerHeight;
    })""")
    click("#wxReviewBtn")
    assert loc("#wxReviewContent .wx-review-item").count() == 4
    assert not loc("#wxReviewContent img").count()
    click("#wxReviewConfirm")
    refs = loc("#newAttachStrip [data-wx-ref]")
    assert refs.count() == 4
    refs.nth(1).click()
    assert refs.count() == 3
    draft = loc("#newPromptInput").input_value()
    assert "教学说明.docx" not in draft and "课件.pptx" in draft
    page.fill("#newPromptInput", "")
    assert not refs.count()
    click("#closeNewSheetBtn")
    ev("fixture.wxSampleFiles=null;fixture.wxItems=[]")
    # Loading a large archive from history should use a reference, without a
    # second desktop capture or a phone-side re-upload of the original.
    requests_before=ev("fixture.requests.filter(x=>x.route==='/api/wechat/capture').length")
    ev("""() => {
      fixture.wxItems.unshift({id:"large-archive",ok:true,recordTitle:"示例聊天记录",
        text:"请检查附件",imported:true,files:[{name:"U4-B Talk 讲稿.zip",kind:"file",
        isImage:false,size:114166649,path:"C:/sample/U4-B Talk 讲稿.zip"}]});
    }""")
    click("#wechatImportBtn")
    click("#wxInboxSection > summary")
    click('[data-load-wx-inbox="large-archive"]')
    assert "U4-B Talk 讲稿.zip" in loc("#wxCapturedFilesList").inner_text()
    click("#wxReviewBtn")
    assert loc("#wxReviewContent .wx-review-item").count()==1
    click("#wxReviewConfirm")
    assert loc("#newAttachStrip [data-wx-ref]").count()==1
    assert "U4-B Talk 讲稿.zip" in loc("#newPromptInput").input_value()
    assert requests_before==ev("fixture.requests.filter(x=>x.route==='/api/wechat/capture').length")
    page.fill("#newPromptInput","")
    click("#closeNewSheetBtn")
    ev("fixture.wxItems.shift()")
    click("#wechatImportBtn")
    click("#wxOptions summary")
    click('[data-wx-selection="record"]')
    snap("16_微信导入")
    page.fill("#wxRawTextInput", "小林：\n画册选清晨那版。\n小禾：\n标题往左挪一点，保留湖面的倒影。\n小林：\n最后加一页制作说明。")
    click("#wxReviewBtn")
    assert loc("#wxReviewContent article").count() == 3
    snap("17_合并记录")
    page.go_back()
    loc("#wxReview").wait_for(state="hidden")
    assert loc("#wechatImportBackdrop").is_visible()
    assert "倒影" in loc("#wxRawTextInput").input_value()
    page.fill("#wxRawTextInput", "小林：\n<仅供审阅> & 校对\n小禾：\n先做封面。")
    click("#wxReviewBtn")
    assert "<仅供审阅> & 校对" in loc("#wxReviewContent").inner_text()
    click("#wxReviewConfirm")
    assert "先做封面" in loc("#newPromptInput").input_value()
    click("#closeNewSheetBtn")
    click('[data-open-thread="codex:a:sample"]')
    loc("#chatStream .gallery img").first.wait_for()
    wait("document.querySelector('#chatStream .gallery img').naturalWidth>0")
    wait("document.querySelector('#chatEffortLabel').textContent==='高'")
    assert loc("[data-copy-message=user]").count() == 1
    assert loc("[data-copy-message]:not([data-copy-message=user])").count() == 1
    if screens:
        loc("#toast").wait_for(state="hidden")
    snap("18_会话正文")
    check_editor("#promptInput","39_多行输入")
    assert not loc("[data-gallery-compare],.gallery-review,[data-album=compare],#albumCommit").count()
    assert not loc("#chatStream .gallery-tools").count()
    page.fill("#promptInput","保留这段草稿")
    click("#chatStream .gallery .media-card:nth-child(2) .media-img-btn")
    loc("#lightboxImg").wait_for()
    assert loc("#lightboxCounter").inner_text()=="2 / 2"
    click("#albumZoom")
    assert loc("#lightboxStage.is-zoomed").count()
    snap("19_放大查看")
    click('[data-album="all"]')
    assert loc("#lightboxGrid .album-entry").count()==2
    snap("20_全部图片")
    click('[data-album="single"]')
    assert loc("#lightboxCounter").inner_text()=="2 / 2"
    click('[data-album="all"]')
    click('[data-view-index="0"]')
    assert loc("#lightboxCounter").inner_text()=="1 / 2"
    assert loc("#lightboxDownloadBtn").is_enabled()
    click("#lightboxCloseBtn")
    assert loc("#promptInput").input_value()=="保留这段草稿"
    page.fill("#promptInput","保留草稿第一行\n第二行\n第三行")
    click("#backBtn")
    loc('[data-open-thread="codex:a:sample"]').first.wait_for()
    assert not loc("#threadListRoot .home-preview, #threadListRoot .with-preview, #threadListRoot img[data-thumb]").count()
    assert loc('[data-open-thread="codex:a:sample"]').first.bounding_box()["height"] < 86
    snap("27_紧凑会话")
    click('[data-open-thread="codex:a:sample"]')
    loc("#promptInput").wait_for()
    assert loc("#promptInput").input_value()=="保留草稿第一行\n第二行\n第三行"
    assert loc("#promptInput").evaluate("el=>el.clientHeight>=80 && el.scrollHeight<=el.clientHeight+1")
    page.fill("#promptInput","")
    wait("document.querySelector('#chatEffortLabel').textContent==='高'")
    # A notice for another chat goes to the system and inbox exactly once.
    assert ev("""() => {
      const sent = [];
      window.HarmonyBridge = {showNotification: raw => sent.push(JSON.parse(raw)), getNotificationPermission: () => "granted"};
      const notice = {id:"chat-alert", kind:"task_completed", dedupeKey:"completed:chat-alert",
        title:"校对完成", body:"请查看校对清单。", threadId:fixture.threads[1].id};
      fixture.source.fire("mobile_notice", {notice});
      fixture.source.fire("mobile_notice", {notice});
      delete window.HarmonyBridge;
      return sent.length === 1 && sent[0].threadId === notice.threadId && sent[0].body === notice.body;
    }""")
    assert loc("#noticeBanner, .notice-banner").count() == 0
    assert loc("#chatNotifyBadgeDot").is_visible()
    click("#chatMore")
    snap("21_会话操作")
    click('[data-thread-action="notifications"]')
    assert "静音" in loc('[data-thread-action="notifications"]').inner_text()
    click('[data-thread-action="notifications"]')
    assert "跟随" in loc('[data-thread-action="notifications"]').inner_text()
    click('[data-thread-action="notices"]')
    loc("#notifySheetBackdrop").wait_for()
    assert loc('[data-notice-key="completed:chat-alert"] [aria-label="未读"]').count() == 1
    click("#closeNotifySheetBtn")
    assert not loc(".perm-chip, .picker-links, #pickerLinks").count()
    assert loc("#chatControlsRow button").count() == 1
    click("#chatModelChip")
    click(".effort-name")
    loc('[data-pick-val="model-a"]').wait_for()
    snap("22_模型")
    click("#closePickerSheetBtn")
    click("#chatAttachBtn")
    assert not loc('#attachmentActions [data-pick-mode$="-perm"],#choosePermission').count()
    click("#closeAction")
    click("#chatPermissionBtn")
    assert loc("#chatPermissionBtn").get_attribute("aria-expanded") == "true"
    loc('[data-pick-val="turbo"]').wait_for()
    snap("23_权限")
    click('[data-pick-val="turbo"]')
    loc("[data-confirm-permission]").wait_for()
    snap("24_授权确认")
    click(".permission-warning [data-pick-mode]")
    assert not ev("fixture.prefWrites.length")
    click("#closePickerSheetBtn")
    click("#chatEffortChip")
    slider.wait_for()
    assert slider.get_attribute("aria-valuetext") == "高"
    snap("25_方案B")
    page.go_back()
    loc("#pickerSheetBackdrop").wait_for(state="hidden")
    assert loc("#chatView").is_visible() and "thread=" in page.url
    click("#chatEffortChip")
    slider.wait_for()
    wait("document.querySelector('#pickerSheetBackdrop .sheet-panel').getAnimations().length===0")
    box = slider.bounding_box()
    y = box["y"] + box["height"]/2
    x = box["x"] + box["width"] - 3
    # An OS gesture can take ownership mid-slide. A cancelled preview must
    # neither submit a preference nor affect the next drag.
    cdp = page.context.new_cdp_session(page)
    def touch(phase, pos=None):
        points = [] if pos is None else [{"x":pos, "y":y}]
        cdp.send("Input.dispatchTouchEvent", {"type":phase, "touchPoints":points})
    touch("touchStart", box["x"]+6)
    touch("touchMove", x)
    touch("touchCancel")
    wait("document.querySelector('#chatEffortLabel').textContent==='高'")
    assert not ev("fixture.prefWrites.length")
    page.mouse.move(box["x"]+4,y)
    page.mouse.down()
    page.mouse.move(x,y,steps=9)
    assert not ev("fixture.prefWrites.length")
    assert slider.get_attribute("aria-valuetext") == "持续"
    page.mouse.up()
    assert prefs(1)["effort"] == "persistent"
    cdp.detach()
    ev("""() => {
      const t=fixture.threads[0];
      t.pendingCount=0;
      fixture.source.fire("server_request_resolved",{threadId:t.id,requestId:"old"});
      fixture.source.fire("provider_event",{type:"codex_notification",threadId:t.id,provider:"codex",
        method:"thread/tokenUsage/updated",params:{tokenUsage:{last:{totalTokens:16000},modelContextWindow:100000}}});
    }""")
    assert loc("#chatContextRing").is_visible()
    page.fill("#promptInput","把清晨的薄雾再调淡一些。")
    assert loc("#sendBtn").is_enabled()
    snap("38_输入框")
    click("#chatEffortChip")
    assert loc(".effort-name em").inner_text() == "GPT-6.3 Astra"
    assert loc(".effort-name strong").inner_text() == "持续"
    assert loc(".effort-track b svg").is_visible()
    assert slider.get_attribute("max") == "6"
    wait("document.querySelector('#pickerSheetBackdrop .sheet-panel').getAnimations().length===0")
    panel = loc("#pickerSheetBackdrop .sheet-panel").bounding_box()
    assert panel["height"] == 122 and panel["width"] == min(width-20,320), panel
    thumb = loc(".effort-track b").bounding_box()
    assert abs(thumb["x"] + 17.5 - panel["x"] - panel["width"] + 34) < 1
    assert abs(thumb["y"] + 17.5 - panel["y"] - 91) < 1
    assert loc(".effort-fill canvas").evaluate("""async el => {
      const old = el.toDataURL();
      await new Promise(done=>setTimeout(done,180));
      return el.toDataURL()!==old;
    }""")
    bolt, reset = loc(".effort-fast"), loc(".effort-reset")
    for btn, side in [(bolt,"left"),(reset,"right")]:
        r = btn.bounding_box()
        gap = r["x"]-panel["x"] if side=="left" else panel["x"]+panel["width"]-r["x"]-r["width"]
        assert 0<=gap<=6 and 0<=r["y"]-panel["y"]<=6
    assert bolt.get_attribute("aria-pressed")=="false"
    snap("32_持续")
    click(".effort-fast")
    fast = prefs(2)
    assert fast["serviceTier"]=="priority" and "effort" not in fast and "permissionMode" not in fast
    assert loc("#chatEffortLabel").inner_text()=="持续"
    if screens:
        loc("#toast").wait_for(state="hidden")
    click("#chatEffortChip")
    assert bolt.get_attribute("aria-pressed")=="true"
    assert "2×" in bolt.get_attribute("aria-label")
    snap("33_闪电加速")
    click(".effort-fast")
    assert prefs(3)["serviceTier"]=="default"
    page.fill("#promptInput","")
    click("#chatEffortChip")
    assert bolt.get_attribute("aria-pressed")=="false"
    assert loc(".effort-name strong").inner_text()=="持续"
    escape()
    # Simulate a pre-upgrade desktop and then a host restart. An unsupported
    # host must not be sent a preference or re-open a dead-end speed screen.
    ev("""() => {
      const f=fixture, baseFetch=window.fetch;
      f.tiers=undefined;
      f.reloads=0;
      window.fetch=async(path,opt={})=>{
        if(path.startsWith(f.base+"/api/models?")){
          f.reloads++;
          const body=await (await baseFetch(path,opt)).json();
          for(const entry of body.data)entry.serviceTiers=f.tiers;
          return Response.json(body);
        }
        return baseFetch(path,opt);
      };
      f.source.fire("ready",{bootId:"legacy",pendingRequests:[]});
    }""")
    wait("fixture.reloads>0")
    click("#chatModelChip")
    click(".effort-fast")
    wait("document.querySelector('#toast').textContent.includes('空闲')")
    assert not loc("[data-reload-speeds], #pickerLinks").count()
    assert loc(".effort-bar").is_visible() and ev("fixture.prefWrites.length===3")
    escape()
    ev("""() => {
       fixture.tiers=[{id:"priority",description:"2x speed"},{id:"ultrafast",description:"3x speed"}];
       fixture.source.fire("ready",{bootId:"replacement",pendingRequests:[]});
    }""")
    wait("fixture.reloads>=3 && !document.querySelector('#chatEffortChip').hidden")
    click("#chatModelChip")
    click(".effort-fast")
    loc('[data-pick-val="ultrafast"]').wait_for()
    assert loc("#pickerOptionsList .picker-opt").count()==3
    if screens:
        loc("#toast").wait_for(state="hidden")
    snap("37_多档速度")
    escape()
    click("#chatMore")
    click('[data-thread-action="settings"]')
    permission = loc('#sessionActions [data-pick-mode="chat-perm"]')
    ev("fixture.pausePermission=true")
    permission.tap()
    click('[data-pick-val="safe"]')
    wait("!!fixture.ackPermission")
    click("#chatAttachBtn")
    assert loc("#chatPermissionBtn").is_disabled()
    ev("fixture.pausePermission=false;fixture.ackPermission()")
    saved_perm = prefs(4)
    assert saved_perm["effort"] == "persistent" and saved_perm["permissionMode"] == "safe"
    assert loc("#chatPermissionBtn").is_enabled()
    assert "只读安全" in loc("#chatPermissionBtn").get_attribute("aria-label")
    click("#closeAction")
    click("#chatEffortChip")
    click(".effort-name")
    click('[data-pick-val="lite"]')
    assert prefs(5)["effort"] == "medium"
    click("#chatEffortChip")
    assert slider.get_attribute("max") == "1"
    ev("fixture.rejectPrefs=true")
    slider.tap(position={"x": 3, "y": 18})
    assert prefs(6)["effort"] == "low"
    assert loc("#chatEffortLabel").inner_text() == "中"
    ev("fixture.rejectPrefs=false")
    click("#chatModelChip")
    click(".effort-name")
    click('[data-pick-val="fixed"]')
    assert prefs(7)["effort"] == ""
    assert loc("#chatEffortChip").is_hidden()
    click("#chatMore")
    click("#renameThread")
    snap("29_会话改名")
    click("#closeThreadMenu")
    loc("#threadDialog").wait_for(state="hidden")
    ev("""() => {
       fixture.pending=[{id:"one",requestVersion:"v1",kind:"command",threadId:fixture.threads[0].id,
       title:"导出印刷样张",command:"export-preview --format pdf", reason:"生成一份供你检查的印刷样张。"}];
       fixture.source.fire("server_request",{request:fixture.pending[0]});
    }""")
    loc("#approvalSheet").wait_for()
    if screens:
        loc("#toast").wait_for(state="hidden")
    snap("26_审批")
    page.go_back()
    loc("#approvalReopen").wait_for()
    assert loc("#chatView").is_visible()
    click("#approvalReopen")
    click("#approvalNote")
    assert ev("document.activeElement.id==='promptInput'")
    assert not ev("fixture.requests.some(r=>['/api/approval','/api/turn','/api/notifications/test','/api/server-request'].includes(r.route))")
    # Exercise the real form while a simulated legacy or new host withholds,
    # drops or rejects the acknowledgement. No engine, microphone or network.
    ev("""() => {
      const f=fixture, threadId=f.threads[0].id;
      document.activeElement?.blur();
      f.pending=[];
      f.source.fire("server_request_resolved",{threadId,requestId:"one",requestVersion:"v1"});
      f.ask=(version,id="question")=>{
        const req={id,requestVersion:version,threadId,kind:"userInput",title:"确认选图",
          questions:[{id:"cover",question:"这次印刷用哪一版封面？",options:["清晨版","黄昏版"]}]};
        f.pending=f.pending.filter(x=>x.id!==id).concat(req);
        f.source.fire("server_request",{request:req});
      };
      f.answers=[]; f.receiptCount=0;
      const original=window.fetch;
      window.fetch=async(path,opt={})=>{
        if (path===f.base+"/api/server-request") {
          const body=JSON.parse(opt.body);
          f.answers.push({...body,priority:opt.priority});
          if(f.answerMode==="hold")await new Promise(done=>f.release=done);
          if(f.answerMode==="reject")return Response.json({error:{message:"请重新核对"}},{status:400});
          if(f.answerMode==="missing")return new Response("",{status:502});
          f.pending=f.pending.filter(x=>x.requestVersion!==body.requestVersion);
          if(f.answerMode==="drop")return new Response("",{status:502});
          return Response.json({ok:true,queued:f.answerMode==="queued",steered:f.answerMode==="steer"});
        }
        if (path===f.base+"/api/delivery/status") {
          f.receiptCount++;
          return Response.json({state:f.answerMode==="missing"?"missing":"accepted",result:{threadId,steered:true}});
        }
        return original(path,opt);
      };
      f.answerMode="hold";
      f.ask("first");
    }""")
    submit = '#approvalDock [type="submit"]'
    loc(submit).wait_for()
    click(".q-opt")
    page.fill(".q-free-input","请保留原图")
    snap("34_提问")
    # Measure on the page clock, not from the Python driver. The update
    # must be visible in the task of the click, before the server unblocks.
    first_feedback = ev("""async () => {
      const form=document.querySelector("#approvalDock form");
      const start=performance.now();
      form.requestSubmit();
      form.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));
      const bar=document.querySelector("#approvalReopen");
      const sync=document.querySelector("#approvalSheet").hidden && !bar.hidden && bar.disabled &&
        bar.textContent.includes("正在发送") && [...form.elements].every(el=>el.disabled);
      await new Promise(requestAnimationFrame);
      return {sync, frameMs:Math.round(performance.now()-start)};
    }""")
    assert first_feedback["sync"], first_feedback
    assert ev("fixture.answers.length===1 && fixture.answers[0].priority==='high'")
    assert ev("fixture.answers[0].answers.cover.answers")==["清晨版","请保留原图"]
    assert loc("#approvalReopen").is_visible()
    snap("35_发送中")
    if width==390:
        wait("document.querySelector('#approvalReopen').innerText.includes('等待电脑确认')")
    ev("fixture.answerMode='reject';fixture.release()")
    loc(".reply-error").wait_for()
    assert loc(".q-free-input").input_value()=="请保留原图" and loc(".q-opt input").first.is_checked()
    assert loc(submit).is_enabled()
    snap("36_保留回答")
    ev("fixture.ask('other','second')")
    assert loc(".q-free-input").first.input_value()=="请保留原图"
    assert loc(".q-free-input").last.input_value()==""
    ev("fixture.answerMode='queued'")
    click(submit)
    wait("document.querySelector('#toast').textContent.includes('已排队')")
    assert loc('#approvalDock form').count()==1
    ev("fixture.answerMode='drop'")
    click(".q-opt")
    click(submit)
    wait("document.querySelector('#toast').textContent.includes('已追加')")
    assert ev("fixture.answers.length===3 && fixture.receiptCount===1")
    assert loc("#approvalSheet").is_hidden()
    ev("fixture.answerMode='hold';fixture.ask('old')")
    page.fill(".q-free-input","旧选项")
    click(submit)
    ev("fixture.ask('latest')")
    assert loc(".q-free-input").input_value()==""
    page.fill(".q-free-input","新选项")
    ev("fixture.answerMode='steer';fixture.release()")
    page.wait_for_timeout(90)
    assert loc(".q-free-input").input_value()=="新选项" and loc(submit).is_enabled()
    ev("fixture.answerMode='missing'")
    click(submit)
    loc(".reply-error").wait_for()
    assert "未确认" in loc(".reply-error").inner_text()
    assert ev("fixture.answers.length===5 && fixture.receiptCount===2")
    ev("fixture.answerMode='steer'")
    loc(submit).tap()
    loc("#approvalSheet").wait_for(state="hidden")
    assert ev("fixture.answers.length===6")
    assert not loc("#chatMicBtn, #newMicBtn, .fd-mic, button[aria-label='语音输入']").count()
    assert loc("#chatPermissionBtn svg").count()==1 and loc("#newPermissionBtn svg").count()==1
    assert ev("!fixture.requests.some(r=>r.route==='/api/voice/transcribe')")
    print(json.dumps({"width": width, "answerFeedback": first_feedback,"answers":6,"receiptReads":2}),flush=True)
    assert ev("!fixture.errors.length")
    assert not errors, errors
    print(json.dumps({"dusk":True, "width":width, "relay":bool(prefix), "views":len(views),
                      "prefWrites":len(ev("fixture.prefWrites")), "errors":errors, "ok":True}), flush=True)
