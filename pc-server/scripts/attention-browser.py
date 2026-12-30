"""Run the real mobile shell against an isolated host and a fake Harmony notification bridge."""
from pathlib import Path
import tempfile
import subprocess
import sys
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
HOST="""
import { createAgentControlServer } from './src/server.mjs';
import { AttentionStore } from './src/attention-store.mjs';
import { serveDot } from './src/dot-host.mjs';
import { join } from 'node:path';
const dataDir=process.argv[1];
const env={HOME:dataDir,USERPROFILE:dataDir,AGENT_CONTROL_DISABLE_SEARCH_INDEX:"1",
 AGENT_CONTROL_DISABLE_AUTOMATIONS:"1",AGENT_CONTROL_AUTO_TUNNEL:"0"};
const server=await createAgentControlServer({dataDir,env,port:0,providers:[],disableRelay:true,
 disableTunnel:true,disableUpdateCheck:true,disableTelemetry:true});
await server.start();
const db=new AttentionStore(dataDir);
db.configure({wechat:true,qq:true,tray:false,generation:0});
db.set('scanStart',Date.now());
for (const source of ['wechat','qq']) {
 for (const preview of ['首条基线',source==='wechat'?'原定会议时间改到明天上午九点':'请确认报名材料 <img src=x onerror=alert(1)>']) {
  db.scan({[source]:{status:'ok',count:1,recognized:1,readable:1,rows:[{name:source==='wechat'?'示例项目群':'示例联系人',preview}]}},1);
 }
}
const wx=db.inbox().find(i=>i.source==='wechat');
db.decide({...wx,action:'notify',summary:'明早九点开会，请核对新的时间。'});
let demoCode="";
let sends=0;
const launchDot=()=>serveDot({appsDir:join(dataDir,"apps"),instanceId:server.identity.instanceId,scope:"a".repeat(64),
  lookup:q=>db.lookupPreview(q),end:()=>{},write:message=>{
    if (message.kind==="pairing") demoCode=message.pin;
    if (message.kind==="send") {
      sends++;
      if (message.text!=="明天的安排有变化吗？") throw new Error("Unexpected outbound content in test");
      queueMicrotask(()=>dot.receive({kind:"view",state:"ready",requestId:message.requestId,
        stage:"answered",messages:[
          {role:"me",text:message.text},
          {role:"dot",text:"有一处变化。项目组把明天的例会提前到了上午 9 点，地点还是二楼会议室。"},
          {role:"dot",text:"其他安排都没变。"},
          {role:"me",text:"我开会前需要准备什么？"},
          {role:"dot",text:"带上新版原型和上周的反馈清单就好。大家想先看手机上的交互。"},
          {role:"me",text:"帮我整理一下演示顺序。"},
          {role:"dot",text:"可以从一条提醒开始，演示从锁屏到对话的整个过程。"},
          {role:"dot",text:"先点开通知，再看消息摘要，最后直接在对话里追问。"},
          {role:"me",text:"好，有重要变化再提醒我。"},
          {role:"dot",text:"好，我会留意项目群。"}
        ]}));
    }
  }});
let dot=await launchDot();
dot.announce();
dot.receive({kind:"view",state:"ready"});
const beat=setInterval(()=>dot.receive({kind:"view",state:"ready"}),10000);
await fetch(server.url+'/api/notifications/config',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"enabled":true}'});
console.log('READY='+server.url);
console.log('FIXTURE='+demoCode);
const lines=(await import("node:readline")).createInterface({input:process.stdin});
lines.on("line",async op=>{
  if (op==="restart") {
    await dot.close();
    demoCode="";
    dot=await launchDot();
    dot.announce();
    dot.receive({kind:"view",state:"ready"});
    if (demoCode) throw Error("unexpected second pairing code");
    console.log("RESTARTED");
    return;
  }
  lines.close();
  clearInterval(beat);await dot.close();db.close();await server.close();
  console.log("MOCK_SENDS="+sends);
});
"""
def test_live_alert(page, root, url):
    # Suppress all HTTP catch-up results so only the paired SSE can deliver.
    # Hiding the page simulates visibility, not a suspended HarmonyOS process.
    path="**/api/attention/alerts"
    page.route(path,lambda r:r.fulfill(json={"alerts":[]}))
    page.evaluate("""()=>{
      window.sent=[];
      Object.defineProperty(document,'hidden',{value:true,configurable:true});
      Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    event=subprocess.run(["node","--no-warnings","--input-type=module","-e","""
      import { AttentionStore } from './src/attention-store.mjs';
      const origin=new URL(process.argv[2]);
      if (origin.hostname!=='127.0.0.1' || origin.port==='43310') throw new Error("expected isolated host");
      const db=new AttentionStore(process.argv[1]);
      db.scan({qq:{status:'ok',count:1,recognized:1,readable:1,rows:[
        {name:'示例联系人',preview:'测试资料已更新'}]}},1);
      const item=db.inbox().find(row=>row.source==='qq');
      const decision=db.decide({...item,action:'notify',summary:'请核对新版测试资料'});
      const answer=await fetch(new URL('/api/notifications/test',origin),{method:'POST',
        headers:{'Content-Type':'application/json'},body:'{"testWebhook":false}',redirect:"error"});
      if(!answer.ok || (await answer.json()).webhookResult) throw new Error("unexpected test result");
      console.log(decision.id+'-'+decision.revision);
      db.close();
    """,root,url],cwd=ROOT,capture_output=True,text=True,check=True,timeout=8)
    page.wait_for_function("['test','attention'].every(k=>window.sent.some(n=>n.kind===k && n.via==='stream'))",timeout=5000)
    assert page.evaluate("['ready2','rxTest','rxDot'].every(k=>window.stages.includes(k))")
    notice=page.evaluate("window.sent.find(n=>n.kind==='attention')")
    assert notice["threadId"]=="cantor-dot:"+event.stdout.strip()
    assert "测试资料" not in str(notice) and "示例联系人" not in str(notice)
    page.unroute(path)
    with page.expect_response(lambda r:r.url.endswith('/api/attention/alerts')) as res:
        page.evaluate("""()=>{
          delete document.hidden;
          delete document.visibilityState;
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
    assert any(item["id"]==notice["id"] for item in res.value.json()["alerts"])
    assert page.evaluate("(id)=>window.LoomaOpenThread(id)",notice["threadId"])
    page.locator('[data-cd=preview]').get_by_text("请核对新版测试资料",exact=False).wait_for()
    assert page.evaluate("window.sent.filter(n=>n.kind==='attention').length")==1
    print("PASS test and Dot via mobile_notice while hidden, no HTTP alerts, one Dot handoff after catch-up, correct summary")

def run():
    with tempfile.TemporaryDirectory(prefix="cantor-attention-ui-") as root:
        proc=subprocess.Popen(["node","--input-type=module","-e",HOST,root],cwd=ROOT,
            encoding="utf-8",stdin=subprocess.PIPE,stdout=subprocess.PIPE)
        try:
            url=next(line.strip()[6:] for line in proc.stdout if line.startswith("READY="))
            demo=next(line.strip()[8:] for line in proc.stdout if line.startswith("FIXTURE="))
            assert demo.isnumeric() and len(demo)==8
            with sync_playwright() as p:
                browser=p.chromium.launch(channel="chrome",headless=True)
                for width,theme in [(390,"light"),(340,"dark")]:
                    page=browser.new_page(viewport={"width":width,"height":844},is_mobile=True,has_touch=True,color_scheme=theme)
                    page.set_default_timeout(10000)
                    errors=[]
                    def fixture_status(route):
                        reply=route.fetch()
                        payload=reply.json()
                        assert payload.get("tunnel") is None
                        payload["tunnel"]=({"state":"waiting"} if width==390 else
                                           {"state":"responding","last":payload["lastDecision"]})
                        route.fulfill(response=reply,json=payload)
                    page.route("**/api/attention/page*",fixture_status)
                    page.on("pageerror",lambda exc:errors.append(str(exc)))
                    page.add_init_script("""window.sent=[];window.HarmonyBridge={getNotificationPermission:()=>'granted',
                      showNotification:payload=>window.sent.push(JSON.parse(payload))};""")
                    page.goto(url+"/m")
                    page.wait_for_function("window.sent.some(n=>n.kind==='attention')")
                    assert "明早" not in str(page.evaluate("window.sent"))
                    page.evaluate("window.dispatchEvent(new Event('online'))")
                    assert page.locator("#noticeBanner, .notice-banner").count() == 0
                    page.locator("#notifyBtn").click()
                    page.locator("#openAttention").click()
                    page.locator(".att-card").first.wait_for()
                    phase="隧道已启动，等待首次响应" if width==390 else "隧道最近响应"
                    assert phase in page.locator(".att-top").inner_text()
                    assert "尚未收到 Dot 的事件订阅" in page.locator(".att-top").inner_text()
                    assert page.locator(".att-card img").count()==0
                    assert page.locator("#attentionPage").evaluate("el=>el.scrollWidth<=el.clientWidth+1")
                    assert page.evaluate("window.sent.filter(n=>n.kind==='attention').length") == 1
                    if width==390:
                        page.locator(".att-connect summary").click()
                        page.get_by_text("复制给 Dot",exact=True).wait_for()
                        page.get_by_text("尚未收到 Dot 的事件订阅",exact=True).wait_for()
                        page.get_by_text("复制单次检查指令",exact=True).wait_for()
                        assert "cantor.preview.changed" in page.locator(".att-connect").inner_text()
                        assert page.locator("#attentionPage").evaluate("el=>el.scrollWidth<=el.clientWidth+1")
                        page.locator(".att-connect summary").click()
                        page.locator('[data-state="notify"] summary').click()
                        page.get_by_text("原定会议时间改到明天上午九点",exact=True).wait_for()
                        page.locator('[data-state="pending"] [data-att="done"]').click()
                        page.locator('[data-state="pending"]').wait_for(state="detached")
                        page.locator('[data-att="history"]').click()
                        page.locator('[data-state="done"]').wait_for()
                        page.locator('[data-att="active"]').click()
                        page.locator('[data-state="notify"]').wait_for()
                    if len(sys.argv)>1:
                        page.locator("#attentionPage").evaluate("el=>el.scrollTop=0")
                        page.screenshot(path=str(Path(sys.argv[1])/("attention-"+theme+".png")))
                    page.locator("#closeNotifySheetBtn").click()
                    page.locator("#noticeInbox").wait_for()
                    if width==390:
                        page.locator('#noticeManage').click()
                        page.locator('#notifyTestBtn').click()
                        assert page.evaluate("window.sent.filter(n=>n.kind==='test').length") == 1
                        assert page.locator('#noticeBanner, .notice-banner, #toast:visible').count() == 0
                        page.locator('#notifyDotTestBtn').click()
                        assert page.evaluate("window.sent.some(n=>n.kind==='test' && n.threadId==='cantor-dot')")
                        # The native Want may arrive while the webview is still in the background.
                        page.evaluate("window.LoomaOpenThread('cantor-dot')")
                        page.locator('#cantorDotCode').wait_for()
                        page.locator('[data-cd=back]').click()
                        page.evaluate("""()=>{
                          Object.defineProperty(document,'hidden',{value:true,configurable:true});
                          document.dispatchEvent(new Event('visibilitychange'));
                          window.LoomaOpenThread('cantor-dot');
                        }""")
                        assert page.locator('#dotPage').is_hidden()
                        page.evaluate("""()=>{
                          delete document.hidden;
                          document.dispatchEvent(new Event('visibilitychange'));
                        }""")
                        page.locator('#cantorDotCode').wait_for()
                        page.locator('[data-cd=back]').click()
                        print("PASS local notification and deferred Dot launch")
                    else:
                        # Without system permission the foreground reminder stays in the inbox.
                        page.route("**/mobile-local-notices.json", lambda route: route.fulfill(json={
                            "notices":[{"id":"local-test","title":"本机测试","body":"请查看导出文件。"}]
                        }))
                        page.evaluate("""() => {
                          window.HarmonyBridge.getNotificationPermission = () => 'denied';
                          window.dispatchEvent(new Event('online'));
                        }""")
                        entry = page.locator('[data-notice-key="local:local-test"]')
                        entry.locator('[aria-label="未读"]').wait_for()
                        assert "请查看导出文件。" in entry.inner_text()
                        assert not page.evaluate("window.sent.some(n => n.kind === 'local_alert')")
                        assert page.locator("#noticeBanner, .notice-banner").count() == 0
                        page.locator("#noticeManage").click()
                        assert "通知中心" in page.locator("#notifyPermBadge").inner_text()
                        page.locator("#notifyTestBtn").click()
                        assert not page.evaluate("window.sent.some(n => n.kind === 'test')")
                        print("PASS denied permission keeps the local reminder in the inbox only")
                    assert not errors,errors
                    page.close()
                    print("PASS",width,theme)
                # Disposable browser context and a loopback-only mock Dot. No account or live browser profile.
                page=browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,device_scale_factor=2)
                def snapshot(name):
                    if len(sys.argv)>1:
                        page.screenshot(path=str(Path(sys.argv[1])/(name+".png")),animations="disabled")
                page.set_default_timeout(12000)
                errors=[]
                page.on("pageerror",lambda exc:errors.append(str(exc)))
                page.route("**/*",lambda route: route.continue_() if route.request.url.startswith(url+"/") else route.abort())
                page.add_init_script("""window.sent=[];window.stages=[];window.HarmonyBridge={getNotificationPermission:()=>'granted',
                  recordNoticeStage:s=>window.stages.push(s),showNotification:x=>{window.sent.push(JSON.parse(x));return true;}};""")
                page.goto(url+"/m")
                page.wait_for_function("window.sent.some(n=>n.kind==='attention')")
                route=page.evaluate("window.sent.find(n=>n.kind==='attention').threadId")
                assert route.startswith("cantor-dot:") and "会议" not in route
                assert page.evaluate("(id)=>window.LoomaOpenThread(id)",route)
                page.locator('#cantorDotCode').wait_for()
                assert page.locator('[data-cd=remember]').is_visible()
                assert page.locator('[data-cd=remember]').is_checked()
                assert page.locator('[data-cd=rememberText]').inner_text()=="长期信任此手机"
                page.wait_for_function("document.querySelector('[data-cd=welcome] img').naturalWidth>0")
                snapshot("dot-connect")
                page.locator('#cantorDotCode').fill("00000000" if demo!="00000000" else "11111111")
                page.locator('[data-cd=link]').click()
                page.get_by_text("本次还可尝试 4 次",exact=False).wait_for()
                page.locator('#cantorDotCode').fill(demo[:4]+" "+demo[4:])
                page.locator('[data-cd=link]').click()
                page.locator('[data-cd=preview]').get_by_text("明早九点开会",exact=False).wait_for()
                assert not page.locator('[data-cd=attach]').is_checked()
                page.locator('[data-cd=attach]').check()
                page.get_by_text("将问题和提醒摘要一起发送给 Dot",exact=True).wait_for()
                page.locator('[data-cd=attach]').uncheck()
                page.locator('[data-cd=destination]').wait_for(state="hidden")
                page.locator('[data-cd=draft]').fill("帮我看看微信里示例项目群的最新消息是什么")
                page.locator('[data-cd=send]').click()
                page.get_by_text("原定会议时间改到明天上午九点",exact=False).last.wait_for()
                page.locator('[data-cd=draft]').fill("帮我查一下QQ上不存在的最新消息")
                page.locator('[data-cd=send]').click()
                page.get_by_text("没有找到同名的置顶预览",exact=False).wait_for()
                page.locator('[data-cd=back]').click()
                page.locator('#dotLaunch').click()
                page.locator('[data-cd=draft]').wait_for()
                page.reload()
                page.wait_for_function("typeof window.LoomaOpenThread==='function'")
                assert page.evaluate("(id)=>window.LoomaOpenThread(id)",route)
                page.locator('[data-cd=preview]').get_by_text("明早九点开会",exact=False).wait_for()
                page.locator('[data-cd=draft]').fill("明天的安排有变化吗？")
                page.locator('[data-cd=plus]').click()
                page.locator('[data-cd=qq]').click()
                page.locator('[data-cd=contact]').fill("不存在")
                page.locator('[data-cd=contact]').press("Enter")
                page.locator('[data-cd=preview]').get_by_text("没有找到同名",exact=False).wait_for()
                assert page.locator('[data-cd=draft]').input_value()=="明天的安排有变化吗？"
                page.locator('[data-cd=dismiss]').click()
                page.locator('[data-cd=send]').click()
                page.get_by_text("好，我会留意项目群。").wait_for()
                assert page.locator('#dotPage').evaluate("el=>el.scrollWidth<=el.clientWidth+1")
                assert page.locator('.cd-dot.cd-before').count()==2
                assert page.locator('[data-cd=receipt]').inner_text()==""
                page.locator('[data-cd=draft]').fill("帮我看一下出发时间")
                snapshot("dot-light")
                page.locator('[data-cd=draft]').fill("")
                page.evaluate("document.documentElement.dataset.theme='dark'")
                snapshot("dot-dark")
                page.locator('[data-cd=plus]').click()
                page.locator('[data-cd=wechat]').click()
                page.locator('[data-cd=contact]').fill("示例项目群")
                snapshot("dot-lookup")
                page.locator('[data-cd=send]').click()
                page.locator('[data-cd=preview]').get_by_text("原定会议时间改到",exact=False).wait_for()
                assert page.evaluate("(id)=>window.LoomaOpenThread(id)",route)
                page.locator('[data-cd=preview]').get_by_text("明早九点开会",exact=False).wait_for()
                snapshot("dot-acceptance")
                test_live_alert(page,root,url)
                page.set_viewport_size({"width":320,"height":395})
                page.wait_for_function("document.querySelector('#dotPage').dataset.compact==='true'")
                assert page.locator('#dotPage').evaluate("el=>el.scrollWidth<=el.clientWidth+1")
                assert page.locator('[data-cd=attach]').evaluate("""el=>{
                  const box=el.getBoundingClientRect();
                  return document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)===el;
                }""")
                page.locator('[data-cd=log]').evaluate("el=>el.scrollTop=0")
                page.locator('[data-cd=jump]').click()
                page.wait_for_function("document.querySelector('[data-cd=jump]').hidden")
                snapshot("dot-compact")
                page.set_viewport_size({"width":390,"height":844})
                page.locator('[data-cd=more]').click()
                page.locator('[data-cd=connection]').get_by_text("已连接",exact=False).wait_for()
                assert "长期配对" in page.locator('[data-cd=mode]').inner_text()
                snapshot("dot-options")
                page.keyboard.press("Escape")
                page.locator('[data-cd=menu]').wait_for(state="hidden")
                page.locator('[data-cd=draft]').wait_for()
                page.locator('[data-cd=more]').click()
                page.locator('[data-cd=end]').click()
                page.locator('[data-cd=cancel]').click()
                page.locator('[data-cd=back]').click()
                proc.stdin.write("restart\n")
                proc.stdin.flush()
                assert proc.stdout.readline().strip()=="RESTARTED"
                page.reload()
                page.locator('#dotLaunch').click()
                page.locator('[data-cd=draft]').wait_for()
                assert not page.locator('#cantorDotCode').is_visible()
                print("PASS saved phone key after mobile reload and host restart without PIN")
                page.locator('[data-cd=draft]').fill("留在本机的草稿")
                recovered=[]
                def on_response(response):
                    if response.url.endswith("/api/dot") and response.status==200:
                        recovered.append(True)
                page.on("response",on_response)
                with page.expect_response(lambda r: r.url.endswith("/api/dot") and r.status==200 and len(recovered)>=2,timeout=22000):
                    proc.stdin.write("restart\n")
                    proc.stdin.flush()
                    assert proc.stdout.readline().strip()=="RESTARTED"
                page.remove_listener("response",on_response)
                page.wait_for_function("document.querySelector('[data-cd=send]').disabled===false")
                assert page.locator('[data-cd=draft]').input_value()=="留在本机的草稿"
                page.locator('[data-cd=draft]').fill("")
                print("PASS open view restored without resending draft")
                page.locator('[data-cd=more]').click()
                page.locator('[data-cd=end]').click()
                page.locator('[data-cd=confirm]').click()
                page.locator('#dotPage').wait_for(state="hidden")
                page.wait_for_function("""async()=>{const db=await new Promise(ok=>{let r=indexedDB.open('cantor-dot-devices-v1');
                  r.onsuccess=()=>ok(r.result)});const n=await new Promise(ok=>{const r=db.transaction('bindings').objectStore('bindings').count();
                  r.onsuccess=()=>ok(r.result)});db.close();return !n}""")
                assert not errors,errors
                page.close()
                print("PASS Dot notification, local lookup, reload, conversation and revocation")
                browser.close()
        finally:
            if proc.poll() is None:
                proc.stdin.write("close\n")
                proc.stdin.flush()
                try: proc.wait(10)
                except subprocess.TimeoutExpired:
                    proc.terminate()
                    proc.wait()
        assert any(line.strip()=="MOCK_SENDS=1" for line in proc.stdout)

if __name__=="__main__":
    run()
