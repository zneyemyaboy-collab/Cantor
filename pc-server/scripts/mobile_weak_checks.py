"""Run with scripts/mobile-browser.py --weak-network. No provider or phone required."""
import json

# Hold a stream across several interactions instead of sleeping for a fixed
# number of seconds. All responses and saved bytes stay inside the fixture.
weak_fixture = r"""
first.pendingCount=0;
first.turns=[{id:"delivery",status:"completed",items:[
  {type:"agentMessage",phase:"final_answer",id:"done",
   text:"[下载可编辑课件](file:///C:/workspace/课件终稿.pptx)"}
]}];
const delegated=window.fetch;
const w=f.weak={ size:28546407, attempts:[], ends:[], actions:[], choices:[], saved:0, frames:[], aborts:0, modelReads:0 };
window.fetch=async (path,opts={})=>{
  const url=new URL(path,location.href);
  if (url.origin!==location.origin || !url.pathname.startsWith(base+"/")) return delegated(path,opts);
  const api=url.pathname.slice(base.length);
  if (api==="/api/models") w.modelReads++;
  if (api==="/api/thread/file" && url.searchParams.get("download")==="1") {
    if (url.searchParams.get("threadId")!==first.id ||
        url.searchParams.get("path").split(/[\\/]/).pop()!=="课件终稿.pptx") f.errors.push("wrong file");
    const [,lo,hi]=opts.headers.Range.match(/^bytes=(\d+)-(\d+)$/);
    const from=Number(lo), end=Number(hi)+1;
    if (opts.priority!==(from ? "auto" : "high") || end>w.size || end-from>8388608)
      f.errors.push("wrong request budget or priority");
    const n=w.attempts.push(from);
    w.ends.push(end);
    if (n===1) return new Response("temporary",{status:502});
    if (n===2) await new Promise(done=>w.releaseFirst=done);
    if (w.saved) return new Promise((_resolve,reject)=>opts.signal.addEventListener("abort",()=>{
      w.aborts++;reject(new DOMException("cancelled","AbortError"));
    },{once:true}));
    let offset=from;
    const stream=new ReadableStream({async pull(c) {
      if (n===3 && offset>from){ c.error(new TypeError("offline"));return; }
      if (n===4 && offset===from) await new Promise(done=>w.releaseDownload=done);
      if (offset===end) { c.close(); return; }
      const value=new Uint8Array(Math.min(131072,end-offset));
      for(let i=0;i<value.length;i++) value[i]=(offset+i)%251;
      offset+=value.length;
      c.enqueue(value);
    }});
    return new Response(stream,{status:206,headers:{
      "Content-Range":"bytes "+from+"-"+(end-1)+"/"+w.size,
      "Content-Length":String(end-from),"Content-Type":"application/octet-stream",ETag:'W/"A"'
    }});
  }
  if(api==="/api/thread/prefs") {
    if(opts.priority!=="high") f.errors.push("low priority model change");
    const body=JSON.parse(opts.body);
    w.choices.push(body);
    const index=w.choices.length;
    if(index===1) await new Promise(done=>w.firstDone=done);
    if(index===2) await new Promise(done=>w.lastDone=done);
    const result=await delegated(path,opts);
    if(index===2) {
      const {prefs}=await result.clone().json();
      f.source.fire("thread_prefs_updated",{threadId:first.id,choiceStamp:body.choiceStamp,prefs});
      await new Promise(done=>w.lateHttp=done);
    }
    return result;
  }
  return delegated(path,opts);
};
document.addEventListener("change",event=>{
  if (!event.target.matches(".effort-bar input")) return;
  const t=performance.now();
  requestAnimationFrame(()=>w.frames.push({value:document.querySelector("#chatEffortLabel").textContent,ms:performance.now()-t}));
},true);
window.HarmonyBridge={
  downloadFile() { f.errors.push("used unverified network save"); },
  saveFileBlock(id,action,at,value) {
    w.actions.push(action);
    if (action==="start") {
      if(w.inFlight || at!==w.size || value!=="课件终稿.pptx") f.errors.push("invalid export start");
      w.received=0;
      return true;
    }
    if(action==="cancel") return true;
    if(w.inFlight || at!==w.received) f.errors.push("out of sequence");
    w.inFlight=true;
    if(action==="part"){
      const data=atob(value);
      if(data.length>262144) f.errors.push("unbounded bridge message");
      for(let i=0;i<data.length;i++) if(data.charCodeAt(i)!==(at+i)%251){f.errors.push("corruption");break;}
      w.received+=data.length;
    }
    if(action==="save" && w.received!==w.size) f.errors.push("premature save");
    const state=action==="save"?(++w.saved===1?"cancelled":"saved"):"next";
    setTimeout(()=>{w.inFlight=false;window.LoomaFileSaveAck(id,state,w.received);},0);
    return true;
  }
};
"""


def check_running_mark(page, prefix, screens):
    """The running indicator fits the existing header and has no JS frame loop."""
    if not page.locator('[data-collapse="running"]').count():
        page.locator("#homeMenuBtn").click()
        page.locator('[data-group-mode="status"]').click()
    mark = page.locator('[data-collapse="running"] > svg:first-child')
    mark.wait_for(state="visible")
    assert mark.get_attribute("aria-hidden")=="true"
    assert mark.evaluate("el=>el.closest('button').getAttribute('aria-label').startsWith('运行中 ')")
    info = mark.evaluate("""async el=>{
      const button=el.closest('button'), count=button.querySelector('span');
      const r=el.getBoundingClientRect(), x=count.getBoundingClientRect().x;
      const text=button.innerText.trim();
      const frames=[];
      for(let i=0;i<5;i++){
        await new Promise(resolve=>requestAnimationFrame(resolve));
        frames.push(count.getBoundingClientRect().x)
      }
      return {width:r.width,height:r.height,count:x,frames,text,
        drawn:!!el.querySelector('g.cc-spin path') && !!document.getElementById('cc-satin-window'),
        animations:el.getAnimations({subtree:true}).length};
    }""")
    assert 17 <= info["width"] == info["height"] <= 20 and info["drawn"], info
    assert info["animations"]==1 and info["text"].isdigit(), info
    assert all(abs(x-info["count"])<0.1 for x in info["frames"]), info
    if screens:
        page.screenshot(path=str(screens / ("浅色运行中.png" if prefix else "深色运行中.png")))
    page.emulate_media(reduced_motion="reduce")
    assert mark.evaluate("""async el => {
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const frame=()=>[...el.querySelectorAll('.cc-spin')].map(e=>getComputedStyle(e).transform).join();
      const before=frame();
      await new Promise(resolve=>setTimeout(resolve,130));
      return before===frame() && el.getAnimations({subtree:true}).every(a=>a.playState!=="running");
    }""")
    assert mark.is_visible()
    page.emulate_media(reduced_motion="no-preference")


def check_press_feedback(page, prefix, screens):
    """Inspect actual animation frames without dispatching click or sending a turn."""
    ev = page.evaluate
    attach = page.locator("#chatAttachBtn")
    attach.wait_for(state="visible")
    ev("""() => {
      const button=document.querySelector('#chatAttachBtn');
      const glyph=button.querySelector('svg');
      const press=(el,type,x=8,y=8)=>el.dispatchEvent(new PointerEvent(type,{
        bubbles:true,pointerId:21,isPrimary:true,pointerType:'touch',clientX:x,clientY:y,button:0
      }));
      const moving=el=>el.getAnimations({subtree:true}).filter(a=>a.effect.getKeyframes().some(f=>'scale' in f));
      const box=el=>{const b=el.getBoundingClientRect();return [b.x,b.y,b.width,b.height].join(',')};
      fixture.tap={button,glyph,press,moving,box};
    }""")
    down = ev("""() => {
      const {button,glyph,press,moving,box}=fixture.tap;
      const before=box(button), normal=getComputedStyle(button).boxShadow;
      press(button,'pointerdown');
      const a=moving(glyph)[0];a.pause();a.currentTime=a.effect.getTiming().duration;
      return [button.dataset.pressing,before===box(button),Number(getComputedStyle(glyph).scale),
        getComputedStyle(button).boxShadow!==normal];
    }""")
    assert down[:2] == ["icon", True] and .81 < down[2] < .86 and down[3], down
    if screens:
        page.screenshot(path=str(screens / ("浅色按下.png" if prefix else "深色按下.png")))
    up = ev("""() => {
      const {button,glyph,press,moving}=fixture.tap;
      press(button,'pointerup');
      const [a]=moving(glyph);a.pause();a.currentTime=.58*a.effect.getTiming().duration;
      return [!button.dataset.pressing,Number(getComputedStyle(glyph).scale),moving(glyph).length];
    }""")
    assert up[0] and 1.03 < up[1] < 1.09 and up[2] == 1, up
    if screens:
        page.screenshot(path=str(screens / ("浅色回弹.png" if prefix else "深色回弹.png")))
    assert ev("""() => {
      const {button,glyph,press,moving}=fixture.tap;
      for(let i=0;i<8;i++){
        press(button,'pointerdown');press(button,'pointerup');
        if(moving(glyph).length!==1)return false;
      }
      const stop=()=>!document.querySelector('[data-pressing]')&&!moving(glyph).length;
      for(const kind of ['pointermove','pointercancel','contextmenu']){
        press(button,'pointerdown');press(button,kind,8,48);press(button,'pointerup');
        if(!stop())return false;
      }
      const model=document.querySelector('#chatModelChip');
      press(model,'pointerdown');
      if(model.dataset.pressing!=='key')return false;
      press(model,'pointercancel');
      const send=document.querySelector('#sendBtn');
      if(!send.disabled)return false;
      press(send,'pointerdown');press(send,'pointerup');
      if(send.dataset.pressing||moving(send).length)return false;
      button.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}));
      if(!button.dataset.pressing)return false;
      window.dispatchEvent(new Event('blur'));
      return stop();
    }""")
    page.emulate_media(reduced_motion="reduce")
    assert ev("""() => {
      const {button,press,moving}=fixture.tap;
      press(button,'pointerdown');
      const held=button.dataset.pressing==='icon' && !moving(button).length;
      press(button,'pointerup');
      return held && !moving(button).length && !button.dataset.pressing;
    }""")
    page.emulate_media(reduced_motion="no-preference")
    ev("""() => {
      const {press}=fixture.tap;
      const row=document.querySelector('.file-card-main');
      press(row,'pointerdown');press(row,'pointermove',8,40);press(row,'pointerup',8,40);
    }""")
    page.wait_for_timeout(80)
    assert ev("!document.querySelector('[data-pressing]') && !fixture.last")
    ev("delete fixture.tap")


def check_weak(page, prefix, errors, screens):
    ev, wait, loc = page.evaluate, page.wait_for_function, page.locator
    page.set_default_timeout(10000)
    check_running_mark(page, prefix, screens)
    loc('[data-open-thread="codex:a:sample"]').first.click()
    wait("document.querySelector('#chatEffortLabel').textContent==='高'")
    check_press_feedback(page, prefix, screens)
    download = loc(".file-card .media-dl-btn").first
    download.tap()
    wait("!!fixture.weak.releaseFirst")
    download.click()
    assert ev("fixture.weak.ends") == [65536, 65536]
    ev("fixture.weak.releaseFirst()")
    wait("!!fixture.weak.releaseDownload")
    assert ev("fixture.weak.attempts") == [0, 0, 65536-8192, 65536+131072-2*8192]
    assert "KB" in loc("#downloadNotice small").inner_text()
    assert ev("!fixture.weak.actions.length && !window.LoomaCanSwitchLine(true)")
    if screens:
        page.screenshot(path=str(screens / ("中继下载中.png" if prefix else "直连下载中.png")))
    catalogs = ev("fixture.weak.modelReads")
    ev("""() => {
      fixture.source.fire("profiles_updated", {profiles:fixture.threads.map(t=>({
        provider:t.provider,id:t.profileId,installed:true,quota:{updatedAt:123,remainingPercent:72}
      }))});
    }""")
    page.fill("#promptInput", "仅在档位确认后发送")
    for level, label in [(0,"低"), (1,"中"), (6,"持续")]:
        loc("#chatEffortChip").click()
        loc(".effort-bar input").evaluate("""(el,i)=>{
            el.value=String(i);el.dispatchEvent(new Event('change',{bubbles:true}));
        }""",level)
        assert loc("#chatEffortLabel").inner_text() == label
        assert loc("#chatModelChip").is_enabled() and loc("#sendBtn").is_enabled()
        assert loc("#chatModelChip").get_attribute("aria-busy") == "true"
    assert ev("fixture.weak.choices.length===1")
    assert ev("fixture.weak.modelReads") == catalogs
    loc("#sendBtn").click()
    assert ev("!fixture.last && document.querySelector('#promptInput').value==='仅在档位确认后发送'")
    ev("fixture.weak.firstDone()")
    wait("!!fixture.weak.lastDone")
    assert ev("!fixture.last && fixture.weak.choices.map(x=>x.effort).join(',')==='low,persistent'")
    ev("fixture.weak.lastDone()")
    wait("!!fixture.weak.lateHttp && !!fixture.last")
    assert ev("fixture.last.effort==='persistent'")
    ev("""() => {
      fixture.weak.lateHttp();
      const req=fixture.weak.choices[0];
      fixture.source.fire('thread_prefs_updated',{threadId:req.threadId,choiceStamp:req.choiceStamp,prefs:{reasoningEffort:'low'}});
    }""")
    assert loc("#chatEffortLabel").inner_text() == "持续"
    assert ev("!fixture.weak.actions.length")
    ev("fixture.weak.releaseDownload()")
    retry = loc("#downloadNotice button:not([data-dismiss])")
    retry.wait_for(state="visible")
    assert retry.inner_text() == "再保存"
    assert ev("fixture.weak.saved===1 && fixture.weak.received===fixture.weak.size")
    parts = ev("fixture.weak.attempts.length")
    assert 5 < parts < 16 and ev("fixture.weak.ends.at(-1)===fixture.weak.size")
    retry.click()
    loc("#downloadNotice").wait_for(state="hidden")
    assert ev("fixture.weak.saved===2") and ev("fixture.weak.attempts.length") == parts
    download.click()
    wait(f"fixture.weak.attempts.length==={parts+1}")
    loc("#downloadNotice [data-dismiss]").click()
    wait("fixture.weak.aborts===1")
    assert ev("fixture.weak.saved===2 && fixture.weak.frames.map(x=>x.value).join(',')==='低,中,持续'")
    assert not errors and not ev("fixture.errors"), (errors, ev("fixture.errors"))
    # Old shells lack the block bridge. A manual tap must save the already
    # verified local blob without invoking their network download delegate.
    ev("""() => {
      delete window.HarmonyBridge.saveFileBlock;
      const saved=window.fetch;
      fixture.legacy=0;
      window.fetch=async (path,opts={}) => {
        const url=new URL(path,location.href);
        if(url.pathname.endsWith('/api/thread/file') && url.searchParams.get('download')==='1'){
          fixture.legacy++;
          return new Response(new Uint8Array([80,75,3,4,5,6,7]),{status:206,
            headers:{'Content-Length':'7','Content-Range':'bytes 0-6/7','Content-Type':'application/octet-stream'}});
        }
        return saved(path,opts);
      };
    }""")
    download.click()
    save = loc("#downloadNotice a[download]")
    save.wait_for(state="visible")
    assert save.get_attribute("href").startswith("blob:")
    with page.expect_download() as result:
        save.click()
    assert result.value.suggested_filename == "课件终稿.pptx"
    assert result.value.path().read_bytes() == bytes([80,75,3,4,5,6,7])
    assert ev("fixture.legacy===1 && !fixture.errors.length")
    loc("#downloadNotice [data-dismiss]").click()
    check_order(page, prefix, errors, screens)
    print(json.dumps({"relay":bool(prefix), "ok":True,
         **ev("""() => {const {size,attempts,frames,saved,aborts}=fixture.weak;
                         return {size,attempts,frames,saved,aborts,choices:fixture.weak.choices.length};}""")},
         ensure_ascii=False),flush=True)


def check_order(page, prefix, errors, screens):
    """Delayed ack, late delta, refreshed history and a cold reopen must agree."""
    ev, wait, loc = page.evaluate, page.wait_for_function, page.locator
    loc("#backBtn").click()
    loc("#homeView").wait_for(state="visible")
    ev("""() => {
      const f=fixture, t=f.threads[1], task=t.turns.at(-1), saved=window.fetch;
      const s=f.order={calls:0, reads:0};
      s.emit=(method,params={})=>f.source.fire("provider_event",{
        type:"codex_notification",provider:"codex",threadId:t.id,method,
        params:{threadId:t.id,turnId:task.id,...params}});
      s.start=(id,text)=>{
        s.emit("item/started",{item:{id,type:"agentMessage",phase:"commentary"}});
        s.emit("item/agentMessage/delta",{itemId:id,delta:text});
      };
      s.old={type:"agentMessage",phase:"commentary",id:"before-send",text:"之前已经显示的进度，已核对封面。"};
      s.user={type:"userMessage",id:"interject",content:[{type:"text",text:"顺便检查目录"}]};
      s.next={type:"agentMessage",phase:"commentary",id:"after-send",text:"收到，接着检查目录。"};
      s.plan={plan:[{step:"核对封面",status:"completed"},{step:"校对目录",status:"inProgress"}]};
      s.rows=()=>document.querySelector("#chatScroll").innerText;
      window.fetch=async(path,opts={})=>{
        const url=new URL(path,location.href);
        const api=url.pathname.slice(f.base.length);
        if(api==="/api/turn"){
          s.calls++;
          const b=JSON.parse(opts.body);
          if(!b.steer||b.expectedTurnId!==task.id) f.errors.push("wrong steer target");
          await new Promise(done=>s.ack=done);
          return Response.json({threadId:t.id,turn:{id:task.id},steered:true});
        }
        if(url.searchParams.get("id")===t.id){
          const activity={turnId:task.id,status:"running",plan:s.plan};
          if(s.receiptAt) Object.assign(activity,{phase:"已收到指令",updatedAt:s.receiptAt});
          if(api==="/api/thread/activity")return Response.json({live:true,changed:false,activity,streaming:s.replay});
          if(api==="/api/thread"){
            s.reads++;
            return Response.json({thread:t,activity,streaming:s.replay,queuedTurns:[],pendingRequests:[]});
          }
        }
        return saved(path,opts);
      };
    }""")
    loc('[data-open-thread="codex:b:sample"]').first.click()
    wait("fixture.order.reads && fixture.order.rows().includes('正在复核第 16 页')")
    assert loc("#chatStateBadge .cc-satin .cc-spin").is_visible()
    assert not loc("#chatStateBadge .cantor-orbit").count()
    assert loc("#chatStateBadge").inner_text() == "运行中"
    # The live reply has no corresponding history item at the time of the tap.
    ev("""() => {
        const s=fixture.order;
        s.emit('item/reasoning/summaryTextDelta',{itemId:'summary',delta:'检查版心'});
        s.start(s.old.id,'之前已经显示的进度');
    }""")
    wait("fixture.order.rows().includes('之前已经显示的进度')")
    page.fill("#promptInput", "顺便检查目录")
    loc("#sendBtn").click()
    wait("!!fixture.order.ack")
    def ordered(*parts):
        rows = ev("fixture.order.rows()")
        assert all(rows.count(x) == 1 for x in parts) and all(
            rows.index(a) < rows.index(b) for a,b in zip(parts,parts[1:])), (parts, rows)
    ordered("思考过程", "之前已经显示的进度", "顺便检查目录")
    ev("""() => {
      const s=fixture.order;
      s.emit("item/agentMessage/delta",{itemId:s.old.id,delta:"，已核对封面。"});
      s.emit("item/completed",{item:s.old});
      s.receiptAt=Date.now()-44000;
      s.ack();
    }""")
    wait("fixture.order.rows().includes('已核对封面。')")
    ordered("之前已经显示的进度", "已核对封面。", "顺便检查目录")
    wait("document.querySelector('#liveTurnBox .agent-working-text')?.innerText==='已追加，等待本轮更新'")
    ev("""() => {
      const s = fixture.order;
      s.emit("item/started",{item:s.user});
      s.receiptAt=0;
      s.start(s.next.id,s.next.text);
    }""")
    wait("!document.querySelector('#liveTurnBox .agent-working-text')?.innerText.includes('已追加')")
    wait("fixture.order.rows().includes('收到，接着检查目录。')")
    ordered("之前已经显示的进度", "顺便检查目录", "收到，接着检查目录。")
    if screens:
        page.screenshot(path=str(screens / ("中继追加顺序.png" if prefix else "直连追加顺序.png")))
    ev("""() => {
      const s=fixture.order;
      fixture.threads[1].turns[0].items.push(s.old,s.user,s.next);
      s.replay={text:s.old.text,turnId:"running-turn",itemId:s.old.id};
      s.emit("item/completed",{item:s.next});
    }""")
    wait("!document.querySelector('#chatStream .is-optimistic') && fixture.order.rows().includes('收到，接着检查目录。')")
    ordered("之前已经显示的进度", "顺便检查目录", "收到，接着检查目录。")
    loc("#backBtn").click()
    loc("#homeView").wait_for(state="visible")
    n = ev("fixture.order.reads")
    loc('[data-open-thread="codex:b:sample"]').first.click()
    wait("n=>fixture.order.reads>n && fixture.order.rows().includes('收到，接着检查目录。')", arg=n)
    ordered("之前已经显示的进度", "顺便检查目录", "收到，接着检查目录。")
    assert ev("fixture.order.calls===1 && !fixture.errors.length")
    wait("document.querySelector('#taskPlanDock').innerText.includes('校对目录')")
    ev("""() => {
      const f=fixture, s=f.order;
      s.previous=f.source;
      s.count=s.reads;
      f.source.dispatchEvent(new Event('error'));
      window.dispatchEvent(new Event('online'));
    }""")
    wait("fixture.source!==fixture.order.previous && fixture.order.reads>fixture.order.count")
    ev("""() => {
      const f=fixture, s=f.order;
      s.previous.fire("provider_event",{type:"codex_notification",provider:"codex",
        threadId:f.threads[1].id,method:"item/agentMessage/delta",
        params:{turnId:"running-turn",itemId:s.old.id,delta:"滞后事件"}});
      s.ack=null;
      s.start("third","又发现了一处目录页码。");
    }""")
    wait("fixture.order.rows().includes('又发现了一处目录页码。')")
    ordered("之前已经显示的进度", "顺便检查目录", "收到，接着检查目录。", "又发现了一处目录页码。")
    assert "滞后事件" not in ev("fixture.order.rows()")
    # Legitimate duplicate inputs do not swallow an earlier or later update.
    page.fill("#promptInput", "顺便检查目录")
    loc("#sendBtn").click()
    wait("!!fixture.order.ack")
    rows = ev("fixture.order.rows()")
    assert rows.count("顺便检查目录") == 2 and rows.index("顺便检查目录") < rows.index("又发现了一处目录页码。") < rows.rindex("顺便检查目录"), rows
    ev("""() => {
      const f=fixture, s=f.order;
      f.threads[1].turns[0].items.push({...s.old,id:"third",text:"又发现了一处目录页码。"},{...s.user,id:"again"});
      s.ack();
    }""")
    wait("!document.querySelector('#chatStream .is-optimistic') && fixture.order.calls===2")
    rows = ev("fixture.order.rows()")
    assert rows.count("顺便检查目录") == 2 and rows.index("顺便检查目录") < rows.index("又发现了一处目录页码。") < rows.rindex("顺便检查目录"), rows
    ev("""() => {
      const s=fixture.order;
      s.count=s.reads;
      s.emit("turn/started",{turnId:"fresh",turn:{id:"fresh",status:"inProgress"}});
      // A read initiated *after* the new live event can still see old disk data.
      s.emit("item/completed",{turnId:"fresh",item:{type:"commandExecution",id:"prepare"}});
    }""")
    assert loc("#taskPlanDock").is_hidden(), "old plan in new turn"
    wait("fixture.order.reads>fixture.order.count")
    page.evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))")
    assert loc("#taskPlanDock").is_hidden(), "stale snapshot restored the old checklist"
    ev("""() => {
      const s=fixture.order;
      s.emit("turn/plan/updated",{turnId:"fresh",plan:[{step:"核对插图",status:"inProgress"}]});
    }""")
    wait("document.querySelector('#taskPlanDock').innerText.includes('核对插图')")
    ev("""() => {
      const s=fixture.order;
      s.emit("turn/plan/updated",{turnId:"running-turn",plan:s.plan});
      s.emit("turn/completed",{turn:{id:"running-turn",status:"completed"}});
    }""")
    assert "核对插图" in loc("#taskPlanDock").inner_text(), "old event replaced current checklist"
    assert loc("#chatStateBadge").inner_text() == "运行中"
    assert not errors, errors
    print(json.dumps({"steerOrder":True,"planResume":True,"relay":bool(prefix)}),flush=True)
