"""Isolated Playwright exercise of the shipped HTML, selectors and storage."""
import json

def check_graphite(page, width, dark, prefix, errors, screens):
    q=page.locator
    ev=page.evaluate
    wait=page.wait_for_function
    def tap(selector):
        q(selector).first.tap(timeout=4300)
    def snap(which):
        if screens and width in (390,360):
            page.wait_for_timeout(320)
            page.screenshot(path=str(screens/f"graphite-{which}-{width}.png"))
    def setting(key):
        return ev("(k)=>JSON.parse(localStorage.getItem('cantor-motion-v1'))[k]",key)
    def open_panel():
        tap("#homeMenuBtn")
        tap("#themeBtn")
        q("#skinSheetBackdrop").wait_for()
    q('.workspace-group .thread-entry').first.wait_for()
    wait("document.getElementById('connDot').classList.contains('is-online')")
    assert ev("document.querySelectorAll('#skinAccentGrid button').length===24")
    assert ev("document.documentElement.scrollWidth<=innerWidth")
    assert not q(".cc-summary,#pendingCount,#activeCount,#activeShortcut,#pendingShortcut,#activeScrubber").count()
    assert q("#connectBtn #ccMark").is_visible()
    assert ev("document.querySelector('#ccMark').naturalWidth>0")
    assert not q("#homeView .cc-activity-bars,#homeView .cantor-orbit").count()
    assert q(".workspace-group .folder-state.is-waiting svg").count()==1
    assert q(".workspace-group .folder-state.is-running svg").count()==2
    assert q(".workspace-group .thread-pin svg").count()==3
    assert ev("""()=> [...document.querySelectorAll('.workspace-group .folder-state')].every(e=>
      e.title && !e.innerText.trim() && e.querySelector('svg path') && e.clientWidth>=15 && e.clientWidth<=19)""")
    # Most sessions need only the title. A real note is still visible.
    assert ev("""()=> [...document.querySelectorAll('.workspace-group .thread-entry')].every(row=>{
      const height=row.getBoundingClientRect().height;
      return height>=44 && height<=(row.querySelector('.thread-snippet')?60:48)
    })""")
    assert q('[data-open-thread="deepseek:2400"] .thread-snippet').inner_text()=="核对封面的色彩和字号"
    snap("home")
    def clean_home():
        assert not q("#homeFooter,#homeMore,#homeTop,#homeFocus,#homeResults,#focusNav,[data-do=board],[data-do=results]").count()
        assert q("#homeBar > button").count()==3
        assert q("#homeBar > button").evaluate_all("buttons=>buttons.map(b=>b.id)")==["homeSessions","newTaskFab","wechatImportBtn"]
        assert q("#homeSessions").inner_text().strip()=="会话"
        assert q("#wechatImportBtn").inner_text().strip()=="导入"
        assert ev("""() => {
          const plus = document.getElementById('newTaskFab').getBoundingClientRect();
          if(Math.abs(plus.left+plus.width/2-innerWidth/2)>.05 || plus.height<44) return false;
          const sections = [...document.querySelectorAll('#homeView .top-header, #homeBar')];
          return sections.every(section => {
            const rects = [...section.querySelectorAll('button')].filter(b=>b.offsetWidth).map(b=>b.getBoundingClientRect());
            return rects.every((r,i)=>r.left>=0 && r.right <= innerWidth && (!i || rects[i-1].right<=r.left+.1));
          })
        }""")
    clean_home()
    assert ev("Math.abs(threadListScroll.getBoundingClientRect().bottom - homeBar.getBoundingClientRect().top)<1")
    assert ev("""() => [...document.querySelectorAll('.workspace-group .thread-entry')].every(row=>{
      const group=row.closest('.workspace-group'), left=group.querySelector('[data-workspace]').getBoundingClientRect().left;
      const offset=row.getBoundingClientRect().left-left;
      return offset>=16 && offset<=25 && getComputedStyle(row.parentElement).borderLeftWidth==='1px';
    })""")
    assert not q("#homeView .cc-grain, #homeView .cc-strands").count()
    assert q("#cc-satin-window").count()==1
    assert q("#newLaunch canvas.mobius-dot-canvas").count()==1
    assert not q("#newLaunch .cc-satin").count()
    assert not q("#homeView .cantor-orbit, #chatView .cantor-orbit").count()
    assert q(".thread-row .cc-spin").count()==2
    assert ev("""async () => {
      const frame=()=>[...document.querySelectorAll('.thread-row .cc-spin')].map(c=>getComputedStyle(c).transform);
      const before=frame(), start=newTaskFab.getBoundingClientRect().x;
      await new Promise(resolve=>setTimeout(resolve,150));
      return frame().every((a,i)=>a!==before[i]) && start===newTaskFab.getBoundingClientRect().x;
    }""")
    tap('[data-filter="codex"]')
    tap("#searchBtn")
    q("#threadQuery").fill("山谷")
    tap("#homeSessions")
    assert not q("#homeSearch").is_visible()
    assert q('[data-filter="all"]').get_attribute("aria-selected")=="true"
    assert q("#threadQuery").input_value()==""
    tap("#homeMenuBtn")
    tap("#focusToggle")
    q("#focusBoard").wait_for()
    q("#focusFilters [data-tab=live]").wait_for()
    clean_home()
    assert not q('#teamPortal, [data-do^="tm-"], #focusFilters [data-tab=result]').count()
    tap("#homeSessions")
    q("#threadListScroll").wait_for()
    clean_home()
    tap("#focusClassic")
    q("#focusSwitch").wait_for(state='hidden')
    assert not ev("Object.keys(localStorage).some(k=>k.startsWith('cantor-focus-mode-v1:'))")
    q("#newTaskFab").wait_for()
    clean_home()
    open_panel()
    snap("colors")
    assert ev("""()=>{let el=document.getElementById('skinAccentGrid');return el.scrollWidth<=el.clientWidth+1&&
      [...el.querySelectorAll('button')].every(b=>b.clientWidth>=42 && b.clientHeight>=42)}""")
    for theme in ('dark','light'):
        tap(f"[data-skin-mode={theme}]")
        result=ev("""()=>{
          let grid=document.getElementById("skinAccentGrid"),checks=[];
          for(const button of grid.querySelectorAll("button")){
            button.click();
            let value=getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
            let stored=JSON.parse(localStorage.getItem("ar-skin-v1"));
            if(stored.accent!==button.dataset.skinAccent||button.getAttribute('aria-pressed')!=='true'||grid.querySelectorAll('[aria-pressed=true]').length!==1)throw Error("accent mismatch");
            checks.push(value)
          }
          return new Set(checks).size
        }""")
        assert result==24
    tap("[data-skin-mode=system]")
    q("#ccHex").fill("345")
    tap("#ccUseColor")
    assert q("#ccHex").get_attribute("aria-invalid")=="true"
    q("#ccHex").fill("#123abc")
    tap("#ccUseColor")
    assert ev("getComputedStyle(document.documentElement).getPropertyValue('--accent').toLowerCase()==='#123abc'")
    tap("[data-skin-accent=lagoon]")
    q("#ccSeason").select_option("3")
    assert setting("season")==3
    tap(".cc-shape-settings summary")
    q("[data-cc-next]").wait_for()
    assert q(".cc-glyphs canvas").count()==6
    for i in range(2,6):
        tap(f'[data-cc-include="{i}"]')
    assert setting("ids")==[0,1]
    snap("motions")
    assert ev("""()=>{const seen=[];for(let i=0;i<8;i++){document.querySelector('[data-cc-next]').click();seen.push(document.querySelector('[data-cc-view][aria-pressed=true]').dataset.ccView)}return seen.every((x,i)=>i===0||seen[i-1]!==x)}""")
    tap('[data-cc-include="1"]')
    tap('[data-cc-include="0"]')
    assert setting("ids")==[0]
    tap('[data-cc-include="1"]')
    tap("#closeSkinSheetBtn")
    page.reload()
    q('[data-open-thread="codex:b:sample"]').wait_for()
    assert ev("JSON.parse(localStorage.getItem('ar-skin-v1')).accent==='lagoon'")
    assert setting("ids")==[0,1] and setting("season")==3
    assert ev("getComputedStyle(document.documentElement).getPropertyValue('--accent')")==("#62D3DE" if dark else "#00747E")
    tap('[data-open-thread="codex:b:sample"]')
    q(".cc-working").wait_for()
    page.wait_for_timeout(360)
    badge=q("#chatStateBadge")
    assert badge.inner_text()=="运行中" and badge.locator(".cc-satin").count()==1
    assert ev("""async () => {
      const mark=document.querySelector('#chatStateBadge .cc-satin');
      const track=mark.querySelector('.cc-spin'), box=mark.getBoundingClientRect();
      const start=getComputedStyle(track).transform;
      await new Promise(resolve=>setTimeout(resolve,156));
      const end=mark.getBoundingClientRect(), run=track.getAnimations()[0];
      return mark.isConnected && start!==getComputedStyle(track).transform &&
        Math.abs(box.width-14)<.01 && Math.abs(box.height-14)<.01 &&
        Math.abs(box.x-end.x)<.01 && Math.abs(box.y-end.y)<.01 &&
        run?.startTime===0 && run.animationName==='cc-satin-turn'
    }""")
    # Check message flow, not merely the DOM nesting. A growing composer
    # must not push a short reply's activity row away from that reply.
    ev("""()=>{
      fixture.phaseLayout=()=>{
        const box=document.getElementById("liveTurnBox");
        const last=[...document.querySelectorAll("#chatStream > *,#liveTurnBox > :not(.live-working-slot)")].filter(el=>el.offsetHeight).at(-1);
        const pos=box.querySelector(".live-working-slot").getBoundingClientRect();
        return [pos.top,pos.top-last.getBoundingClientRect().bottom];
      };
      fixture.onlyOne=true;
      const slot=document.querySelector(".cantor-phase-slot");
      fixture.observe=new MutationObserver(()=>{fixture.onlyOne &&=slot.childElementCount===1});
      fixture.observe.observe(slot,{childList:true});
    }""")
    top,gap=ev("fixture.phaseLayout()")
    assert 0<=gap<=20,(top,gap)
    q("#promptInput").fill("保留草稿，扩大输入框。\n"*4)
    page.wait_for_timeout(120)
    next_top,next_gap=ev("fixture.phaseLayout()")
    assert abs(next_top-top)<1 and abs(gap-next_gap)<1
    q("#promptInput").fill("")
    q("#promptInput").blur()
    snap("running")
    assert ev("""()=> {
      const box=document.querySelector('#chatView .compose-card'), edge=box.querySelector('.micro-edge.snow');
      const rim=edge.getBoundingClientRect(), card=box.getBoundingClientRect();
      const text=box.querySelector('textarea'), start=text.getBoundingClientRect().top;
      const scroll=getComputedStyle(document.querySelector('#chatScroll'));
      return rim.width>0 && rim.width<77 && rim.height>0 && rim.height<19 &&
        rim.top>=card.top && rim.bottom<=start+parseFloat(getComputedStyle(text).paddingTop) &&
        !edge.querySelector('svg').getClientRects().length && edge.querySelector('i') &&
        (scroll.maskImage || scroll.webkitMaskImage).includes('linear-gradient') &&
        parseFloat(scroll.paddingBottom)>=parseFloat(scroll.getPropertyValue('--chat-tail'));
    }""")
    ev("""()=>{fixture.canvas=document.querySelector('.agent-cube-canvas');fixture.startShape=fixture.canvas.dataset.shape;
       fixture.bounds=()=>[...document.querySelectorAll('.cc-engine,.cantor-phase-slot,.agent-working-elapsed')].map(el=>{const r=el.getBoundingClientRect();return [r.x,r.width]});
       fixture.startBounds=fixture.bounds()}""")
    assert ev("['0','1'].includes(fixture.startShape)")
    for what in ("reasoning","commandExecution","reasoning"):
        ev("""kind=>fixture.source.fire('provider_event',{type:'codex_notification',provider:'codex',threadId:'codex:b:sample',method:'item/started',params:{item:{type:kind,id:'graphite-probe',command:'echo ok'}}})""",what)
        page.wait_for_timeout(180)
    page.wait_for_timeout(460)
    assert ev("fixture.onlyOne && !document.querySelector('.cantor-phase-old')")
    ev("fixture.observe.disconnect()")
    assert ev("""fixture.canvas===document.querySelector('.agent-cube-canvas')&&fixture.startShape===fixture.canvas.dataset.shape&&JSON.stringify(fixture.bounds())===JSON.stringify(fixture.startBounds)""")
    q("#promptInput").fill("保留这条草稿")
    page.wait_for_timeout(280)
    assert ev("getComputedStyle(document.querySelector('#chatView .micro-edge')).opacity==='0'")
    tap('#liveTurnBox .cc-working')
    q("#skinSheetBackdrop .cc-shape-settings[open]").wait_for()
    q("#ccSeason").select_option("7")
    tap("#ccReduce")
    assert not q("#chatView .micro-edge").count()
    tap("#skinBack")
    page.wait_for_timeout(220)
    assert not ev("document.querySelector('#chatStateBadge .cc-spin').getAnimations().length")
    assert q("#promptInput").input_value()=="保留这条草稿"
    assert ev("""async()=>{const c=document.querySelector('.agent-cube-canvas'),before=c.toDataURL();await new Promise(done=>setTimeout(done,190));return c.isConnected&&before===c.toDataURL()}""")
    tap("#backBtn")
    q("#homeView").wait_for()
    tap("#newTaskFab")
    q("#newPromptInput").fill("请帮我检查一下登录后页面白屏的问题")
    wait("document.getElementById('ccNewTitle').textContent.includes('登录白屏排查')")
    snap("naming")
    assert not errors,errors
    assert not ev("fixture.errors"),ev("fixture.errors")
    assert not ev("fixture.requests.some(x=>['/api/turn','/api/thread/new','/api/thread/name','/api/focus/teams'].includes(x.route))")
    print(json.dumps({"graphite":True,"palette":24,"width":width,"relay":bool(prefix),"ok":True}),flush=True)

def check_solo_workbench(page,width,dark,prefix,errors,screens):
    page.locator("#homeMenuBtn").click()
    page.locator("#focusToggle").click()
    page.locator("#focusBoard").wait_for()
    page.locator("#focusRows article").first.wait_for()
    assert not page.locator('#teamPortal, [data-do^="tm-"], .crew-welcome').count()
    assert not page.evaluate("""performance.getEntriesByType("resource").some(r=>/mobile-(team|crew)/.test(r.name))""")
    assert not page.evaluate("fixture.requests.some(x=>x.route==='/api/focus/teams')")
    page.locator("#focusClassic").click()
    page.locator("#threadListRoot").wait_for()
    assert not errors,errors
    print("PASS single-user workspace",width,prefix or "direct",flush=True)
