"""Optional deterministic Playwright mobile checks, no real provider or network.
Run with Python 3 and Playwright using an installed Chrome or Chromium browser.
"""
from pathlib import Path
from urllib.parse import urlsplit, unquote
import argparse
import json
import mimetypes
import time
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / "public"
parser = argparse.ArgumentParser()
parser.add_argument("--screens", type=Path)
args = parser.parse_args()
if args.screens:
    args.screens.mkdir(parents=True, exist_ok=True)

bootstrap = r"""
const base = location.pathname.match(/^\/i\/[^/]+/)?.[0] || "";
const fixture = window.fixture = {
  base, requests: [], errors: [], emitted: [], delay: {}, running: false,
  threads: ["a","b"].map((p, n) => ({
    id: "codex:" + p + ":sample", profileId:p, name: n ? "第二个工作空间" : "Cantor 额度与会话切换验证",
    provider:"codex", model:"model-"+p, cwd:"C:/workspace", live:false, turns:[],
    updatedAt: Math.round(Date.now()/1000)-n
  })),
};
const pause = ms => new Promise(done => setTimeout(done,ms));
const ok = (x,status=200)=>Response.json(x,{status});
const f=fixture;
const quotas = ["b", "a"].map(p=>{
  const buckets = [
    {windowKind:"five_hour", label:"5h 限额",remainingPercent: p==="a"?98:13,resetsAt:Math.floor(Date.now()/1000)+17880},
    {windowKind:"weekly", label:"周限额",remainingPercent:p==="a"?84:9,resetsAt:Math.floor(Date.now()/1000)+590400},
  ];
  return { provider:"codex",profileId:p,planLabel:"Team",workspaceId:"test-"+p,buckets,
    primary:buckets[1],statusTone:p==="a"?"ok":"warn" };
});
class FakeSource extends EventTarget {
  constructor(url) {
    super(); f.source=this;
    if(url!==base+"/api/events") f.errors.push("SSE prefix");
    setTimeout(()=>this.fire("ready",{bootId:"fake",pendingRequests:[]}),20);
  }
  fire(name, payload) {
    this.dispatchEvent(new MessageEvent(name,{data:JSON.stringify(payload)}));
  }
  close() {}
}
window.EventSource=FakeSource;
window.fetch=async (path, opt={})=>{
  const url = new URL(path,location.href);
  if (!url.pathname.startsWith(base+"/")) {f.errors.push("wrong request prefix");throw Error("wrong route");}
  const route=url.pathname.slice(base.length);
  const b=opt.body?JSON.parse(opt.body):{};
  const req={route,modelProfile:url.searchParams.get("profileId"),...b};
  f.requests.push(req);
  if(f.delay[route]) await pause(f.delay[route]);
  if(route==="/health") return ok({ok:true, service:"agent-control",bootId:"fake"});
  if(route==="/api/providers") return ok({profiles:f.threads.map(t=>({id:t.profileId,provider:t.provider,installed:true}))});
  if(route.startsWith("/api/quotas"))return ok({quotas});
  if(route==="/api/threads") return ok({threads:f.threads});
  if(route==="/api/thread") {
    const t=f.threads.find(t=>t.id===url.searchParams.get("id"));
    if (f.history && t.profileId === "b") {
      if (url.searchParams.has("cursor")) {
        f.historyRequests = (f.historyRequests || 0) + 1;
        const n = f.historyRequests;
        await pause(n === 1 ? 950 : 50);
        const items=Array.from({length:18},(_,i)=>({id:"early-"+i,status:"completed",items:[
          {type:"agentMessage",phase:"final_answer",id:"answer-"+i,text:"较早消息 "+n+"-"+i+" 内容示例。"}]}));
        return ok({thread:{...t,turns:[...items,t.turns[0]]},nextCursor:null});
      }
      return ok({thread:t,nextCursor:"older",pendingRequests:[],queuedTurns:[]});
    }
    return ok({thread:t,queuedTurns:f.queue||[],pendingRequests:f.pending||[]});
  }
  if(route==="/api/thread/turn"){
    const q=url.searchParams, offset=Number(q.get("offset")), count=Number(q.get("count"));
    const key=q.get("traceKey");
    return ok({threadId:q.get("id"),turnId:q.get("turnId"),key,offset,count,
      items:Array.from({length:Math.min(32,count-offset)},(_,i)=>({id:"job-"+(offset+i),type:"commandExecution",status:"completed",
          command:"echo check-"+(offset+i),aggregatedOutput:"sample-"+(offset+i)}))});
  }
  if(route==="/api/thread/activity") return ok({live:f.running,changed:false,queuedTurns:[]});
  if(route==="/api/models") return ok({data:[{id:"model-"+req.modelProfile,displayName:"GPT 模拟 "+req.modelProfile}]});
  if(route==="/api/thread/upload") {
    if (!b.operation) return ok({ok:true,files:b.files.map(x=>({name:x.name,path:"C:/workspace/"+x.name,size:atob(x.dataBase64).length}))});
    if (b.operation==="begin") {
      f.upload={files:b.files,parts:{},id:"fixture-batch",retries:0};
      return ok({ok:true,uploadId:f.upload.id,chunkSize:2*1024*1024});
    }
    if (b.uploadId!==f.upload.id) return ok({error:{message:"wrong upload"}},409);
    if (b.operation==="part") {
      const prev=f.upload.parts[b.offset];
      if (prev && prev!==b.dataBase64) return ok({error:{message:"conflict"}},409);
      f.upload.parts[b.offset]=b.dataBase64;
      if (!b.offset && !prev) throw new TypeError("network lost after part");
      if (prev) f.upload.retries++;
      return ok({ok:true,index:b.index,offset:b.offset});
    }
    if (b.operation==="commit") {
      const data=Object.keys(f.upload.parts).sort((a,b)=>a-b).map(k=>atob(f.upload.parts[k])).join("");
      f.upload.complete=data.length===f.upload.files[0].size && /^[x]+DONE$/.test(data);
      return ok({ok:true,files:f.upload.files.map(x=>({...x,path:"C:/workspace/"+x.name}))});
    }
    return ok({ok:true});
  }
  if(route==="/api/turn"||route==="/api/thread/new"){
    f.last=b;
    if(f.fail) return ok({error:{message:"fixture rejection",code:f.fail.code}},f.fail.status);
    const t=f.threads.find(t=>t.id===b.threadId)||f.threads[0];
    let id="turn-"+(t.turns.length+1);
    const event=(method,turn)=>f.source.fire("provider_event",{type:"codex_notification",provider:"codex",threadId:t.id,method,params:{turn}});
    event("turn/started",{id});
    if(f.replyDelay) await pause(f.replyDelay);
    const turn={id,status:"completed",items:[
      {id:"u"+id,type:"userMessage",content:[{type:"text",text:b.text}]},
      {id:"a"+id,type:"agentMessage",text:"回执 "+id,phase:"final_answer"}
    ]};
    t.turns.push(turn);
    event("turn/completed",turn);
    if(f.ackDelay)await pause(f.ackDelay);
    if(f.drop) { f.known={state:"accepted",result:{threadId:t.id,turn:{id}}}; throw new TypeError("offline"); }
    return ok({ok:true,threadId:t.id,turn:{id}});
  }
  if(route==="/api/delivery/status")return ok(f.known || {state:"uncertain"});
  if(route==="/api/thread/queue/update") {
    if (b.reviewId!==f.queue[0]?.reviewId || b.id!==f.queue[0].id) return ok({},409);
    f.queue=[];
    return ok({ok:true,items:[]});
  }
  if(route==="/api/thread/queue")return ok({ok:true,items:[{id:"queued",text:b.text}]});
  if(route==="/api/wechat/inbox")return ok({items:f.wxItems || [{id:"old",text:"旧记录"}],config:{}});
  if(route==="/api/wechat/capture"){
    const item={id:"wx-"+f.requests.length, text:"合成记录", captureRequestId:b.captureRequestId};
    f.wxItems=[{id:"unrelated",text:"另一台设备"},item];
    throw new TypeError("Failed to fetch");
  }
  if(route==="/api/approval"||route==="/api/server-request") { f.pending=[];return ok({ok:true}); }
  return ok({});
};
"""

def check(browser, prefix, width, dark):
    ctx = browser.new_context(viewport={"width":width,"height":855}, is_mobile=True, has_touch=True,
                              color_scheme="dark" if dark else "light", service_workers="block")
    page = ctx.new_page()
    page.set_default_timeout(5500)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)[:180]))
    def respond(route):
        url = urlsplit(route.request.url)
        if url.hostname != "cantor.invalid" or not url.path.startswith(prefix + "/"):
            errors.append("unexpected asset outside chosen instance: " + url.path[:80])
            return route.abort()
        name = unquote(url.path[len(prefix)+1:])
        if name == "m":
            name = "mobile.html"
        path = (assets/name).resolve()
        if not path.is_relative_to(assets) or not path.is_file():
            errors.append("missing " + name[:80])
            return route.fulfill(status=404)
        typ = {".js":"text/javascript", ".webmanifest":"application/manifest+json", ".css":"text/css"}.get(
            path.suffix, mimetypes.guess_type(name)[0] or "application/octet-stream")
        route.fulfill(status=200,body=path.read_bytes(), content_type=typ)
    page.route("**/*", respond)
    page.add_init_script(bootstrap)
    ev = page.evaluate
    wait = page.wait_for_function
    def click(s):
        page.locator(s).first.click()
    def open_chat(p="a"):
        click('[data-open-thread="codex:'+p+':sample"]')
        wait('document.querySelector("#chatQuotaLabel").textContent === "'+("84%" if p=="a" else "9%")+'"')
        wait('document.querySelector("#chatModelLabel").textContent === "GPT 模拟 '+p+'"')
        assert urlsplit(page.url).path == prefix + "/m"
    def back():
        click("#backBtn")
        page.locator("#homeView").wait_for(state="visible")
    def send(text):
        page.fill("#promptInput",text)
        click("#sendBtn")
    def has_text(n=1):
        wait('document.querySelectorAll("#chatStream .msg-user").length === '+str(n))
    def count(path):
        return ev('p => fixture.requests.filter(x=>x.route===p).length',path)
    try:
        page.goto("https://cantor.invalid"+prefix+"/m")
        open_chat()
        click("#chatQuotaBtn")
        page.wait_for_selector("#quotaCardsRoot .quota-card")
        card=page.locator("#quotaCardsRoot .quota-card").first.inner_text()
        assert "98%" in card and "84%" in card and "耗尽" not in card, card
        if args.screens:
            page.wait_for_timeout(350)
            page.screenshot(path=str(args.screens / ("Cantor_Team额度_模拟回归_v8_"+str(width)+".png")))
        click("#closeQuotaSheetBtn")
        page.fill("#promptInput","A 留在原会话")
        page.set_input_files("#chatAttachInput",{"name":"样例.txt","mimeType":"text/plain","buffer":b"hello"})
        wait('!document.querySelector("#chatAttachStrip").hidden')
        ev('fixture.delay["/api/thread/upload"]=900')
        click("#sendBtn")
        back()
        open_chat("b")
        assert page.input_value("#promptInput") == ""
        assert page.is_hidden("#chatAttachStrip")
        page.fill("#promptInput","B")
        page.wait_for_timeout(1000)
        assert count("/api/turn")==0
        assert page.input_value("#promptInput")=="B"
        back()
        open_chat()
        assert page.input_value("#promptInput")=="A 留在原会话"
        assert page.is_visible("#chatAttachStrip")
        ev('fixture.delay={};fixture.fail={code:"invalid",status:400}')
        click("#sendBtn")
        wait('fixture.requests.some(r=>r.route==="/api/turn") && !document.querySelector("#sendBtn").disabled')
        assert page.input_value("#promptInput")=="A 留在原会话"
        assert page.is_visible("#chatAttachStrip")
        assert page.locator("#toast").evaluate("el => getComputedStyle(el).pointerEvents") == "none"
        click("[data-remove-attach]")
        ev("fixture.fail=null;fixture.drop=true;fixture.ackDelay=160")
        send("继续")
        wait("fixture.requests.some(r=>r.route==='/api/delivery/status')")
        wait('document.querySelector("#chatStream").textContent.includes("回执 turn-1")')
        has_text(1)
        assert count("/api/turn")==2
        ev("fixture.drop=false")
        send("继续")
        wait('document.querySelector("#chatStream").textContent.includes("回执 turn-2")')
        has_text(2)
        text = page.inner_text("#chatStream")
        assert text.index("继续")<text.index("回执 turn-1")<text.rindex("继续")<text.index("回执 turn-2")
        wait('document.querySelector("#chatStateBadge").hidden')
        ev("""fixture.pending=[{id:"request-7",requestVersion:"v2",kind:"command",threadId:fixture.threads[0].id,title:"模拟审批"}];
        fixture.source.fire("server_request",{request:fixture.pending[0]})""")
        click('[data-decision="decline"]')
        wait("fixture.requests.some(r=>r.route==='/api/approval')")
        assert ev("fixture.requests.find(r=>r.route==='/api/approval').requestVersion")== "v2"
        ev("""fixture.running=true; fixture.fail={code:"thread_busy",status:409};
          fixture.source.fire("provider_event",{type:"codex_notification",provider:"codex",threadId:fixture.threads[0].id,method:"turn/started",params:{turn:{id:"next"}}})""")
        send("忙时追加")
        wait("fixture.requests.some(r=>r.route==='/api/thread/queue')")
        assert ev("fixture.last.allowInterruptOnSteerFallback===false && fixture.last.expectedTurnId==='next'")
        assert count("/api/thread/queue")==1
        ev("""const source=fixture.source, thread=fixture.threads[0];
          fixture.fail=null;
          const add=(type,x)=>source.fire("provider_event",{threadId:thread.id,provider:"codex",
            type:"codex_notification",method:type,params:{threadId:thread.id,turnId:"next",...x}});
          const history={id:"next",status:"inProgress",items:[{type:"userMessage",id:"ask",content:[{type:"text",text:"检查远程连接与额度显示"}]}]};
          thread.turns=[{id:"intro",status:"completed",items:[
            {type:"userMessage",id:"i1",content:[{type:"text",text:"手机上能看到实时进展吗？"}]},
            {type:"agentMessage",phase:"final_answer",id:"i2",text:"可以。点开「此前进度」就能查看每一步的记录。"}
          ]},history]; thread.live=true;
          for (const [i,text] of ["正在核对所选工作空间。","会话列表已载入。","已核实 5 小时和周额度。","正在验证弱网重连。","已完成 20 轮断线恢复验证。"].entries()){
            const id="step-"+i;
            const item={type:"agentMessage",id,text,phase:"commentary"};
            add("item/started",{item:{...item,text:""}});
            add("item/agentMessage/delta",{itemId:id,delta:text});
            history.items.push(item);add("item/completed",{item});
            if (i===1) history.items.push({type:"mobileTrace",key:"mock-steps",count:35,start:3});
          }
          fixture.add=add""")
        wait('document.querySelector("#chatStream .progress-log")')
        wait('document.querySelector("#chatStream").innerText.includes("已完成 20 轮")')
        assert "正在核对所选" not in page.inner_text("#chatStream")
        assert "正在核对所选" not in page.inner_text("#liveTurnBox")
        assert page.locator(".progress-log:visible").count()==1
        page.locator("#toast").wait_for(state="hidden")
        if args.screens:
            page.screenshot(path=str(args.screens / ("Cantor_运行进度_模拟回归_v8_"+str(width)+".png")))
        click(".progress-log summary")
        assert "正在核对所选" in page.inner_text("#chatStream")
        if args.screens:
            page.screenshot(path=str(args.screens / ("Cantor_展开进度_模拟回归_v8_"+str(width)+".png")))
        assert count("/api/thread/turn")==0
        click("[data-trace-key] summary")
        wait('document.querySelector("[data-trace-key]").textContent.includes("sample-31")')
        assert count("/api/thread/turn")==1
        click("[data-load-steps]")
        wait('document.querySelector("[data-trace-key]").textContent.includes("sample-34")')
        assert count("/api/thread/turn")==2
        click("[data-trace-key] summary")
        click("[data-trace-key] summary")
        wait('document.querySelector("[data-trace-key]").textContent.includes("sample-34")')
        assert count("/api/thread/turn")==2
        click("[data-trace-key] summary")
        ev("""const item={type:"agentMessage",phase:"commentary",id:"sixth",text:"最后核验附件。"};
          fixture.threads[0].turns.at(-1).items.push(item);fixture.add("item/completed",{item})""")
        wait('document.querySelector("#chatStream").innerText.includes("最后核验附件")')
        assert ev('document.querySelector(".progress-log").open')
        click(".progress-log summary")
        ev("""const add=fixture.add; const item={type:"agentMessage",phase:"final_answer",id:"answer",text:"最终答复单独展示。"};
          add("item/started",{item:{...item,text:""}});add("item/agentMessage/delta",{itemId:"answer",delta:item.text});""")
        wait('document.querySelector("#liveTurnBox").innerText.includes("最终答复单独展示")')
        assert "正在核对所选" not in page.inner_text("#liveTurnBox")
        ev("""const t=fixture.threads[0];t.live=false;fixture.running=false;
          const turn=t.turns.at(-1);turn.items.push({type:"agentMessage",phase:"final_answer",id:"answer",text:"最终答复单独展示。"});
          turn.status="completed";fixture.add("turn/completed",{turn})""")
        wait('document.querySelector("#chatStream").innerText.includes("最终答复单独展示")')
        text=page.inner_text("body")
        assert text.count("最终答复单独展示")==1 and "最后核验附件" not in text
        ev("""fixture.queue=[{id:"q",needsReview:true,reviewId:"q1",text:"核对结果",imageCount:1}];
          fixture.source.fire("queued_turn_event",{threadId:fixture.threads[0].id,queuedTurns:fixture.queue,eventType:"retry_blocked"})""")
        click(".queued-review summary")
        assert "避免重复" in page.inner_text("#queuedStrip")
        assert count("/api/thread/queue/update")==0
        click("[data-review-queue]")
        page.locator("#queuedStrip").wait_for(state="hidden")
        assert count("/api/thread/queue/update")==1
        before_upload=count("/api/turn")
        page.set_input_files("#chatAttachInput",{"name":"大附件.dat","mimeType":"application/octet-stream","buffer":b"x"*(4*1024*1024)+b"DONE"})
        send("验证大附件")
        wait('fixture.upload?.complete && fixture.last?.text.includes("大附件.dat")')
        assert ev('fixture.upload.retries===1 && Object.keys(fixture.upload.parts).length===3')
        assert count("/api/turn")==before_upload+1
        back()
        click("#wechatImportBtn")
        click("#wxCaptureTransferBtn")
        wait("document.querySelector('#wxRawTextInput').value==='合成记录'")
        assert count("/api/wechat/capture")==1
        ev("fixture.delay['/api/wechat/capture']=600")
        click("#wxCaptureTransferBtn")
        page.fill("#wxRawTextInput", "手工编辑")
        wait("document.querySelector('#wxCaptureTransferBtn').disabled===false")
        assert page.input_value("#wxRawTextInput")=="手工编辑"
        ev("""const batch=[{token:"one",name:"资料.dat",size:17},{token:"bad",name:"中断.dat",size:7}];
            const shares=[{text:"第一条",files:batch},{text:"第二条",files:[]}];
            window.HarmonyBridge={
              consumePendingShare(){const share=shares.shift();return share?JSON.stringify(share):"";},
              releaseSharedFiles(json){fixture.released=JSON.parse(json);},
              readSharedFileChunk(token,offset,len){return token==="bad"&&offset?"" : btoa("x".repeat(Math.min(3,len)))}
            };
            window.LoomaImportPendingShare();window.LoomaImportPendingShare();""")
        wait('document.querySelector("#wxRawTextInput").value.endsWith("第二条")')
        assert page.input_value("#wxRawTextInput").split()==["手工编辑","第一条","第二条"]
        assert ev('fixture.released.length===2')
        assert page.locator("#wxAttachStrip [data-remove-attach]").count()==1
        assert "资料.dat" in page.inner_text("#wxAttachStrip")
        assert "中断.dat" not in page.inner_text("#wxAttachStrip")
        assert count("/api/wechat/capture")==2
        click("#closeWechatImportBtn")
        ev("""fixture.history=true; fixture.running=false;fixture.threads[1].turns=Array.from({length:18},(_,i)=>({
          id:"late-"+i,status:"completed",items:[{type:"agentMessage",phase:"final_answer",id:"msg-"+i,text:"本页消息 "+i+" 保持阅读位置。"}]}));""")
        open_chat("b")
        page.locator("#earlierMessages").wait_for(state="visible")
        click("#earlierMessages")
        wait("fixture.historyRequests===1")
        back()
        open_chat()
        back()
        open_chat("b")
        page.wait_for_timeout(1100)
        assert "较早消息" not in page.inner_text("#chatStream")
        page.locator("#earlierMessages").scroll_into_view_if_needed()
        ev('document.querySelector("#chatScroll").scrollTop=0')
        page.wait_for_timeout(100)
        anchor = page.get_by_text("本页消息 0 保持阅读位置。",exact=True).first
        y = anchor.bounding_box()["y"]
        click("#earlierMessages")
        wait('document.querySelector("#chatStream").innerText.includes("较早消息 2-17")')
        page.wait_for_timeout(260)
        assert page.inner_text("#chatStream").count("本页消息 0 保持阅读位置。")==1
        assert abs(anchor.bounding_box()["y"] - y)<5, (y,anchor.bounding_box()["y"])
        assert page.locator("#earlierMessages").is_hidden()
        assert ev("fixture.errors.length===0 && document.body.scrollWidth<=innerWidth+1")
        assert not errors, errors[:6]
        print(json.dumps({"width":width,"dark":dark,"relay":bool(prefix),"postCount":count("/api/turn"),"errors":errors,"ok":True}),flush=True)
    except Exception:
        print("browser state",errors[:6],ev("({ready:document.readyState,requests:fixture.requests.map(x=>x.route).slice(-10),errors:fixture.errors,body:document.body.innerText.slice(0,430)})"))
        if args.screens: page.screenshot(path=str(args.screens/"Cantor_浏览器排障_v1.png"))
        raise
    finally: ctx.close()

with sync_playwright() as tool:
    try: browser=tool.chromium.launch(channel="chrome",headless=True)
    except Exception: browser=tool.chromium.launch(headless=True)
    try:
        for settings in [("",390,True),("/i/line-02",360,False)]:
            check(browser,*settings)
    finally: browser.close()
