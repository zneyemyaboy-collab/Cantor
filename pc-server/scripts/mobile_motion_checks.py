"""Real touch, route/history and reduced-motion checks against the offline fixture."""
import json


def check_motion(page, width, prefix, errors):
    ev, wait, loc = page.evaluate, page.wait_for_function, page.locator
    row = '[data-open-thread="codex:a:sample"]'
    loc(row).wait_for()
    wait("document.documentElement.hasAttribute('data-mobile-motion')")
    ev("""() => {
      window.active = selector => document.querySelector(selector).getAnimations()
        .filter(a => a.constructor.name === "Animation" && a.playState !== "finished");
      window.press = selector => document.querySelector(selector).click();
      window.settled = () => !document.querySelector("[data-motion-out],.filter-bar.sliding")
        && !document.getAnimations().some(a=>a.constructor.name==="Animation" && a.playState==="running");
    }""")
    wait("settled()")
    assert ev("document.body.scrollWidth<=innerWidth")
    # The indicator travels without shifting the filter buttons.
    assert ev("""() => {
      press('[data-filter="codex"]');
      return active('#filterInk').length===1 && active('#threadListRoot').length===1;
    }""")
    ev("""() => { press('[data-filter="deepseek"]'); press('[data-filter="all"]'); }""")
    wait("settled()")
    assert loc(row).is_visible()
    # Replacing workspace rows does not replay the whole view's animation.
    assert ev("""() => {
      press('[data-workspace]');
      press('[data-workspace]');
      return !active('#homeView').length && active('.workspace-group .group-card').length===1;
    }""")
    wait("settled()")
    assert ev("""() => {
      const list = document.querySelector('#threadListScroll');
      list.scrollTop = 60;
      window.homeY = list.scrollTop;
      press('[data-open-thread="codex:a:sample"]');
      return homeView.hidden && homeView.inert && !chatView.hidden && active('#chatView').length===1
        && history.state.view==='chat' && getComputedStyle(homeView).pointerEvents==='none';
    }""")
    wait("settled() && chatStream.querySelector('.msg-user') !== null")
    original = loc("#chatStream").inner_text()
    # Interrupt Back and immediately enter a different engine. A stale exit
    # callback must never erase or mix the two transcripts.
    ev("history.back()")
    wait("homeView.hidden===false")
    assert ev("Math.abs(document.querySelector('#threadListScroll').scrollTop-homeY)<2")
    ev("""press('[data-open-thread="antigravity:900"]')""")
    wait("settled() && chatStream.querySelector('.file-card') !== null")
    assert loc("#chatStream").inner_text() != original
    assert not ev("chatView.inert")
    ev("press('#backBtn')")
    wait("!homeView.hidden && settled()")
    assert ev("chatView.hidden && !chatView.inert && !chatStream.childElementCount")

    # Move from a menu to a page, then use Back before its entrance completes.
    ev("press('#homeMenuBtn')")
    wait("history.state.modal==='sheet'")
    ev("press('#quotaBtn')")
    wait("!quotaSheetBackdrop.hidden")
    assert ev("""() => {
      const panel = quotaSheetBackdrop.querySelector('.sheet-panel');
      return !actionBackdrop.hasAttribute('data-motion-out') && getComputedStyle(panel).opacity==='1'
             && quotaSheetBackdrop.getBoundingClientRect().x===0;
    }""")
    ev("history.back()")
    wait("!history.state.modal && quotaSheetBackdrop.hidden && settled()")
    ev("press('#notifyBtn')")
    wait("history.state.modal==='sheet'")
    ev("press('#noticeManage')")
    assert ev("!noticeSettings.hidden && active('#noticeSettings').length===1")
    ev("press('#openWebhook')")
    for name in ["noticeSettings", "noticeInbox", "homeView"]:
        ev("history.back()")
        wait(f"!{name}.hidden && settled()")
    assert ev("notifySheetBackdrop.hidden && !history.state.modal")
    assert ev("document.body.scrollWidth<=innerWidth")
    # Draw from the grip using a real touch pointer. A canceled/short drag
    # springs back, a long one closes and consumes just its own history entry.
    ev("press('#wechatImportBtn')")
    wait("history.state.modal==='sheet' && settled()")
    sheet = loc("#wechatImportBackdrop")
    field = loc("#wxRawTextInput")
    field.fill("试拖动，保留内容")
    field.blur()
    session = page.context.new_cdp_session(page)
    def drag(amount, end="touchEnd"):
        box = sheet.locator(".sheet-handle").bounding_box()
        point = {"x": box["x"]+box["width"]/2, "y": box["y"]+2}
        def touch(phase):
            session.send("Input.dispatchTouchEvent", {"type":phase,
                         "touchPoints":[point] if phase in ("touchStart","touchMove") else []})
        touch("touchStart")
        point["y"] += amount
        touch("touchMove")
        wait("document.querySelector('#wechatImportBackdrop .sheet-panel').style.transform!==''")
        touch(end)
    drag(19)
    wait("settled()")
    drag(75, "touchCancel")
    wait("settled()")
    assert sheet.is_visible() and field.input_value()=="试拖动，保留内容"
    assert not sheet.locator(".sheet-panel").evaluate("e=>e.style.transform")
    drag(128)
    wait("wechatImportBackdrop.hidden && settled() && !history.state.modal")
    session.detach()

    # Changing the OS preference mid-flight releases hidden nodes immediately.
    ev("press('#newTaskFab')")
    wait("!newSheetBackdrop.hidden")
    page.emulate_media(reduced_motion="reduce")
    ev("press('#closeNewSheetBtn')")
    wait("settled() && !history.state.modal")
    assert ev("""() => {
      press('[data-open-thread="codex:a:sample"]');
      return !chatView.hidden && !homeView.inert && settled();
    }""")
    ev("history.back()")
    wait("!homeView.hidden && settled()")
    assert ev("!chatStream.childElementCount")
    page.emulate_media(reduced_motion="no-preference")
    # The optional effect module must never be on the chat's critical path.
    page.route("**/mobile-motion.js*", lambda route: route.abort())
    page.reload()
    loc(row).wait_for()
    loc(row).click()
    wait("!chatView.hidden && chatStream.querySelector('.msg-user') !== null")
    assert not ev("document.documentElement.hasAttribute('data-mobile-motion')")
    loc("#backBtn").click()
    wait("!homeView.hidden && chatView.hidden")
    assert not ev("chatStream.childElementCount || document.querySelector('[data-motion-out]')")
    assert not errors, errors
    print(json.dumps({"motion":True, "width":width, "relay":bool(prefix), "ok":True}), flush=True)
