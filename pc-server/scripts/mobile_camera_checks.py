"""Camera, upload and first-turn tests against the in-memory mobile fixture."""
from pathlib import Path


def check_camera(page, width, prefix, errors, screens):
    q, ev, wait = page.locator, page.evaluate, page.wait_for_function

    def tap(selector):
        q(selector).first.tap(timeout=4500)

    def pick(scope, cancel=False):
        tap(f"#{scope}AttachBtn")
        q("#attachmentActions").wait_for()
        assert q(".attach-choices button:visible").all_inner_texts() == ["拍照", "照片", "文件", "微信导入"]
        assert ev("""[...document.querySelectorAll('.attach-choices button')].every(el =>
          !el.offsetWidth || (el.clientWidth>=48 && el.scrollWidth<=el.clientWidth+1))""")
        if screens and not cancel:
            page.wait_for_timeout(320)
            page.screenshot(path=str(screens / f"camera-{scope}-{width}.png"))
        with page.expect_file_chooser() as choosing:
            tap("#takePhoto")
        chooser = choosing.value
        assert chooser.element.get_attribute("accept") == "image/*"
        assert chooser.element.get_attribute("capture") == "environment"
        assert chooser.element.get_attribute("id") == scope + "CameraInput"
        assert not chooser.is_multiple()
        if cancel:
            chooser.set_files([])
            return
        chooser.set_files(str(Path(__file__).resolve().parents[1] / "public" / "icon-192.png"))
        q(f"#{scope}AttachStrip .attach-chip.is-image").first.wait_for()
        assert q(f"#{scope}CameraInput").input_value() == ""
        assert ev(f"document.querySelector('#{scope}AttachInput').multiple")
        assert not q(f"#{scope}AttachInput").get_attribute("capture")

    q(".workspace-group .thread-entry").first.wait_for()
    ev("""() => {
      const send = window.fetch;
      fixture.newPosts = [];
      window.fetch = async (p, options = {}) => {
        const route = new URL(p, location.href).pathname;
        if (route.endsWith('/api/thread/new')) {
          fixture.newPosts.push(JSON.parse(options.body));
          await new Promise(done => fixture.finishStart = done);
          if (fixture.rejectStart) return new Response(JSON.stringify({error:{message:'模拟拒绝'}}), {status:400});
          const t={...fixture.threads[1],id:'codex:a:camera',name:'图片说明',turns:[]};
          fixture.threads.push(t);
          return new Response(JSON.stringify({ok:true,thread:t,turn:{id:'camera-turn'}}), {status:200});
        }
        return send(p,options);
      };
    }""")
    tap("#newTaskFab")
    assert ev("document.activeElement===newPromptInput")
    q("#newPromptInput").fill("检查图片里的边距")
    pick("new", cancel=True)
    assert q("#newPromptInput").input_value() == "检查图片里的边距"
    assert not q("#newAttachStrip .attach-chip").count()
    pick("new")
    assert not ev("fixture.requests.some(r=>r.route==='/api/thread/upload')")
    # Immediately after the tap, before any upload can be acknowledged,
    # the real chat and its editable composer replace the new-task sheet.
    assert ev("""() => {
      fixture.rejectStart = true;
      submitNewTaskBtn.click();
      submitNewTaskBtn.click();
      return !chatView.hidden && !newSheetBackdrop.getClientRects().length &&
        !promptInput.disabled && !!promptInput.offsetHeight && fixture.newPosts.length === 0 &&
        !!chatStream.querySelector('.msg-user .msg-user-text') && !!chatStream.querySelector('.user-media-thumb');
    }""")
    wait("fixture.newPosts.length===1 && typeof fixture.finishStart==='function'")
    assert ev("!fixture.requests.some(r=>r.route==='/api/thread/upload')")
    assert ev("fixture.newPosts[0].images[0].dataUrl.startsWith('data:image/png;base64,')")
    assert q("#newLaunch").is_visible() and not q("#newPromptInput").is_visible()
    assert q("#chatStream .msg-user-text").inner_text() == "检查图片里的边距"
    assert q("#chatStream .user-media-thumb").is_visible() and q("#promptInput").is_editable()
    assert not q("#newSheetBackdrop").is_visible()
    assert ev("fixture.newPosts[0].images.length===1 && !window.LoomaCanSwitchLine(true)")
    ev("fixture.finishStart()")
    wait("!submitNewTaskBtn.disabled")
    assert not ev("fixture.requests.some(r=>r.route==='/api/thread/upload')")
    assert q("#newPromptInput").input_value() == "检查图片里的边距"
    assert q("#newAttachStrip .attach-chip").count() == 1
    ev("fixture.rejectStart=false")
    tap("#submitNewTaskBtn")
    wait("fixture.newPosts.length===2")
    ev("fixture.finishStart()")
    q("#chatView:not(.is-opening)").wait_for()
    q("#promptInput").fill("补充一句")
    pick("chat", cancel=True)
    assert not q("#chatAttachStrip .attach-chip").count()
    pick("chat")
    assert q("#promptInput").input_value() == "补充一句"
    assert not q("#newAttachStrip .attach-chip").count()
    assert ev("fixture.newPosts.length===2 && !fixture.requests.some(r=>r.route==='/api/turn')")
    assert not errors, errors
    print("PASS camera", width, "relay" if prefix else "direct", flush=True)
