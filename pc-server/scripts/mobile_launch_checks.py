"""Exercise real mobile navigation against the local, in-memory browser fixture."""


def check_launch(page, width, prefix, errors, screens):
    q, ev, wait = page.locator, page.evaluate, page.wait_for_function
    q(".workspace-group .thread-entry").first.wait_for()
    ev("""() => {
      const send = window.fetch;
      const f = fixture;
      f.starts = [];
      f.probes = [];
      f.historyGate = new Promise(resolve => f.releaseHistory = resolve);
      window.fetch = async (path, options = {}) => {
        const url = new URL(path, location.href);
        if (url.pathname === f.base + "/api/thread" && url.searchParams.get("id") === "antigravity:900")
          await f.historyGate;
        if (path === f.base + "/api/thread/new") {
          const body = JSON.parse(options.body);
          f.starts.push({...body, signal: options.signal});
          if (f.offline) throw new TypeError("simulated offline");
          return new Promise(done => f.returnOriginal = () => done(Response.json({threadId:"codex:a:late"})));
        }
        if (path === f.base + "/api/delivery/status") {
          const body = JSON.parse(options.body);
          const start = f.starts.at(-1);
          if (!start || Object.keys(body).length !== 1 || body.clientRequestId !== start.clientRequestId)
            f.errors.push("wrong receipt");
          f.probes.push(body);
          if (f.offline) throw new TypeError("simulated offline");
          if (f.outcome !== "accepted") return Response.json({state:f.outcome});
          const id = "codex:a:recovered-" + f.starts.length;
          const turn = {id:"first",status:"completed",items:[
            {type:"userMessage",id:"hello",content:[{type:"text",text:start.text}]},
            {type:"agentMessage",id:"reply",phase:"final_answer",text:"已收到新会话"}
          ]};
          f.threads.push({...f.threads[0],id,name:"回执确认的新会话",turns:[turn]});
          return Response.json({state:"accepted",result:{threadId:id,turn:{id:turn.id}}});
        }
        return send(path, options);
      };
    }""")

    def check_particles(container, moving=True):
        canvas = q(container + " canvas.mobius-dot-canvas")
        canvas.wait_for()
        assert not q(container + " .cc-satin").count()
        assert canvas.evaluate("""async (el, moving) => {
          const pixels = el.getContext('2d').getImageData(0,0,el.width,el.height).data;
          const before = el.toDataURL();
          await new Promise(resolve => setTimeout(resolve,180));
          return el.isConnected && el.clientWidth === el.clientHeight && pixels.some(v => v > 0) &&
            (before !== el.toDataURL()) === moving;
        }""", moving)

    # Delay only the first history read. List updates must not stop a chat loader.
    row = q('[data-open-thread="antigravity:900"]').first
    row.tap()
    q(".history-sync").wait_for()
    ev("""() => {
      fixture.listReads = () => fixture.requests.filter(r => r.route === "/api/threads").length;
      fixture.readsBefore = fixture.listReads();
      fixture.source.fire("thread_list_changed", {});
    }""")
    wait("fixture.listReads() > fixture.readsBefore")
    check_particles(".history-sync")
    if screens:
        page.screenshot(path=str(screens / f"history-{width}.png"))
    page.emulate_media(reduced_motion="reduce")
    wait("document.documentElement.dataset.motion==='reduce'")
    check_particles(".history-sync", moving=False)
    page.emulate_media(reduced_motion="no-preference")
    wait("document.documentElement.dataset.motion==='normal'")
    check_particles(".history-sync")
    ev("fixture.releaseHistory()")
    q("#chatStream .msg-user").first.wait_for()
    assert not q(".history-sync").count()
    q("#backBtn").tap()
    row.tap()
    q("#chatView").wait_for()
    assert not q(".history-sync").count()
    q("#backBtn").tap()
    q("#homeView").wait_for()

    def submit(text, outcome):
        ev("state => fixture.outcome = state", outcome)
        q("#newPromptInput").fill(text)
        ev("submitNewTaskBtn.click(); submitNewTaskBtn.click()")
        q("#newLaunch").wait_for()
        assert q("#chatView").is_visible() and q("#promptInput").is_editable()
        assert not q("#newSheetBackdrop").is_visible() and q("#sendBtn").is_disabled()
        assert q("#chatStream .msg-user").count()==1
        assert q("#chatStream .msg-user-text").inner_text()==text

    q("#newTaskFab").tap()
    submit("请将示例项目的说明整理成一份检查清单。", "pending")
    wait("launchStatus.innerText.includes('正在启动')")
    check_particles("#newLaunch")
    q("#promptInput").fill("保留这句补充")
    ev("""() => {
      fixture.editor=promptInput;
      promptInput.setSelectionRange(2,4);
      fixture.y=document.querySelector('#chatStream .msg-user').getBoundingClientRect().y;
    }""")
    assert ev("!window.LoomaCanSwitchLine(true) && fixture.starts.length===1")
    assert ev("newLaunch.getBoundingClientRect().bottom<=innerHeight && newLaunch.scrollWidth<=newLaunch.clientWidth+1")
    assert ev("!fixture.requests.some(r=>r.route==='/api/turn')")
    if screens:
        page.screenshot(path=str(screens / f"launch-{width}.png"))
    ev("fixture.outcome='accepted'")
    q("#chatView").wait_for()
    wait("document.querySelector('#chatStream').innerText.includes('已收到新会话')")
    assert not q("#chatView .mobius-dot-canvas:visible").count()
    assert ev("new URL(location.href).searchParams.get('thread')==='codex:a:recovered-1'")
    assert ev("fixture.starts[0].signal.aborted && fixture.probes.length===2")
    assert q("#chatStream .msg-user").count() == 1
    assert q("#promptInput").input_value()=="保留这句补充"
    assert ev("""fixture.editor===promptInput && promptInput.selectionStart===2 &&
        promptInput.selectionEnd===4 && Math.abs(document.querySelector('#chatStream .msg-user').getBoundingClientRect().y-fixture.y)<1""")
    assert not ev("fixture.requests.some(r=>r.route==='/api/turn')")
    ev("fixture.returnOriginal()")
    q("#backBtn").tap()
    q("#homeView").wait_for()
    q("#newTaskFab").tap()
    assert q("#newPromptInput").input_value() == ""
    submit("返回列表后不应抢走界面", "missing")
    wait("launchStatus.innerText.includes('等待确认')")
    assert "已收到" not in q("#launchStatus").inner_text()
    q("#promptInput").fill("在后台等待时也要保留")
    q("#backBtn").tap()
    q("#returnToOpening").wait_for()
    ev("fixture.outcome='accepted'")
    wait("fixture.starts[1].signal.aborted && !submitNewTaskBtn.disabled")
    q('[data-open-thread="codex:a:recovered-2"]').first.wait_for()
    assert q("#homeView").is_visible() and not q("#chatView").is_visible()
    assert not q("#returnToOpening").is_visible()
    q('[data-open-thread="codex:a:recovered-2"]').first.tap()
    q("#chatView").wait_for()
    assert q("#promptInput").input_value()=="在后台等待时也要保留"
    q("#backBtn").tap()
    q("#homeView").wait_for()
    q("#newTaskFab").tap()
    submit("保留拒绝的草稿", "rejected")
    q("#promptInput").fill("另存一份的补充")
    wait("!submitNewTaskBtn.disabled")
    assert q("#openingNoteBox").is_visible() and q("#openingNote").input_value()=="另存一份的补充"
    q("#openingNoteBox summary").tap()
    q("#openingNote").fill("")
    assert q("#newPromptInput").input_value() == "保留拒绝的草稿"
    assert not q("#newLaunch").is_visible()
    assert ev("fixture.starts.length===3 && !fixture.requests.some(r=>r.route==='/api/turn')")
    ev("fixture.offline=true")
    submit("断网时保留这份草稿", "missing")
    wait("!submitNewTaskBtn.disabled")
    assert q("#newPromptInput").input_value() == "断网时保留这份草稿"
    assert q("#launchWarning").is_visible() and not q("#launchAgain").is_visible()
    q("#submitNewTaskBtn").tap()
    q("#launchAgain").wait_for()
    assert ev("fixture.starts.length===4 && !window.LoomaCanSwitchLine(true)")
    assert ev("launchWarning.scrollWidth<=launchWarning.clientWidth+1")
    assert ev("toast.hidden || toast.getBoundingClientRect().bottom <= launchWarning.getBoundingClientRect().top")
    assert ev("""() => {
      const b = launchAgain.getBoundingClientRect();
      return document.elementFromPoint(b.x + b.width/2, b.y + b.height/2) === launchAgain;
    }""")
    if screens:
        page.screenshot(path=str(screens / f"launch-unknown-{width}.png"))
    ev("fixture.offline=false;fixture.outcome='pending'")
    q("#submitNewTaskBtn").tap()
    wait("launchMessage.innerText.includes('电脑已收到')")
    assert not q("#launchAgain").is_visible()
    ev("fixture.outcome='accepted';fixture.source.fire('ready',{bootId:'fake'})")
    wait("launchWarning.hidden && !newPromptInput.value")
    q("#chatView").wait_for()
    assert ev("new URL(location.href).searchParams.get('thread')==='codex:a:recovered-4'")
    assert ev("fixture.starts.length===4")
    q("#backBtn").tap()
    q("#newTaskFab").tap()
    ev("fixture.offline=true")
    submit("上一条发送内容", "missing")
    wait("!submitNewTaskBtn.disabled")
    q("#newPromptInput").fill("一份完全不同的新草稿")
    ev("fixture.offline=false;fixture.outcome='accepted';fixture.source.fire('ready',{bootId:'fake'})")
    wait("fixture.threads.some(t=>t.id==='codex:a:recovered-5')")
    page.wait_for_timeout(220)
    assert q("#newPromptInput").input_value() == "一份完全不同的新草稿"
    assert q("#newSheetBackdrop").is_visible() and ev("fixture.starts.length===5")
    if width in (390, 360):
        # Explicitly starting a second copy is different from a receipt check.
        ev("fixture.offline=true")
        submit("用户明确要求再次新建的内容", "missing")
        wait("!submitNewTaskBtn.disabled")
        q("#submitNewTaskBtn").tap()
        q("#launchAgain").wait_for()
        assert ev("fixture.starts.length===6")
        ev("fixture.offline=false; fixture.outcome='accepted'; launchAgain.click(); launchAgain.click()")
        q("#chatView:not(.is-opening)").wait_for()
        assert ev("fixture.starts.length===7 && fixture.starts[5].clientRequestId !== fixture.starts[6].clientRequestId")
        assert ev("new URL(location.href).searchParams.get('thread')==='codex:a:recovered-7'")
    assert not ev("fixture.errors"), ev("fixture.errors")
    assert not errors, errors
    print("PASS launch", width, "relay" if prefix else "direct", flush=True)
