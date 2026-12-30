"""Optional deterministic Playwright mobile checks, no real provider or network.
Run with Python 3 and Playwright using an installed Chrome or Chromium browser.
"""
from pathlib import Path
from urllib.parse import urlsplit, unquote
import argparse
import json
import mimetypes
import sys
import time
from playwright.sync_api import sync_playwright

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

assets = Path(__file__).resolve().parents[1] / "public"
parser = argparse.ArgumentParser()
parser.add_argument("--screens", type=Path)
parser.add_argument("--gallery-only", action="store_true")
parser.add_argument("--queue-only", action="store_true", help="Run only the touch queue regression on direct and relay paths")
parser.add_argument("--motion", action="store_true", help="Run navigation, gestures and reduced-motion checks")
parser.add_argument("--dusk", action="store_true", help="Run the mobile controls and review flow suite")
parser.add_argument("--focus", action="store_true", help="Run opt-in focus mode and classic round-trip checks")
parser.add_argument("--weak-network", action="store_true", help="Run interrupted transfer and model selection checks")
parser.add_argument("--camera", action="store_true", help="Check mobile camera selection and pending new conversations")
parser.add_argument("--launch", action="store_true", help="Check slow and lost new conversation responses")
parser.add_argument("--graphite", action="store_true", help="Check the shared palette, gestures, previews and motion pool")
parser.add_argument("--team", action="store_true", help="Verify that the single-user workbench does not load the retired team UI")
args = parser.parse_args()
if args.motion or args.graphite or args.camera or args.launch:
    args.dusk = True
if args.team:
    args.focus = True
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
    const snapshot=ok({thread:t,queuedTurns:f.queue||[],pendingRequests:f.pending||[]});
    if (f.holdQueueRead) {
      f.holdQueueRead=false;
      await new Promise(done=>f.releaseQueueRead=done);
    }
    return snapshot;
  }
  if(route==="/api/thread/turn"){
    const q=url.searchParams, offset=Number(q.get("offset")), count=Number(q.get("count"));
    const key=q.get("traceKey");
    return ok({threadId:q.get("id"),turnId:q.get("turnId"),key,offset,count,
      items:Array.from({length:Math.min(32,count-offset)},(_,i)=>({id:"job-"+(offset+i),type:"commandExecution",status:"completed",
          command:"echo check-"+(offset+i),aggregatedOutput:"sample-"+(offset+i)}))});
  }
  if(route==="/api/thread/file") {
    const p = url.searchParams.get("path") || "";
    if(url.searchParams.get("mode")==="raw" && url.searchParams.get("download")==="1") {
      f.lastDownload=url.href;
      return new Response(new Uint8Array([137,80,78,71]),{status:206,headers:{
        "Content-Type":"image/png","Content-Length":"4","Content-Range":"bytes 0-3/4",ETag:'"png"'
      }});
    }
    const isVid = /\.(mp4|mov|webm)$/i.test(p);
    return ok({
      kind: isVid ? "video" : "text",
      name: p.split(/[\\/]/).pop() || "clip.mp4",
      size: 23946480,
      mtimeMs: Date.now(),
      content: isVid ? "" : "mock file",
    });
  }
  if(route==="/api/thread/activity") return ok({live:f.running,changed:false,queuedTurns:f.queue||[]});
  if(route==="/api/models") return ok({data:[{id:"model-"+req.modelProfile,displayName:"GPT 模拟 "+req.modelProfile}]});
  if(route==="/api/thread/upload") {
    if (f.uploadGate) await f.uploadGate;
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
    if(f.fail) return ok({error:{message:f.fail.message||"fixture rejection",code:f.fail.code}},f.fail.status);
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
  if(route==="/api/thread/queue" && f.queueTest && opt.method!=="POST"){
    const threadId=url.searchParams.get("id");
    if (threadId!==f.threads[0].id) f.errors.push("queue read thread");
    return ok({threadId,items:f.queue||[]});
  }
  if(route==="/api/thread/queue" && f.queueTest) {
    const entry={id:"queued",text:b.text,source:"control",canCancel:true,sourceLabel:"控制端队列"};
    f.queue=[entry];
    f.holdQueueRead=true;
    return ok({ok:true,threadId:b.threadId,items:f.queue,entry});
  }
  if(route==="/api/thread/queue/cancel" && f.queueTest) {
    const {id,threadId}=b;
    if(threadId!==f.threads[0].id || !f.queue.some(x=>x.id===id))f.errors.push("unexpected cancel");
    const items=f.queue.filter(x=>x.id!==id);
    const result=await new Promise(done=>f.finishCancel=done);
    f.finishCancel=null;
    if(result==="offline")throw new TypeError("offline");
    f.queue=f.queue.filter(x=>x.id!==id);
    return ok({ok:result==="success",threadId,items});
  }
  if(route==="/api/thread/queue")return ok({ok:true,items:[{id:"queued",text:b.text}]});
  if(route==="/api/wechat/inbox"){
    const id=url.searchParams.get("captureRequestId");
    return ok({capabilities:{targetSelection:!f.noTargets}, items:f.wxItems || [{id:"old",text:"旧记录"}],config:{},
      captureResult: id && f.receipt?.captureRequestId===id ? f.receipt : null});
  }
  if(route==="/api/wechat/capture"){
    const item={id:"wx-"+f.requests.length, ok:true, selection:b.selection, isMergedRecord:true,
      text:"合成记录", captureRequestId:b.captureRequestId, recordTitle:"项目组的聊天记录"};
    if(f.wxFailure){
      // Older hosts unconditionally published 96%, even for a rejected worker.
      for(const [pct,label] of [[52,"读取记录"],[96,"正在整理聊天文本与附件…"]]){
        f.source.fire("wechat_capture_progress",{active:true,pct,label,captureRequestId:b.captureRequestId});
      }
      f.wxBeforeFailure=document.querySelector("#wxProgressPct").textContent;
      return ok({...item,...f.wxFailure});
    }
    if(f.wxSampleFiles){
      item.files=f.wxSampleFiles;
      f.wxItems=[item,{id:"old",text:"上次抓取"}];
      return ok({...item,items:f.wxItems});
    }
    f.wxItems=[{id:"unrelated",text:"另一台设备"}];
    f.receipt=item;
    throw new TypeError("Failed to fetch");
  }
  if(route==="/api/approval"||route==="/api/server-request") { f.pending=[];return ok({ok:true}); }
  return ok({});
};
"""


def gallery_sample(cool, frame=0):
    # Local placeholder artwork. No remote requests or personal media.
    sky,water,back,front = (("#a7c9cc","#f7e0b9","#6c9195","#284d56") if cool else
                          ("#e69774","#ffe4b1","#bb6c4e","#683c38"))
    if frame:
        def blend(a,b):
            return "#" + "".join(f"{round((int(a[k:k+2],16)*(13-frame)+int(b[k:k+2],16)*(frame-1))/12):02x}" for k in (1,3,5))
        sky,water,back,front=[blend(a,b) for a,b in zip(("#93b8c9","#ffe9c5","#668996","#284d56"),("#e8805f","#ffdeb1","#ae5d4e","#542f3c"))]
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 288" width="360" height="288">
    <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="{sky}"/><stop offset=".65" stop-color="{water}"/></linearGradient></defs>
    <path fill="url(#sky)" d="M0 0H360V288H0Z"/>
    <circle cx="{60+19*frame if frame else 117 if cool else 238}" cy="{62+2*(frame-7)**2 if frame else 120 if cool else 91}" r="39" fill="#fff7df"/>
    <path fill="{back}" opacity=".35" d="M0 97L55 128 107 104 187 161 256 119 360 152V201H0Z"/>
    <path fill="{back}" d="M0 135L33 142 96 128 217 180 306 139 360 125V198H0Z"/>
    <path fill="{water}" d="M0 185H360V288H0Z"/>
    <path fill="{back}" opacity=".45" d="M0 189H360L255 212 214 206 138 213 0 239Z"/>
    <path fill="{front}" d="M0 148Q56 169 118 177L189 200 73 205 0 227ZM360 151L301 174 260 191 208 208 360 215ZM0 227L65 231 103 247 190 252 360 226V288H0Z"/>
    <path fill="none" stroke="#fff3d0" stroke-width="3" d="M150 212h81m-112 11h104m-81 9h47"/>
    </svg>"""

def check_gallery_edges(page, provider, width):
    # Test photo edges in the real chat, not just the surrounding grid boxes.
    page.evaluate("""() => {
        const t=fixture.threads[0];
        t.name="图片比例对照";
        const msg=(id,text)=>({type:"agentMessage",id,phase:"commentary",text});
        const batch=(id,sizes)=>({id,type:"commandExecution",command:"echo study",status:"completed",
            media:sizes.map((size,n)=>({kind:"image",path:"C:/workspace/study-"+id+"-"+n+"-"+size+".png"}))});
        t.turns=[{id:"layout",status:"completed",items:[
            msg("a","三个横向视角"),batch("trio",["wide","wide","wide"]),
            msg("b","桌面与手机预览"),batch("pair",["desktop","tall"]),
            msg("c","竖图与两张横图"),batch("column",["portrait","wide","desktop"]),
            msg("d","四张不同比例的图片"),batch("four",["desktop","wide","portrait","wide"])
        ]}];
    }""")
    page.locator(f'[data-open-thread="{provider}:a:sample"]').first.click()
    page.wait_for_function("""() => {
        const images=[...document.querySelectorAll("#chatStream .is-trace-surface .media-img")];
        return images.length===12 && images.every(i=>i.naturalWidth>0);
    }""")
    page.wait_for_timeout(130)
    page.evaluate("document.querySelector('#chatScroll').scrollTop=0")
    if args.screens:
        page.screenshot(path=str(args.screens/f"Cantor_图像对齐_{provider}_{width}_v7.png"))
    def measure():
        result=page.evaluate("""() => {
            const pages=[...document.querySelectorAll("#chatStream .is-trace-surface .gallery-page")];
            const boxes=pages.map(p=>[...p.querySelectorAll("img")].map(img=>{
                const b=img.getBoundingClientRect();
                return {l:b.left,r:b.right,t:b.top,b:b.bottom,w:b.width,h:b.height,
                    error:Math.abs(b.width-b.height*img.naturalWidth/img.naturalHeight)};
            }));
            const [[a,b,c],[d,e],[f,g,h],[i,j,k,l]]=boxes;
            return {
                top:a.r-c.r, bottom:d.b-e.b, pairGap:e.l-d.r-6, trioGap:c.l-b.r-6,
                columnBottom:f.b-h.b, columnEdge:g.r-h.r, fourEdge:j.r-l.r,
                rowHeights:Math.max(...[[b,c],[d,e],[i,j],[k,l]].map(([x,y])=>Math.abs(x.h-y.h))),
                aspect:Math.max(...boxes.flat().map(x=>x.error)),
                left:Math.max(...pages.map((p,n)=>Math.abs(p.getBoundingClientRect().left-boxes[n][0].l))),
                overflow:Math.max(...pages.map(p=>p.scrollWidth-p.clientWidth))
            };
        }""")
        print("edge offsets",provider,width,result,flush=True)
        assert all(abs(delta)<1 for delta in result.values()),result
    measure()
    page.set_viewport_size({"width":320,"height":740})
    page.wait_for_timeout(120)
    measure()
    page.set_viewport_size({"width":width,"height":855})

def verify_staged_download(page, name):
    save = page.locator("#downloadNotice a")
    save.wait_for(state="visible", timeout=4000)
    assert save.get_attribute("download") == name
    assert save.get_attribute("href").startswith("blob:")
    assert page.evaluate("name=>!fixture.saved && fixture.lastDownload.includes(name) && fixture.lastDownload.endsWith('download=1')", name)
    with page.expect_download(timeout=5000) as actual:
        save.click()
    assert actual.value.suggested_filename == name
    assert actual.value.path().read_bytes() == bytes((137,80,78,71))
    page.locator("#downloadNotice [data-dismiss]").click()


def check_portrait_reply(page, provider, width):
    # Final answers have a different DOM path than tool output. Reproduce
    # three phone screenshots delivered as Markdown file links.
    page.evaluate("""() => {
        const t=fixture.threads[0];
        t.name="手机页面预览";
        const links=["三张图片布局","四张图片布局","左滑后的效果"].map((label,i)=>
            "["+label+"](file:///C:/workspace/phone-preview-"+(i+1)+".png)");
        t.turns=[{id:"portrait",status:"completed",items:[
            {type:"userMessage",id:"request",content:[{type:"text",text:"给我看看手机上的效果。"}]},
            {type:"agentMessage",id:"reply",phase:"final_answer",text:"**新版实际页面预览**\\n\\n"+links.join(" · ")}
        ]}];
    }""")
    page.locator(f'[data-open-thread="{provider}:a:sample"]').first.click()
    album=page.locator("#chatStream .msg-agent .gallery")
    page.wait_for_function("""() => {
        const images=[...document.querySelectorAll("#chatStream .msg-agent .gallery img")];
        return images.length===3 && images.every(img=>img.naturalHeight>0);
    }""")
    page.wait_for_timeout(160)
    metrics=album.evaluate("""el=>[...el.querySelectorAll(".media-card")].map(card=>{
        const img=card.querySelector("img"), r=img.getBoundingClientRect();
        return {x:r.x,y:r.y,w:r.width,h:r.height,ratio:img.naturalWidth/img.naturalHeight,
            clipped:card.scrollWidth>card.clientWidth+1};
    })""")
    if args.screens:
        page.screenshot(path=str(args.screens/f"Cantor_竖屏成组预览_{provider}_{width}_v6.png"))
    assert all(not m["clipped"] and abs(m["w"]-m["h"]*m["ratio"])<1.5 for m in metrics),metrics
    assert all(abs(m["y"]-metrics[0]["y"])<1 and m["w"]>width*.24 for m in metrics),metrics
    assert all(abs(b["x"]-a["x"]-a["w"]-6)<1 for a,b in zip(metrics,metrics[1:])),metrics
    assert not album.locator(".media-footer").count()
    page.evaluate("window.HarmonyBridge={downloadFile:(url,name)=>fixture.saved={url,name}}")
    album.locator(".media-img-btn").nth(2).click()
    assert page.locator("#lightboxCounter").inner_text()=="3 / 3"
    page.locator("#lightboxDownloadBtn").click()
    verify_staged_download(page, "phone-preview-3.png")
    page.locator("#lightboxCloseBtn").click()
    print(json.dumps(dict(provider=provider,portrait=metrics,width=width)),flush=True)

def check_portrait_strip(page, provider, width):
    # Portrait batches (>=4 images, e.g. A4 textbook pages or phone screenshots)
    # should render as a single N-column horizontal strip with horizontal swipe.
    ev, wait = page.evaluate, page.wait_for_function
    def swipe(loc, left=True, vertical=False):
        b = loc.bounding_box()
        session = page.context.new_cdp_session(page)
        try:
            for i in range(12):
                t = .84 - .68 * i / 11 if left else .16 + .68 * i / 11
                point = dict(x=b["x"] + b["width"] * (.38 if vertical else t), y=b["y"] + b["height"] * (t if vertical else .42))
                session.send("Input.dispatchTouchEvent", dict(type="touchMove" if i else "touchStart", touchPoints=[point]))
                page.wait_for_timeout(18)
            session.send("Input.dispatchTouchEvent", dict(type="touchEnd", touchPoints=[]))
            page.wait_for_timeout(420)
        finally:
            session.detach()

    ev("""() => {
        const t = fixture.threads[0];
        t.name = "教材逐页视觉复核";
        t.live = true; fixture.running = true;
        const msg = (id, text) => ({ type: "agentMessage", id, phase: "commentary", text });
        const docs = (id, n, kind) => ({
            id, type: "commandExecution", command: "echo render", status: "completed",
            media: Array.from({ length: n }, (_, i) => ({ kind: "image", path: "C:/workspace/" + id + "-" + (i + 1) + "-" + kind + ".png" }))
        });
        const a4Item = docs("a4", 5, "a4");
        t.turns = [{
            id: "strip", status: "inProgress", items: [
                msg("intro", "改页面逐页视觉复核。"),
                a4Item,
                msg("four", "四张竖排页对照。"),
                docs("fourdoc", 4, "a4"),
                msg("phones", "五张手机竖屏预览。"),
                docs("phone", 5, "phone")
            ]
        }];
        fixture.growStrip = n => {
            a4Item.media = Array.from({ length: n }, (_, i) => ({ kind: "image", path: "C:/workspace/a4-" + (i + 1) + "-a4.png" }));
            const payload = t.provider !== "codex"
                ? { type: "acp_tool_update", update: { title: "generate_image", status: "completed" } }
                : { type: "codex_notification", method: "item/completed", params: { threadId: t.id, turnId: "strip", item: a4Item } };
            fixture.source.fire("provider_event", { threadId: t.id, provider: t.provider, ...payload });
        };
    }""")
    page.locator(f'[data-open-thread="{provider}:a:sample"]').first.click()
    wait("""() => {
        const galleries = [...document.querySelectorAll("#chatStream .gallery.is-strip")];
        if (galleries.length !== 3) return false;
        const imgs = [...galleries[0].querySelectorAll("img")];
        return imgs.length === 5 && imgs.every(i => i.naturalWidth > 0 && i.dataset.sized === "1");
    }""")
    page.wait_for_timeout(160)
    ev("document.querySelector('#chatScroll').scrollTop = 0")
    if args.screens:
        page.screenshot(path=str(args.screens / f"Cantor_竖图单行横滑_{provider}_{width}_v1.png"))

    def measure_strip(idx):
        return ev("""idx => {
            const g = document.querySelectorAll("#chatStream .gallery.is-strip")[idx];
            const rail = g.querySelector(".gallery-rail");
            const rBox = rail.getBoundingClientRect();
            const cards = [...rail.querySelectorAll(".media-card")];
            const boxes = cards.map(c => {
                const img = c.querySelector("img"), b = img.getBoundingClientRect();
                return {
                    l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height,
                    aspectErr: Math.abs(b.width - b.height * img.naturalWidth / img.naturalHeight),
                    cardDiff: Math.max(Math.abs(c.clientWidth - img.clientWidth), Math.abs(c.clientHeight - img.clientHeight)),
                };
            });
            const gaps = boxes.slice(1).map((b, i) => Math.abs(b.l - boxes[i].r - 6));
            const range = g.querySelector(".gallery-range")?.textContent || "";
            const toolsHidden = Boolean(g.querySelector(".gallery-tools")?.hidden);
            return {
                count: boxes.length,
                sameRow: Math.max(...boxes.map(b => Math.abs(b.t - boxes[0].t))),
                sameHeight: Math.max(...boxes.map(b => Math.abs(b.h - boxes[0].h))),
                maxAspectErr: Math.max(...boxes.map(b => b.aspectErr)),
                maxCardDiff: Math.max(...boxes.map(b => b.cardDiff)),
                maxGapErr: Math.max(0, ...gaps),
                firstLeft: Math.abs(boxes[0].l - rBox.left),
                overflows: rail.scrollWidth > rail.clientWidth + 20,
                peekingIdx: boxes.findIndex(b => b.l < rBox.right - 16 && b.r > rBox.right + 12),
                cardWidth: boxes[0].w,
                cardHeight: boxes[0].h,
                range,
                toolsHidden,
                bodyOverflow: document.body.scrollWidth - innerWidth,
            };
        }""", idx)

    m5 = measure_strip(0)
    print("portrait strip 5xA4", provider, width, m5, flush=True)
    assert m5["count"] == 5 and m5["sameRow"] < 1 and m5["sameHeight"] < 1, m5
    assert m5["maxAspectErr"] < 1.2 and m5["maxCardDiff"] <= 1 and m5["maxGapErr"] < 1, m5
    assert m5["firstLeft"] < 1 and m5["overflows"] and m5["peekingIdx"] == 2, m5
    assert m5["range"] == "1–3 / 5" and not m5["toolsHidden"] and m5["bodyOverflow"] <= 1, m5

    # 4 A4 pages also form a single scrollable row with tools visible.
    m4 = measure_strip(1)
    assert m4["count"] == 4 and m4["sameRow"] < 1 and m4["overflows"] and not m4["toolsHidden"], m4

    # 5 ultra-tall phone screenshots show 3 full tiles + peek of #4.
    wait("""() => [...document.querySelectorAll("#chatStream .gallery.is-strip")[2].querySelectorAll("img")]
        .every(i => i.naturalWidth > 0 && i.dataset.sized === "1")""")
    m_phone = measure_strip(2)
    print("portrait strip 5xPhone", provider, width, m_phone, flush=True)
    assert m_phone["count"] == 5 and m_phone["sameRow"] < 1 and m_phone["peekingIdx"] == 3 and m_phone["range"] == "1–4 / 5", m_phone

    # Swipe horizontally on the 5-A4 strip and verify range advances to 5 / 5 end.
    g0 = page.locator("#chatStream .gallery.is-strip").first
    rail0 = g0.locator(".gallery-rail")
    swipe(rail0, left=True)
    swipe(rail0, left=True)
    wait('document.querySelector("#chatStream .gallery.is-strip .gallery-range")?.textContent?.endsWith("5 / 5")')
    assert ev('document.querySelector("#chatStream .gallery.is-strip .gallery-rail").scrollLeft > 150')
    if args.screens:
        page.screenshot(path=str(args.screens / f"Cantor_竖图单行横滑末屏_{provider}_{width}_v1.png"))

    # Tapping first dot smoothly returns to the start.
    g0.locator('[data-gallery-page="0"]').click()
    wait('document.querySelector("#chatStream .gallery.is-strip .gallery-rail").scrollLeft < 4')
    wait('document.querySelector("#chatStream .gallery.is-strip .gallery-range")?.textContent === "1–3 / 5"')

    # Live growth 5 -> 7 while scrolled midway preserves scrollLeft and highlights 有新图.
    ev('const r = document.querySelector("#chatStream .gallery.is-strip .gallery-rail"); r.scrollLeft = 140; r.dispatchEvent(new Event("scroll"));')
    page.wait_for_timeout(120)
    snapped_left = ev('document.querySelector("#chatStream .gallery.is-strip .gallery-rail").scrollLeft')
    assert snapped_left > 100, snapped_left
    ev("fixture.growStrip(7)")
    wait('document.querySelector("#chatStream .gallery.is-strip").querySelectorAll(".media-card").length === 7')
    page.wait_for_timeout(120)
    after_left = ev('document.querySelector("#chatStream .gallery.is-strip .gallery-rail").scrollLeft')
    assert abs(after_left - snapped_left) < 4, (snapped_left, after_left)
    assert g0.locator("[data-gallery-new]").is_visible()
    g0.locator("[data-gallery-new]").click()
    wait('document.querySelector("#chatStream .gallery.is-strip .gallery-range")?.textContent?.endsWith("7 / 7")')
    assert not g0.locator("[data-gallery-new]").is_visible()

    # Lightbox & 全部 grid work seamlessly after strip flattening.
    g0.locator(".media-img-btn").nth(4).click()
    assert page.locator("#lightboxCounter").inner_text() == "5 / 7"
    page.locator("#lightboxCloseBtn").click()
    g0.locator("[data-gallery-all]").click()
    assert page.locator("#lightboxGrid button").count() == 7
    page.locator("#lightboxCloseBtn").click()

    # Responsive viewport resize preserves single-row geometry with zero overflow.
    page.set_viewport_size({"width": 320, "height": 740})
    page.wait_for_timeout(120)
    m_small = measure_strip(0)
    assert m_small["sameRow"] < 1 and m_small["sameHeight"] < 1 and m_small["maxAspectErr"] < 1.2 and m_small["bodyOverflow"] <= 1, m_small
    page.set_viewport_size({"width": width, "height": 855})
    page.wait_for_timeout(100)

    # Vertical touch swipe over strip scrolls the chat container naturally.
    ev('document.querySelector("#chatScroll").scrollTop = 0')
    before = ev('document.querySelector("#chatScroll").scrollTop')
    swipe(rail0, vertical=True)
    assert ev('document.querySelector("#chatScroll").scrollTop') > before + 30

    # Video modal Back navigation + exiting a video chat to Home must release video elements
    # and keep the home thread list immediately interactive.
    ev("""() => {
        const t = fixture.threads[0];
        t.live = false; fixture.running = false;
        t.turns[0].status = "completed";
        t.turns[0].items.push({
            id: "vid-msg", type: "agentMessage", phase: "final_answer",
            text: "已生成 [观看有声样片](file:///C:/workspace/sample-clip.mp4) 可直接预览。"
        });
    }""")
    page.locator("#backBtn").click()
    page.locator("#homeView").wait_for(state="visible")
    page.locator(f'[data-open-thread="{provider}:a:sample"]').first.click()
    wait('document.querySelector("#chatStream .media-video") !== null && document.querySelector("[data-file-preview-path]") !== null')
    # This fixture deliberately returns an empty video, as when the browser
    # cannot decode metadata. Do not lose the independent raw download action.
    ev('document.querySelector("#chatStream .media-video").dispatchEvent(new Event("error"))')
    page.locator("#chatStream [data-media-retry]").wait_for()
    assert page.locator("#chatStream .media-card [data-dl-url*='sample-clip']").count() == 1
    page.locator("[data-file-preview-path]").first.click()
    wait('!document.querySelector("#filePreviewModal").hidden && document.querySelector("#filePreviewBody video") !== null')
    page.go_back()
    wait('document.querySelector("#filePreviewModal").hidden && !document.querySelector("#chatView").hidden')
    assert ev('document.querySelectorAll("#filePreviewBody video").length === 0')
    page.go_back()
    page.locator("#homeView").wait_for(state="visible")
    assert ev('document.querySelectorAll("#chatStream video").length === 0 && document.querySelector("#chatView").hidden')
    # Home list must respond immediately after exiting a video chat.
    page.locator(f'[data-open-thread="{provider}:b:sample"]').first.click()
    page.locator("#chatView").wait_for(state="visible")
    assert ev('document.querySelector("#homeView").hidden')

def check_gallery(page, prefix, provider, width, errors):
    ev,wait=page.evaluate,page.wait_for_function
    name={"antigravity":"Antigravity","codex":"Codex","deepseek":"DeepSeek"}[provider]
    def shot(kind):
        if args.screens:
            page.screenshot(path=str(args.screens / f"Cantor_会话对照_{name}_{width}_{kind}_v5.png"))
    ev("""provider => {
        const f=fixture, a=provider!=="codex";
        const image=i=>({kind:"image",path:"C:/workspace/valley-study-"+i+".png"});
        const t=f.threads[0];
        t.name="山谷晨雾 · 光线对照";
        t.live=true; f.running=true;
        const message=(id,text,phase='commentary')=>({type:'agentMessage',id,text,phase});
        const think=(id)=>({id,type:"reasoning",content:["核对两张预览的画面比例。"]});
        const commands=Array.from({length:6},(_,i)=>({id:"run"+i,type:"commandExecution",command:"echo sample-"+i,status:"completed",aggregatedOutput:"done"}));
        // Different wire formats should produce the same caption and gallery.
        const tools=a?[think("a"),...commands.slice(0,3),think("b"),...commands.slice(3),
            {id:"photo",type:"reasoning",content:["检查光线。"],media:[image(1),image(2)]}]
          :[{type:"mobileTrace",key:"batch",count:5,start:2},{...commands[5],media:[image(1),image(2)]}];
        const intro=message("intro","两版都保留了远山和水面的层次，左边是清晨的薄雾，右边是傍晚的暖光。");
        t.turns=[{id:"view",status:"inProgress",items:[
          {type:"userMessage",id:"ask",content:[{type:"text",text:"对比一下清晨和黄昏的光线。"}]},
          message("early","正在准备画面。"),message("adjust","已核对构图。"),intro
        ]}];
        f.deliver=()=>{
            t.turns[0].items.push(...tools,message("caption","清晨版更安静，黄昏版的轮廓更鲜明。我在核对原图的尺寸。"));
            f.sentAt=performance.now();
            f.fire(a?"acp_tool_update":"item/completed",a
                ?{update:{sessionUpdate:"tool_call_update",title:"generate_image",status:"completed"}}
                :{item:tools.at(-1)});
        };
        f.fire=(type,data)=>f.source.fire("provider_event",{threadId:t.id,provider,...(a?{type,...data}:{type:"codex_notification",method:type,params:{threadId:t.id,turnId:"view",...data}})});
        f.next=()=>{
            const item=message('answer','两张预览已核对，点开可以查看大图。','final_answer');
            const turn=t.turns[0];turn.items.push(item);turn.status="completed";f.running=false;t.live=false;
            f.fire(a?"turn_completed":"turn/completed",{turn});
        };
    }""",provider)
    page.locator(f'[data-open-thread="{provider}:a:sample"]').first.click()
    wait('document.querySelector("#chatStream").innerText.includes("两版都保留了")')
    assert not page.locator("#chatStream .is-trace-surface").count()
    assert page.locator("#chatStream .progress-log > summary").inner_text().strip()=="执行过程"
    assert "正在准备画面" not in page.inner_text("#chatStream")
    assert "最新进度" not in page.inner_text("#chatScroll")
    ev("fixture.deliver()")
    wait('document.querySelector("#chatStream .is-trace-surface.is-grid")')
    appeared=round(ev("performance.now()-fixture.sentAt"))
    assert ev('Array.from(document.querySelectorAll("#chatStream .is-trace-surface img")).every(i=>new URL(i.src).searchParams.get("w")==="640")')
    wait('Array.from(document.querySelectorAll("#chatStream .is-trace-surface img")).every(i=>i.naturalWidth>0)')
    wait('document.fonts.status==="loaded"')
    def check_pair():
        assert page.locator("#chatStream .is-trace-surface img:visible").count()==2
        assert page.locator("#chatStream details .is-trace-surface").count()==0
        assert ev("""() => {
          const a=Array.from(document.querySelectorAll("#chatStream .is-trace-surface img"),i=>i.getBoundingClientRect());
          return a.length===2 && a[0].width>100 && Math.abs(a[0].y-a[1].y)<2 && a[1].x>a[0].right && document.body.scrollWidth<=innerWidth+1
        }""")
    check_pair()
    title="运行了 6 条命令，生成了 2 张图片"
    group=page.locator("#chatStream > .cc-trace-group").first
    assert title in group.inner_text()
    assert ev('fixture.requests.filter(x=>x.route==="/api/thread/turn").length===0')
    assert not group.locator(".cc-step-item").count()
    assert "两版都保留了" in page.inner_text("#chatStream")
    assert not any(text in page.inner_text("#chatScroll") for text in ("条更新","进度更新","最新进度","此前进度"))
    shot("运行中")
    page.locator(".is-trace-surface button").first.click()
    page.locator("#mediaLightbox").wait_for(state="visible")
    assert ev('new URL(document.querySelector("#lightboxImg").src).searchParams.get("w")==="1280"')
    page.locator("#lightboxCloseBtn").click()
    group.locator(":scope > summary").click()
    wait('document.querySelectorAll("#chatStream .cc-step-item").length===6')
    assert group.locator(".cc-step-verb").all_text_contents()==["运行命令"]*6
    check_pair()
    group.locator(":scope > summary").scroll_into_view_if_needed()
    shot("展开")
    group.locator(":scope > summary").click()
    ev("fixture.next()")
    wait('document.querySelector("#chatStream").innerText.includes("两张预览已核对")')
    check_pair()
    assert not group.evaluate("el=>el.open")
    assert ev('fixture.requests.filter(x=>x.route==="/api/thread/turn").length')==(1 if provider=="codex" else 0)
    assert not errors,errors[:2]
    shot("完成")
    # One growing operation, including duplicates and a partial last page.
    ev("""() => {
        const f=fixture, t=f.threads[0], turn=t.turns[0];
        t.live=f.running=true;turn.status="inProgress";
        const item={id:"series",type:"commandExecution",command:"echo study",status:"completed"};
        turn.items=[turn.items[0],{id:"compare",type:"agentMessage",phase:"commentary",
          text:"我把光线从清晨调到黄昏，保留了相同的构图，方便对照山脊和水面的变化。"},item];
        f.grow=n=>{
          item.media=Array.from({length:n},(_,i)=>({kind:"image",path:"C:/workspace/series-"+(i+1)+".png"}));
          item.media.push(item.media[0]);
          if(t.provider!=="codex") f.fire("acp_tool_update",{update:{title:"generate_image",status:"completed"}});
          else f.fire("item/completed",{item});
        };
        f.grow(3);
    }""")
    wait('document.querySelector("#chatStream .gallery-page.wide-first")')
    shot("三张")
    ev("fixture.grow(10)")
    gallery=page.locator("#chatStream .gallery")
    def at(text):
        wait('text=>document.querySelector("#chatStream .gallery-range")?.textContent===text',arg=text)
        page.wait_for_timeout(240)
    at("1–4 / 10")
    assert gallery.locator("img[src]").count()==8
    assert gallery.locator("img").count()==10
    assert gallery.locator(".gallery-page").count()==3
    assert ev('document.body.scrollWidth<=innerWidth+1')
    assert gallery.locator("[data-gallery-new]").is_visible()
    rail=gallery.locator(".gallery-rail")
    rail.scroll_into_view_if_needed()
    height=rail.bounding_box()["height"]
    def swipe(loc,left=True,vertical=False):
        b=loc.bounding_box()
        session=page.context.new_cdp_session(page)
        try:
            for i in range(12):
                t=.84-.68*i/11 if left else .16+.68*i/11
                point=dict(x=b["x"]+b["width"]*(.38 if vertical else t),y=b["y"]+b["height"]*(t if vertical else .42))
                session.send("Input.dispatchTouchEvent",dict(type="touchMove" if i else "touchStart",touchPoints=[point]))
                page.wait_for_timeout(18)
            session.send("Input.dispatchTouchEvent",dict(type="touchEnd",touchPoints=[]))
            page.wait_for_timeout(400)
        finally:
            session.detach()
    # No matte or border even if the source proportions differ from a tile.
    wait('Array.from(document.querySelectorAll("#chatStream .gallery-page:first-child img")).every(i=>i.naturalWidth>0)')
    assert gallery.locator(".gallery-page:first-child").evaluate("""p=>{
      const cards=[...p.querySelectorAll(".media-card")], [a,b]=cards.map(el=>el.getBoundingClientRect());
      return Math.abs(a.x-p.getBoundingClientRect().x)<1 && Math.abs(b.left-a.right-6)<1
        && cards.every(card=>{
          const img=card.querySelector("img");
          return getComputedStyle(img).objectFit==="contain" && getComputedStyle(card).borderWidth==="0px"
            && img.clientWidth===card.clientWidth && img.clientHeight===card.clientHeight
            && Math.abs(img.clientWidth-img.clientHeight*img.naturalWidth/img.naturalHeight)<1.5;
        });
    }""")
    shot("首屏")
    swipe(rail)
    at("5–8 / 10")
    assert gallery.locator("img[src]").count()==10
    shot("第二页")
    swipe(rail)
    at("9–10 / 10")
    assert not gallery.locator("[data-gallery-new]").is_visible()
    page.wait_for_timeout(240)
    tail_gap = gallery.evaluate("""g => {
        const bottom = Math.max(...[...g.querySelectorAll(".gallery-page")[2].querySelectorAll("img")].map(i => i.getBoundingClientRect().bottom));
        return g.querySelector(".gallery-range").getBoundingClientRect().top - bottom;
    }""")
    assert 0 <= tail_gap <= 14 and rail.bounding_box()["height"] < height - 40, (tail_gap, rail.bounding_box()["height"], height)
    shot("尾页")
    swipe(rail,False)
    at("5–8 / 10")
    gallery.locator(".media-img-btn").nth(7).click()
    assert page.locator("#lightboxCounter").inner_text()=="8 / 10"
    assert page.locator("#lightboxImg").evaluate("i=>getComputedStyle(i).objectFit")=="contain"
    swipe(page.locator("#lightboxStage"))
    assert page.locator("#lightboxCounter").inner_text()=="9 / 10"
    assert "series-9.png" in page.locator("#lightboxImg").get_attribute("src")
    assert "download=1" in gallery.locator(".media-img-btn").nth(8).get_attribute("data-lightbox-dl")
    ev("window.HarmonyBridge={downloadFile:(url,name)=>fixture.saved={url,name}}")
    page.locator("#lightboxDownloadBtn").click()
    verify_staged_download(page, "series-9.png")
    page.locator("#lightboxCloseBtn").click()
    at("5–8 / 10")
    ev("fixture.grow(13)")
    at("5–8 / 13")
    assert abs(rail.evaluate("r=>r.scrollLeft-r.clientWidth"))<2
    assert gallery.locator("[data-gallery-new]").is_visible()
    gallery.locator("[data-gallery-new]").click()
    at("13 / 13")
    page.wait_for_timeout(240)
    last_gap = gallery.evaluate("""g => {
        const bottom = Math.max(...[...g.querySelectorAll(".gallery-page")[3].querySelectorAll("img")].map(i => i.getBoundingClientRect().bottom));
        return g.querySelector(".gallery-range").getBoundingClientRect().top - bottom;
    }""")
    assert 0 <= last_gap <= 14, last_gap
    gallery.locator("[data-gallery-all]").click()
    assert page.locator("#lightboxGrid button").count()==13
    assert page.locator("#lightboxGrid img").first.evaluate("i=>getComputedStyle(i).objectFit")=="contain"
    page.locator("#lightboxGrid button").last.click()
    assert page.locator("#lightboxCounter").inner_text()=="13 / 13"
    page.locator("#lightboxCloseBtn").click()
    at("13 / 13")
    # A vertical gesture over the same tiles must reach the chat scroller.
    ev("""() => {
        const chat=document.querySelector("#chatScroll"), album=document.querySelector(".gallery");
        chat.style.paddingBottom="1000px";
        album.scrollIntoView({block:"center"});
    }""")
    page.wait_for_timeout(180)
    before=ev('document.querySelector("#chatScroll").scrollTop')
    rail_top=rail.bounding_box()["y"]
    assert 0 < rail_top < 420, rail_top
    swipe(rail,vertical=True)
    assert ev('document.querySelector("#chatScroll").scrollTop')>before+40
    at("13 / 13")
    ev('document.querySelector("#chatScroll").style.paddingBottom=""')
    assert not errors,errors[:2]
    # The pager follows 16:9 slide thumbnails, including on the third page.
    ev("fixture.grow(12)")
    at("9–12 / 12")
    gallery.locator("[data-gallery-page='0']").click()
    at("1–4 / 12")
    rail.scroll_into_view_if_needed()
    gaps=[]
    for n in range(3):
        if n:
            swipe(rail)
            at(f"{n*4+1}–{n*4+4} / 12")
        wait("""n=>[...document.querySelectorAll("#chatStream .gallery-page")[n].querySelectorAll("img")]
            .every(img=>img.naturalWidth>0)""",arg=n)
        gap=gallery.evaluate("""(g,n)=>{
            const bottom=Math.max(...[...g.querySelectorAll(".gallery-page")[n].querySelectorAll("img")]
                .map(img=>img.getBoundingClientRect().bottom));
            return g.querySelector(".gallery-range").getBoundingClientRect().top-bottom;
        }""",n)
        assert 0<=gap<=13,gap
        gaps.append(round(gap,1))
        if not n: shot("页码间距")
    print("pager gaps",width,gaps,flush=True)
    # 11-image batch (4 + 4 + 3 wide-first) must keep page 1 bottom gap tight instead of inheriting page 3 height.
    ev("fixture.grow(11)")
    at("9–11 / 11")
    gallery.locator("[data-gallery-page='0']").click()
    at("1–4 / 11")
    page.wait_for_timeout(240)
    p0_gap = gallery.evaluate("""g => {
        const bottom = Math.max(...[...g.querySelectorAll(".gallery-page")[0].querySelectorAll("img")].map(i => i.getBoundingClientRect().bottom));
        return g.querySelector(".gallery-range").getBoundingClientRect().top - bottom;
    }""")
    assert 0 <= p0_gap <= 14, p0_gap
    # Long timelines must not build hidden rows or re-open other steps
    # with the same title. Exercise paging and a second result boundary.
    page.locator("#backBtn").click()
    page.locator("#homeView").wait_for(state="visible")
    ev("""() => {
        const second=fixture.threads[1];
        const body=Array.from({length:70},(_,i)=>({
            id:"task"+i,type:"mcpToolCall",server:second.provider,tool:"read_file",
            status:i===58?"failed":"completed",arguments:{AbsolutePath:"C:/workspace/study.md"},
            result:{content:[{type:"text",text:"mock "+i}]}
        }));
        const pair=n=>({id:"pair"+n,type:"imageView",path:"C:/workspace/valley-study-"+n+".png"});
        const note={id:"note",type:"reasoning",content:["核对画面。".repeat(50)]};
        second.turns=[{id:"long",status:"completed",items:[
            {id:"prompt",type:"userMessage",content:[{type:"text",text:"检查长任务"}]},...body,pair(1),pair(2),
            note,pair(2),pair(3),pair(4),
            {id:"done",type:"agentMessage",phase:"final_answer",text:"已输出两组预览。"}
        ]}];
    }""")
    page.locator(f'[data-open-thread="{provider}:b:sample"]').first.click()
    wait('document.querySelector("#chatStream")?.innerText.includes("已输出两组预览")')
    # The final text can arrive before the thumbnail resources have a layout.
    wait("""() => {
      const batch = [...document.querySelectorAll("#chatStream .is-trace-surface.is-grid")];
      return batch.length === 2 && batch.every(group =>
        group.getBoundingClientRect().height > 0 && [...group.querySelectorAll("img")].every(img => img.naturalWidth > 0));
    }""")
    assert page.locator("#chatStream .is-trace-surface.is-grid:visible").count()==2
    assert page.locator("#chatStream .is-trace-surface img").count()==4
    assert "生成了 3 张图片" not in page.inner_text("#chatStream")
    assert page.locator("#chatStream .cc-tl-node").count()==0
    assert page.locator("#chatStream > .cc-trace-group > summary .is-fail").count()==1
    long_group=page.locator("#chatStream > .cc-trace-group").first
    long_group.locator(":scope > summary").click()
    wait('document.querySelectorAll("#chatStream .cc-tl-node").length===32')
    long_group.locator(".cc-step-item > summary").first.click()
    long_group.locator("[data-more-activity]").click()
    assert long_group.locator(".cc-tl-node").count()==64
    assert long_group.locator(".cc-step-item[open]").count()==1
    long_group.locator("[data-more-activity]").click()
    assert long_group.locator(".cc-tl-node").count()==72
    assert long_group.locator(".cc-step-item[open]").count()==1
    assert not long_group.locator("[data-more-activity]").count()
    # Stay at the current reading position when a new image appears.
    ev("document.querySelector('#chatScroll').scrollTop=260")
    page.wait_for_timeout(110)
    anchor=ev("document.querySelector('#chatScroll').scrollTop")
    assert anchor>150
    ev("""() => {
      const t=fixture.threads[1];t.live=true;fixture.running=true;
      t.turns.push({id:"photo-turn",status:"inProgress",items:[{type:"imageView",id:"more",path:"C:/workspace/valley-study-5.png"}]});
      const data=t.provider==="codex"
        ? {type:"codex_notification",method:"item/completed",params:{turnId:"photo-turn",item:t.turns[1].items[0]}}
        : {type:"acp_tool_update",update:{title:"generate_image",status:"completed"}};
      fixture.source.fire("provider_event",{...data,provider:t.provider,threadId:t.id});
    }""")
    wait('document.querySelectorAll("#chatStream .is-trace-surface").length===3')
    page.wait_for_timeout(180)
    drift=abs(ev("document.querySelector('#chatScroll').scrollTop")-anchor)
    assert drift<5,drift
    assert not errors and not ev("fixture.errors.length"), errors[:2]
    print(json.dumps(dict(provider=provider,width=width,relay=bool(prefix),paired=True,album=13,expanded=6,longTimeline=72,liveMs=appeared,scrollDrift=drift,ok=True)),flush=True)

def check_queue_touch(page, errors, width, prefix):
    ev, wait = page.evaluate, page.wait_for_function
    ev("""() => {
      const f=fixture, thread=f.threads[0];
      f.running=thread.live=f.queueTest=true;
      f.fail={code:"thread_busy",status:409,message:"当前会话正由本地 Codex 客户端执行，控制端无法直接引导插话"};
      thread.turns=[{id:"active",status:"inProgress",items:[]}];
      f.source.fire("provider_event",{type:"codex_notification",provider:"codex",threadId:thread.id,
        method:"turn/started",params:{turn:thread.turns[0]}});
      f.pushQueue=()=>f.source.fire("queued_turn_event",{threadId:thread.id,queuedTurns:f.queue,eventType:"queued"});
    }""")
    page.fill("#promptInput","还有多久")
    page.locator("#sendBtn").tap()
    cancel=page.locator('[data-cancel-queue="queued"]')
    other=page.locator('[data-cancel-queue="other"]')
    cancel.wait_for()
    assert ev("fixture.last.steer && fixture.last.expectedTurnId==='active' && fixture.last.allowInterruptOnSteerFallback===false")
    assert "还有多久" in page.inner_text("#queuedStrip")
    wait("/其他客户端|占用/.test(document.querySelector('#toast').innerText)")
    assert ev("""() => {
      const a=document.querySelector("#toast").getBoundingClientRect();
      const b=document.querySelector("#queuedStrip").getBoundingClientRect();
      return a.height>0 && (a.bottom<=b.top || b.bottom<=a.top);
    }"""), "queue explanation covers the cancel target"
    wait("typeof fixture.releaseQueueRead==='function'")

    def check_locked(button):
        assert button.evaluate("el=>el.disabled && el.innerText.includes('取消中')"), "pending cancel should stay locked"

    def tap_cancel(button):
        assert button.bounding_box()["height"]>=40
        button.tap()
        check_locked(button)
        wait("typeof fixture.finishCancel==='function'")

    tap_cancel(cancel)
    # Another device queues a second message before the first cancellation
    # returns. The response was prepared before this new item existed.
    ev("""fixture.queue.push({id:"other",text:"保留下一条",source:"control",canCancel:true});
          fixture.staleQueue=fixture.queue.slice();
          fixture.pushQueue()""")
    other.wait_for()
    check_locked(cancel)
    assert other.is_enabled()
    ev("fixture.finishCancel('success')")
    wait("document.querySelector('#toast').innerText.includes('已取消排队')")
    assert not cancel.count() and other.is_visible()
    # Release a thread read which captured the queue before the cancellation.
    ev("fixture.releaseQueueRead()")
    ev("() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))")
    assert not cancel.count() and other.is_visible() and other.is_enabled()
    ev("""fixture.source.fire("queued_turn_event",{threadId:fixture.threads[0].id,
          queuedTurns:fixture.staleQueue,eventType:"queued"})""")
    assert not cancel.count() and other.is_visible() and other.is_enabled()

    tap_cancel(other)
    ev("fixture.finishCancel('offline')")
    wait("/仍在排队|未确认取消/.test(document.querySelector('#toast').innerText)")
    assert other.is_enabled() and "已取消排队" not in page.inner_text("#toast")
    tap_cancel(other)
    ev("fixture.finishCancel('started')")
    wait("document.querySelector('#toast').innerText.includes('已开始发送或已移出队列')")
    assert "已取消排队" not in page.inner_text("#toast")
    assert ev("fixture.requests.filter(x=>x.route==='/api/thread/queue/cancel').map(x=>x.id)") == ["queued","other","other"]
    assert ev("fixture.requests.filter(x=>x.route==='/api/thread/queue' && x.text).map(x=>x.text)") == ["还有多久"]
    assert ev("fixture.requests.filter(x=>x.route==='/api/turn').length===1 && !fixture.errors.length")
    assert not errors, errors[:2]
    print(json.dumps({"queueTouch":True,"width":width,"relay":bool(prefix),"ok":True}),flush=True)


def check(browser, prefix, width, dark, provider=None, queue=False):
    height = {320:640, 371:768, 430:932}.get(width, 855) if args.dusk or args.focus else 855
    ctx = browser.new_context(viewport={"width":width,"height":height}, is_mobile=True, has_touch=True,
                              device_scale_factor=2 if (provider or args.dusk or args.focus) and args.screens else 1,
                              color_scheme="dark" if dark else "light", service_workers="block")
    page = ctx.new_page()
    page.set_default_timeout(5500)
    errors = []
    page.on("pageerror", lambda e: errors.append((e.stack or str(e))[:450]))
    def respond(route):
        url = urlsplit(route.request.url)
        if url.hostname != "cantor.invalid" or not url.path.startswith(prefix + "/"):
            errors.append("unexpected asset outside chosen instance: " + url.path[:80])
            return route.abort()
        name = unquote(url.path[len(prefix)+1:])
        if provider and name=="api/thread/file":
            return route.fulfill(status=200,body=b"",content_type="video/mp4")
        if (provider or args.dusk or args.focus) and name=="api/thread/image":
            if "recover-" in url.query:
                if "retry=" not in url.query:
                    return route.fulfill(status=502, body="temporary")
                if "retry=1" in url.query:
                    return route.fulfill(status=200, body=b"truncated", content_type="image/jpeg")
                assert "retry=2" in url.query and "w=360" in url.query
                return route.fulfill(status=200,body=gallery_sample(True),content_type="image/svg+xml")
            sizes={"wide":(640,360),"desktop":(640,400),"tall":(210,555),"portrait":(360,500),"a4":(600,848),"phone":(390,855)}
            size=next((dims for k,dims in sizes.items() if f"-{k}.png" in url.query),None)
            if size:
                w,h=size
                body=gallery_sample("-0-" in url.query).replace('width="360" height="288"',
                    f'width="{w}" height="{h}" preserveAspectRatio="xMidYMid slice"')
                return route.fulfill(status=200,body=body,content_type="image/svg+xml")
            if "phone-preview-" in url.query:
                return route.fulfill(status=200,body=gallery_sample(True).replace('width="360" height="288"', 'width="390" height="855"'),content_type="image/svg+xml")
            frame=next((n for n in range(1,14) if f"series-{n}.png" in url.query),0)
            body=gallery_sample("study-1" in url.query,frame)
            if frame:
                body=body.replace('viewBox="0 0 360 288" width="360" height="288"', 'viewBox="0 30 360 202.5" width="640" height="360"')
            return route.fulfill(status=200,body=body,content_type="image/svg+xml")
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
    start=bootstrap.replace("codex",provider) if provider else bootstrap
    if provider:
        start=start.replace("Cantor 额度与会话切换验证","山谷晨雾 · 光线对照")
        if provider=="antigravity":
            start=start.replace("GPT 模拟 ","Gemini 模拟 ")
        elif provider=="deepseek":
            start=start.replace("GPT 模拟 ","DeepSeek 模拟 ")
    if args.dusk or args.weak_network:
        from mobile_dusk_checks import dusk_fixture, check_dusk
        start += dusk_fixture
        if args.weak_network:
            from mobile_weak_checks import weak_fixture, check_weak
            start += weak_fixture
        if width in (320,430):
            # Exercise the ArkWeb fallback independently of the installed Chrome.
            start += """
            const originalSupports=CSS.supports.bind(CSS);
            CSS.supports=(...args)=>args[0]==="field-sizing" ? false : originalSupports(...args);
            document.addEventListener("DOMContentLoaded", () => {
              for(const el of document.querySelectorAll(".composer-input")) el.style.fieldSizing="fixed";
            });
            """
    if args.focus:
        from mobile_focus_checks import focus_fixture, check_focus
        start += focus_fixture
        if args.team:
            from mobile_graphite_checks import check_solo_workbench as check_team
    page.add_init_script(start)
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
        if args.team:
            check_team(page, width, dark, prefix, errors, args.screens)
            return
        if args.focus:
            check_focus(page, width, dark, prefix, errors, args.screens)
            return
        if args.weak_network:
            check_weak(page, prefix, errors, args.screens)
            return
        if args.motion:
            from mobile_motion_checks import check_motion
            check_motion(page, width, prefix, errors)
            return
        if args.camera:
            from mobile_camera_checks import check_camera
            check_camera(page, width, prefix, errors, args.screens)
            return
        if args.launch:
            from mobile_launch_checks import check_launch
            check_launch(page, width, prefix, errors, args.screens)
            return
        if args.graphite:
            from mobile_graphite_checks import check_graphite
            check_graphite(page,width,dark,prefix,errors,args.screens)
            return
        if args.dusk:
            check_dusk(page, width, dark, prefix, errors, args.screens if width in (390,360) else None)
            return
        if provider:
            check_gallery_edges(page,provider,width)
            page.locator("#backBtn").click()
            page.locator("#homeView").wait_for(state="visible")
            page.goto("https://cantor.invalid"+prefix+"/m")
            check_gallery(page,prefix,provider,width,errors)
            page.locator("#backBtn").click()
            page.locator("#homeView").wait_for(state="visible")
            page.goto("https://cantor.invalid"+prefix+"/m")
            check_portrait_reply(page,provider,width)
            page.locator("#backBtn").click()
            page.locator("#homeView").wait_for(state="visible")
            page.goto("https://cantor.invalid"+prefix+"/m")
            check_portrait_strip(page,provider,width)
            assert not errors,errors[:2]
            return
        open_chat()
        if queue:
            check_queue_touch(page,errors,width,prefix)
            return
        click("#chatQuotaBtn")
        page.wait_for_selector("#quotaCardsRoot .quota-card")
        card=page.locator("#quotaCardsRoot .quota-card").first.inner_text()
        assert "98%" in card and "84%" in card and "耗尽" not in card, card
        if args.screens:
            page.wait_for_timeout(350)
            page.screenshot(path=str(args.screens / ("Cantor_Team额度_模拟回归_v9_"+str(width)+".png")))
        click("#closeQuotaSheetBtn")
        page.fill("#promptInput","A 留在原会话")
        # Upload can start during file selection. Hold the actual transport,
        # independent of machine speed, until after the user switches threads.
        ev('() => { fixture.uploadGate=new Promise(done => fixture.releaseUpload=done); }')
        page.set_input_files("#chatAttachInput",{"name":"样例.txt","mimeType":"text/plain","buffer":b"hello"})
        wait('!document.querySelector("#chatAttachStrip").hidden')
        wait('fixture.requests.some(r=>r.route==="/api/thread/upload")')
        click("#sendBtn")
        back()
        open_chat("b")
        assert page.input_value("#promptInput") == ""
        assert page.is_hidden("#chatAttachStrip")
        page.fill("#promptInput","B")
        ev('fixture.releaseUpload();fixture.uploadGate=null')
        wait('document.querySelector("#toast:not([hidden])")?.textContent.includes("未发送")')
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
            {type:"agentMessage",phase:"final_answer",id:"i2",text:"可以。点开操作摘要就能查看每一步的记录。"}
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
        assert not any(s in page.inner_text("#chatScroll") for s in ("条更新","最新进度","进度更新","此前进度"))
        page.locator("#toast").wait_for(state="hidden")
        if args.screens:
            page.screenshot(path=str(args.screens / ("Cantor_运行进度_模拟回归_v9_"+str(width)+".png")))
        assert count("/api/thread/turn")==0
        click(".progress-log > summary")
        wait('document.querySelector(".progress-log").innerText.includes("正在核对所选")')
        if args.screens:
            page.screenshot(path=str(args.screens / ("Cantor_展开进度_模拟回归_v9_"+str(width)+".png")))
        wait('document.querySelector("[data-trace-key]").textContent.includes("sample-31")')
        assert count("/api/thread/turn")==1
        click("[data-load-steps]")
        wait('document.querySelector("[data-trace-key]").textContent.includes("sample-34")')
        assert count("/api/thread/turn")==2
        click(".progress-log > summary")
        click(".progress-log > summary")
        wait('document.querySelector("[data-trace-key]").textContent.includes("sample-34")')
        assert count("/api/thread/turn")==2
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
        ev("""() => {
          const before=document.querySelector(".queued-review summary");
          fixture.source.fire("queued_turn_event",{threadId:fixture.threads[0].id,queuedTurns:fixture.queue,eventType:"retry_blocked"});
          if (!before || before!==document.querySelector(".queued-review summary")) throw Error("queue target replaced");
        }""")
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
        click("#wxOptions summary")
        click('[data-wx-selection="record"]')
        click("#wxCaptureTransferBtn")
        wait("document.querySelector('#wxRawTextInput').value==='合成记录'")
        assert count("/api/wechat/capture")==1
        assert ev("fixture.requests.find(r=>r.route==='/api/wechat/capture').selection==='record'")
        assert "项目组的聊天记录" in page.inner_text("#wxCaptureStatus")
        if args.screens:
            page.screenshot(path=str(args.screens / f"Cantor_微信合并记录_{width}_v5.png"))
        for result in ({"ok":False,"text":"错误回填","warning":"抓取不完整"},
                       {"isMergedRecord":False,"text":"其他聊天区"},
                       {"text":"截断的记录","incomplete":True},
                       {"text":"另一台设备","captureRequestId":"mismatch"}):
            ev("x=>fixture.wxFailure=x",result)
            if not ev("document.querySelector('#wxOptions').open"):
                click("#wxOptions summary")
            page.fill("#wxTargetKeyword", "项目组")
            click("#wxCaptureTransferBtn")
            wait("document.querySelector('#wxCaptureTransferBtn').disabled===false")
            assert page.input_value("#wxRawTextInput")=="合成记录"
            assert "失败" in page.inner_text("#wxCaptureStatus")
            assert ev("fixture.wxBeforeFailure")== "52%"
            assert page.locator("#wxProgressWrap").is_hidden()
        assert ev("fixture.requests.filter(r=>r.route==='/api/wechat/capture').at(-1).targetKeyword==='项目组'")
        ev("fixture.wxFailure=null")
        page.fill("#wxTargetKeyword", "")
        click('[data-wx-selection="latest"]')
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
        assert count("/api/wechat/capture")==6
        assert ev("fixture.requests.filter(r=>r.route==='/api/wechat/capture').at(-1).selection==='latest'")
        click("#closeWechatImportBtn")
        ev("""fixture.history=true; fixture.running=false;fixture.threads[1].turns=Array.from({length:18},(_,i)=>({
          id:"late-"+i,status:"completed",items:[{type:"agentMessage",phase:"final_answer",id:"msg-"+i,text:"本页消息 "+i+" 保持阅读位置。"}]}));""")
        open_chat("b")
        history = page.get_by_role("button", name="查看更早消息", exact=True)
        history.wait_for(state="visible")
        assert history.evaluate("""el => {
            const left = getComputedStyle(el, '::before'), right = getComputedStyle(el, '::after');
            return el.clientHeight >= 44 && el.scrollWidth <= el.clientWidth
                && left.maskImage !== 'none' && left.maskImage === right.maskImage
                && parseFloat(left.width) >= 32 && Math.abs(parseFloat(left.width) - parseFloat(right.width)) < 1;
        }""")
        history.tap(position={"x":12, "y":22})
        wait("fixture.historyRequests===1")
        assert page.get_by_role("button", name="正在加载…", exact=True).is_disabled()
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
        screensizes = [("",390,True),("/i/line-02",360,False)]
        if args.dusk or args.focus:
            screensizes.extend([("",320,False),("/i/line-02",430,True)])
        if args.focus:
            screensizes.append(("/i/phone",371,True))
        for settings in screensizes:
            if args.dusk or args.weak_network or args.focus:
                check(browser,*settings)
                continue
            if not args.gallery_only:
                check(browser,*settings,queue=True)
                if args.queue_only:
                    continue
                check(browser,*settings)
            for provider in ("codex","antigravity","deepseek"):
                check(browser,*settings,provider=provider)
    finally: browser.close()
