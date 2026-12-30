"""Local, read-only preview collector. Default output contains diagnostic counts only."""
import argparse
import ctypes
import hashlib
import json
import os
from pathlib import Path
import sys
import time
import re
from contextlib import contextmanager

import cv2
import numpy as np

SOURCES = ("wechat", "qq")
# BGR values. Require both pinned and ordinary row evidence on the tested light skins.
COLORS = {"wechat": ((232, 230, 230), (240, 238, 238)), "qq": ((235,)*3, (245,)*3)}


def similar(pixels, color):
    return np.max(np.abs(pixels.astype(np.int16) - color), axis=-1) <= 1


def bands(frame, source, scale):
    """Identify a continuous top block. Never infer pins from unread badges, names or order alone."""
    h, w = frame.shape[:2]
    wx = source == "wechat"
    px = lambda n: round(n * scale)
    x = px(67 if wx else 55)
    if w < px(510) or h < px(300) or scale < .9 or scale > 3:
        return "layout", []
    if frame[:px(265), :px(250)].std() < 3:
        return "blank", []
    gray = cv2.cvtColor(frame[:, :min(w, px(490))], cv2.COLOR_BGR2GRAY)
    edge = np.mean(gray[:, 1:] != gray[:, :-1], axis=0)
    divs = np.flatnonzero(edge > .72) + 1
    divs = divs[(divs >= x + px(180)) & (divs < min(px(480), w - px(150)))]
    if not len(divs):
        return "layout", []
    right = int(divs[0])
    step = (65 if wx else 64) * scale
    # QQ can show a status strip below the search bar. Check for that strip before
    # choosing a starting row. A search result or a scrolled partial row must fail closed.
    start = px(80 if wx else 92)
    if not wx:
        if similar(frame[start + px(6), x + px(2):right - px(12)], (239, 238, 255)).mean() > .65:
            start += px(36)
    pinned, normal = COLORS[source]
    def background(top, end):
        # Two strips away from avatar, text, badge and timestamps must agree.
        return np.concatenate([frame[top+px(4):end-px(4), x+px(2):x+px(6)].reshape(-1,3),
                               frame[top+px(4):top+px(7), x+px(62):right-px(15)].reshape(-1,3)])
    rows = []
    for i in range(40):
        top, end = round(start + i*step), round(start + (i+1)*step)
        if end >= h - px(4):
            return "ambiguous", []
        sample = background(top, end)
        if similar(sample, normal).mean() > .86:
            return ("ok", rows) if rows else ("no_pins", [])
        selected = wx and similar(sample, (112, 172, 21)).mean() > .86
        # QQ's grey inset highlight leaves some of the pinned background at
        # the edge. It has dark text, so do not use WeChat's OCR inversion.
        inset = ordinary_highlight = False
        if not wx:
            dim = similar(sample, (217, 217, 217))
            inset = dim.mean() > .58 and (dim | similar(sample, pinned)).mean() > .92
            # QQ also highlights ordinary rows, leaving a narrow ordinary
            # border. Never classify that highlight as a pin.
            shade = similar(sample, (226, 226, 226))
            rim = similar(sample, normal)
            ordinary_highlight = shade.mean() > .58 and rim.mean() > .03 and (shade | rim).mean() > .92
        if not selected and not inset and not ordinary_highlight and similar(sample, pinned).mean() < .86:
            return "ambiguous", []
        # A selected row has no pin color. Only accept it if a pinned row follows.
        ava = gray[top+px(14):end-px(14), x+px(14):x+px(46)]
        gap = gray[top+px(2):top+px(7), x+px(14):x+px(37)]
        if ava.std() < 2 or gap.std() > 12:
            return "layout", []
        if selected or inset or ordinary_highlight:
            # A highlight can hide either side of the boundary.
            # Keep only verified pins above it when a full ordinary row follows.
            # Never pass the ambiguous row or the ordinary row to OCR.
            following = round(start + (i+2)*step)
            if ((selected or ordinary_highlight) and rows and following < h-px(4)
                    and similar(background(end, following), normal).mean() > .86):
                return "partial", rows
            if ordinary_highlight or end+px(7) >= h or not similar(frame[end+px(6), x+px(2):right-px(12)], pinned).mean() > .8:
                return "ambiguous", []
        rows.append((x+px(54 if wx else 60), top, right-px(8), end, selected))
    return "ambiguous", []


def region_signature(region):
    # Source and selection mode are part of the key. Never retain screenshot pixels.
    return (region.shape, region.dtype.str, hashlib.sha256(region.tobytes()).digest())


def read_rows(frame, boxes, scale, engine, source=None, cache=None):
    result = []
    accepted = {}
    for left, top, right, end, selected in boxes:
        # Drop avatars, time and right-side UI. Never OCR the conversation pane.
        mid = (top + end)//2
        def read(region, is_preview=False):
            key = (source, scale, selected, is_preview, region_signature(region)) if cache is not None else None
            if key in accepted:
                return accepted[key]
            if cache is not None and key in cache:
                accepted[key] = cache[key]
                return cache[key]
            if selected:
                region = 255 - region
            gray = cv2.cvtColor(region, cv2.COLOR_BGR2GRAY)
            y, x = np.where(gray < np.median(gray) - 24)
            if x.size < 12:
                return ""
            img = region[max(0,y.min()-2):y.max()+3, max(0,x.min()-2):x.max()+3]
            records, _ = engine(img, use_det=False, use_cls=False)
            text = "".join(t for t,s in (records or []) if s >= .65).strip()
            # A clipped WeChat line can alternate between two and three OCR
            # dots as its unread badge changes. Ignore this difference only
            # when the preview fills the line, never on names or short replies.
            if source == "wechat" and is_preview and x.max() >= gray.shape[1]-round(22*scale):
                if text.endswith("..") and not text.endswith("...") and text[:-2].strip():
                    text += "."
                # At the cut-off a comma can oscillate between a comma and a
                # colon. Do not fold interior punctuation, digits or short text.
                edge = re.fullmatch(r"(.{9,}[\u3400-\u9fff])[，,：:]\s*(?:[…][.…]*|\.{2,})", text)
                if edge:
                    text = edge.group(1) + "..."
            if key and text and all(float(score) >= .65 for _, score in records):
                accepted[key] = text
            return text
        name = read(frame[top+round(5*scale):mid, left:right-round(48*scale)])
        preview = read(frame[mid:end-round(4*scale), left:right], is_preview=True)
        if not name:
            continue
        preview = re.sub(r"^[\[【]\d+条[\]】]\s*", "", preview)
        result.append({"name":name[:80], "preview":preview[:300] or "[预览无法辨认]", "uncertain":not preview})
    # Truncated or identical names are unsafe to correlate.
    unique = [r for r in result if sum(q["name"] == r["name"] for q in result) == 1]
    if cache is not None:
        cache.clear()
        # Re-evaluate any ambiguous, missing, or unreadable rows on the next poll.
        if len(unique) == len(boxes) and not any(r["uncertain"] for r in unique):
            cache.update(accepted)
    return unique


def idle_for_tray(minimum_ms=30000):
    class LastInput(ctypes.Structure):
        _fields_ = [("size", ctypes.c_uint32), ("tick", ctypes.c_uint32)]
    info = LastInput(ctypes.sizeof(LastInput),0)
    if not ctypes.windll.user32.GetLastInputInfo(ctypes.byref(info)):
        return False
    return (ctypes.windll.kernel32.GetTickCount() - info.tick) % (2**32) >= minimum_ms


def wechat_candidate(g, c, hwnd):
    # A minimized window has the size of its taskbar icon. The restore
    # rectangle and resizable main-frame style distinguish it from the
    # hidden sign-in and auxiliary windows with the same Qt title.
    if (g.GetClassName(hwnd) != "Qt51514QWindowIcon" or
            g.GetWindowText(hwnd) not in ("微信", "WeChat", "Weixin") or
            g.GetWindow(hwnd, c.GW_OWNER)):
        return None
    style = g.GetWindowLong(hwnd, c.GWL_STYLE)
    if not (style & c.WS_THICKFRAME and style & c.WS_MINIMIZEBOX):
        return None
    visible, iconic = bool(g.IsWindowVisible(hwnd)), bool(g.IsIconic(hwnd))
    l,t,r,b = g.GetWindowPlacement(hwnd)[-1] if iconic else g.GetWindowRect(hwnd)
    if r-l <= 500 or b-t <= 320:
        return None
    return (visible, iconic, hwnd)


def restore_wechat(g, c, hwnd):
    # A Qt window closed to the tray is not minimized. Forcing WS_VISIBLE
    # displays the previous frame without reactivating Weixin's renderer.
    # Only an explicit foreground import may use the app's own show action.
    if not g.IsWindowVisible(hwnd):
        return False
    # A normal window might be the owner's active chat. Never move it.
    if not g.IsIconic(hwnd):
        return True
    if (not g.IsWindowEnabled(hwnd) or g.GetForegroundWindow() == hwnd or
            g.GetWindowLong(hwnd, c.GWL_EXSTYLE) & c.WS_EX_TOPMOST):
        return False
    flags = c.SWP_NOACTIVATE | c.SWP_NOMOVE | c.SWP_NOSIZE | c.SWP_NOOWNERZORDER
    g.SetWindowPos(hwnd, c.HWND_BOTTOM, 0, 0, 0, 0, flags)
    if not g.IsWindowVisible(hwnd) or not g.IsIconic(hwnd):
        return False
    g.ShowWindow(hwnd, c.SW_SHOWNOACTIVATE)
    if not g.IsWindowVisible(hwnd) or g.GetForegroundWindow() == hwnd:
        return False
    g.SetWindowPos(hwnd, c.HWND_BOTTOM, 0, 0, 0, 0, flags)
    return bool(g.IsWindowVisible(hwnd) and not g.IsIconic(hwnd))


def paired_window_setting(setting="wechatKeepOpen"):
    # Compatibility for an already-running host with the original pipe
    # protocol. Only read Cantor's opt-in, never a chat application's files.
    if os.name != "nt":
        return False
    import sqlite3
    try:
        custom = os.environ.get("AGENT_CONTROL_DATA_DIR", "").strip()
        parent = os.environ.get("APPDATA") or os.environ.get("LOCALAPPDATA")
        if not custom and not parent:
            return False
        root = Path(custom) if custom else Path(parent) / "Agent Control"
        if not root.is_absolute() or root.drive.startswith("\\"):
            return False
        file = root / "attention" / "inbox.sqlite"
        db = sqlite3.connect(file.as_uri()+"?mode=ro", uri=True, timeout=.2)
        try:
            record = db.execute("SELECT v FROM prefs WHERE k='config'").fetchone()
            config = json.loads(record[0]) if record else {}
            return (setting in ("wechatKeepOpen","wechatReturnTop") and
                    config.get("wechat") is True and config.get(setting) is True)
        finally:
            db.close()
    except (OSError, ValueError, TypeError, AttributeError, sqlite3.Error):
        return False


def wechat_chat_strip(frame, scale):
    """Validate the *list* before scrolling; never move a document or a chat."""
    if not .9 <= scale <= 3:
        return False
    px=lambda n:round(n*scale)
    h,w=frame.shape[:2]
    if h<px(340) or w<px(510):
        return False
    x=px(67)
    gray=cv2.cvtColor(frame[:,:px(485)],cv2.COLOR_BGR2GRAY)
    splits=np.flatnonzero(np.mean(gray[:,1:]!=gray[:,:-1],axis=0)>.72)+1
    if not any(x+px(180)<=s<min(px(480),w-px(150)) for s in splits):
        return False
    pin,normal=COLORS["wechat"]
    strip=frame[px(82):px(328),x+px(2):x+px(6)]
    if (similar(strip,pin)|similar(strip,normal)|similar(strip,(112,172,21))).mean()<.92:
        return False
    # A partial row can precede the first full row. Require two successive
    # aligned avatars, gaps and preview lines one WeChat row apart.
    for offset in range(65):
        hits=0
        for i in range(2):
            y=px(80+offset+65*i)
            gap=gray[y+px(2):y+px(7),x+px(14):x+px(37)]
            avatar=gray[y+px(14):y+px(51),x+px(14):x+px(46)]
            title=gray[y+px(8):y+px(32),x+px(55):x+px(133)]
            snippet=gray[y+px(33):y+px(58),x+px(55):x+px(133)]
            if gap.std()<=12 and avatar.std()>2 and title.std()>2 and snippet.std()>2:
                hits+=1
        if hits==2:
            return True
    return False


def nudge_list(g, c, proc, hwnd, ids, scale, idle=idle_for_tray):
    """Scroll only the background session column. Never inject global input."""
    if not idle(2200) or not g.IsWindowEnabled(hwnd) or g.IsIconic(hwnd) or not g.IsWindowVisible(hwnd):
        return False
    l,t,_,_=g.GetWindowRect(hwnd)
    x,y=l+round(119*scale),t+round(168*scale)
    if not (-32768<=x<32768 and -32768<=y<32768):
        return False
    current=g.GetForegroundWindow()
    if (not current or current==hwnd or proc.GetWindowThreadProcessId(current)[1] in ids
            or proc.GetWindowThreadProcessId(hwnd)[1] not in ids or not wechat_candidate(g,c,hwnd)):
        return False
    if current!=g.GetForegroundWindow():
        return False
    g.PostMessage(hwnd,c.WM_MOUSEWHEEL,(120*6)<<16,((y&65535)<<16)|(x&65535))
    return True


@contextmanager
def window_frame(source, allow_tray, wechat_keep_open=False, ref=None):
    import win32con as c
    import win32gui as g
    import win32process as proc
    import win32ui
    import psutil
    names = {"wechat":"weixin.exe", "qq":"qq.exe"}
    ids = {p.pid for p in psutil.process_iter(["name"]) if (p.info.get("name") or "").lower() == names[source]}
    candidates = []
    def collect(hwnd, _):
        if proc.GetWindowThreadProcessId(hwnd)[1] not in ids:
            return
        if source == "wechat":
            try:
                candidate = wechat_candidate(g,c,hwnd)
                if candidate:
                    candidates.append(candidate)
            except g.error:
                pass
            return
        if g.GetClassName(hwnd) != "Chrome_WidgetWin_1" or g.GetWindowText(hwnd) != "QQ":
            return
        l,t,r,b = g.GetWindowRect(hwnd)
        if r-l > 500 and b-t > 320 and (g.IsWindowVisible(hwnd) or (source == "qq" and allow_tray)):
            candidates.append((g.IsWindowVisible(hwnd), (r-l)*(b-t), hwnd))
    g.EnumWindows(collect, None)
    if not candidates:
        yield "no_window", None, 1
        return
    if source == "wechat" and len(candidates) != 1:
        yield "multiple_windows", None, 1
        return
    visible, _, hwnd = max(candidates)
    if source == "wechat" and not visible:
        yield "hidden", None, 1
        return
    if source == "wechat" and g.IsIconic(hwnd):
        enabled = paired_window_setting() if wechat_keep_open is None else wechat_keep_open
        if not enabled:
            yield "minimized", None, 1
            return
        if (proc.GetWindowThreadProcessId(hwnd)[1] not in ids or not wechat_candidate(g,c,hwnd)
                or not restore_wechat(g,c,hwnd)):
            yield "restore_pending", None, 1
            return
        visible = True
        time.sleep(.35)
        if not g.IsWindow(hwnd) or proc.GetWindowThreadProcessId(hwnd)[1] not in ids or not g.IsWindowVisible(hwnd):
            yield "restore_pending", None, 1
            return
    if g.IsIconic(hwnd):
        yield "minimized", None, 1
        return
    if source=="wechat" and not g.IsWindowVisible(hwnd):
        yield "hidden", None, 1
        return
    if source=="wechat" and ref is not None:
        ref.update(hwnd=hwnd,ids=ids)
    if not visible and not idle_for_tray():
        yield "active", None, 1
        return
    # Never bring the application to the foreground, select a chat or touch the clipboard.
    try:
        if not visible:
            g.SetWindowPos(hwnd, c.HWND_BOTTOM, 0,0,0,0, c.SWP_NOACTIVATE|c.SWP_SHOWWINDOW|c.SWP_NOSIZE|c.SWP_NOMOVE)
            time.sleep(.8)
        l,t,r,b = g.GetWindowRect(hwnd)
        scale = ctypes.windll.user32.GetDpiForWindow(hwnd)/96
        # Render into a clipped bitmap. No desktop or full chat image is saved.
        width, height = min(r-l, round(640*scale)), min(b-t, 4096)
        dc = g.GetWindowDC(hwnd)
        parent = win32ui.CreateDCFromHandle(dc)
        mem = parent.CreateCompatibleDC()
        bmp = win32ui.CreateBitmap()
        try:
            bmp.CreateCompatibleBitmap(parent,width,height)
            mem.SelectObject(bmp)
            if not ctypes.windll.user32.PrintWindow(hwnd, mem.GetSafeHdc(), 2):
                yield "blank", None, scale
                return
            frame = np.frombuffer(bmp.GetBitmapBits(True), np.uint8).reshape(height,width,4)[:,:,:3].copy()
        finally:
            mem.DeleteDC()
            parent.DeleteDC()
            g.ReleaseDC(hwnd, dc)
            g.DeleteObject(bmp.GetHandle())
    finally:
        if not visible and g.IsWindow(hwnd) and g.GetForegroundWindow() != hwnd and proc.GetWindowThreadProcessId(hwnd)[1] in ids:
            g.ShowWindow(hwnd, c.SW_HIDE)
    yield "ok", frame, scale


def capture(sources, allow_tray, include_rows, previous, engines=None, wechat_keep_open=False, wechat_return_top=False):
    engines = {} if engines is None else engines
    report = {}
    for source in sources:
        try:
            ref={}
            with window_frame(source, allow_tray, wechat_keep_open, ref) as (state, frame, scale):
                if frame is None:
                    report[source] = {"status":state}
                    continue
                state, boxes = bands(frame, source, scale)
                if (source=="wechat" and ref and (state in ("layout","ambiguous","no_pins")
                        or len(boxes)<engines.get("last_wechat_count",0))
                        and (paired_window_setting("wechatReturnTop") if wechat_return_top is None else wechat_return_top)
                        and wechat_chat_strip(frame,scale)):
                    import win32gui as g, win32con as c, win32process as proc
                    # Throttle unchanged positions. If the owner is active or
                    # the UI is still moving, don't interpret missing rows as unpins.
                    prior=engines.get("last_wechat_nudge")
                    pos=hashlib.sha256(frame[round(80*scale):round(305*scale),round(75*scale):round(115*scale)].tobytes()).digest()
                    if not prior or pos!=prior[0] or time.monotonic()-prior[1]>90:
                        if nudge_list(g,c,proc,ref["hwnd"],ref["ids"],scale):
                            engines["last_wechat_nudge"]=(pos,time.monotonic())
                            report[source]={"status":"aligning"}
                            continue
                        if state=="no_pins" or len(boxes)<engines.get("last_wechat_count",0):
                            report[source]={"status":"scrolled"}
                            continue
                if source=="wechat" and state in ("ok","partial"):
                    engines["last_wechat_count"]=len(boxes)
                item = report[source] = {"status":state, "count":len(boxes)}
                if state not in ("ok","partial"):
                    continue
                digest = hashlib.sha256()
                if state == "partial":
                    # Count the excluded candidate so a partial scan cannot
                    # invalidate its old baseline or archive its pending events.
                    item["count"] += 1
                    digest.update(b"unconfirmed-boundary")
                digest.update(repr((source, scale, boxes)).encode("ascii"))
                for left,top,right,end,_ in boxes:
                    # Ignore the timestamp, just like the two read_rows crops.
                    mid = (top + end)//2
                    digest.update(frame[top+round(5*scale):mid,left:right-round(48*scale)].tobytes())
                    digest.update(frame[mid:end-round(4*scale),left:right].tobytes())
                signature = digest.hexdigest()
                if previous.get(source) == signature:
                    item["unchanged"] = True
                    continue
                if "ocr" not in engines:
                    from rapidocr_onnxruntime import RapidOCR
                    engines["ocr"] = RapidOCR(intra_op_num_threads=2, inter_op_num_threads=1)
                cache = engines.setdefault("wechat_lines", {}) if source == "wechat" else None
                rows = read_rows(frame, boxes, scale, engines["ocr"], source, cache)
                item["recognized"] = len(rows)
                item["readable"] = sum(not r["uncertain"] for r in rows)
                if item["readable"] != len(boxes):
                    item["status"] = "partial" if rows else "ocr"
                if include_rows:
                    item["rows"] = rows
                    if item["readable"] == len(boxes):
                        item["signature"] = signature
        except Exception:
            report[source] = {"status":"unavailable"}
    return report


def serve_pipe(reader, writer, collect=capture):
    # No independent schedule or access to chat databases. Each line is one
    # request from the local host. Exit as soon as that host closes the pipe.
    engines = {}
    while True:
        line = reader.readline(4097)
        if not line or len(line) > 4096:
            return
        req = json.loads(line)
        selected = [s for s in SOURCES if req.get(s) is True]
        if not selected:
            return
        opts = {}
        if collect is capture:
            opts["wechat_keep_open"] = (req["wechatKeepOpen"] is True if "wechatKeepOpen" in req else None)
            opts["wechat_return_top"] = (req["wechatReturnTop"] is True if "wechatReturnTop" in req else None)
        result = collect(selected, req.get("tray") is True and "qq" in selected,
                         True, req.get("previous", {}), engines, **opts)
        print(json.dumps(result, ensure_ascii=False), file=writer, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", choices=SOURCES, action="append")
    parser.add_argument("--tray", action="store_true")
    parser.add_argument("--keep-wechat-open", action="store_true")
    parser.add_argument("--pipe", action="store_true")
    parser.add_argument("--stream", action="store_true")
    args = parser.parse_args()
    if (args.pipe or args.stream) and (sys.stdin.isatty() or sys.stdout.isatty()):
        parser.error("private pipe required")
    ctypes.windll.user32.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))
    sys.stdout.reconfigure(encoding="utf-8")
    if args.stream:
        serve_pipe(sys.stdin, sys.stdout)
        sys.exit(0)
    previous = json.load(sys.stdin) if args.pipe else {}
    print(json.dumps(capture(args.source or SOURCES, args.tray, args.pipe, previous,
                             wechat_keep_open=args.keep_wechat_open), ensure_ascii=False))
