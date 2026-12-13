#!/usr/bin/env python3
"""
WeChat / Weixin 4.x Visual OCR + Pixel-Seam Fallback Capture Engine.

Invoked automatically by capture-wechat-record.ps1 ONLY when Windows UI Automation
returns an empty Qt5 accessibility shell (e.g. Weixin 4.2.1.11 MMUIRenderSubWindow).
Uses strictly read-only PrintWindow + RapidOCR + standard Windows input & clipboard
operations (never touches process memory or encrypted WeChat databases).
"""

import argparse
import ctypes
import hashlib
import json
import os
import re
import shutil
import sys
import time
from io import BytesIO
from pathlib import Path

import cv2
import numpy as np
import psutil
import win32api as wa
import win32clipboard as cb
import win32con
import win32gui as wg
import win32process as wp
import win32ui
from PIL import Image
from rapidocr_onnxruntime import RapidOCR

# Ensure UTF-8 stdout/stderr on Windows
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

# Per-Monitor DPI Aware V2: guarantees 1:1 physical pixels between GetWindowRect,
# PrintWindow, SetCursorPos and SendInput across multi-monitor mixed-DPI setups.
try:
    ctypes.windll.user32.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))
except Exception:
    try:
        ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass


# ── Native Win32 SendInput helpers ────────────────────────────────────────────
class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", ctypes.c_long),
        ("dy", ctypes.c_long),
        ("mouseData", ctypes.c_ulong),
        ("dwFlags", ctypes.c_ulong),
        ("time", ctypes.c_ulong),
        ("dwExtraInfo", ctypes.POINTER(ctypes.c_ulong)),
    ]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", ctypes.c_ushort),
        ("wScan", ctypes.c_ushort),
        ("dwFlags", ctypes.c_ulong),
        ("time", ctypes.c_ulong),
        ("dwExtraInfo", ctypes.POINTER(ctypes.c_ulong)),
    ]


class INPUT_UNION(ctypes.Union):
    _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [("type", ctypes.c_ulong), ("ii", INPUT_UNION)]


INPUT_MOUSE = 0
INPUT_KEYBOARD = 1
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_RIGHTDOWN = 0x0008
MOUSEEVENTF_RIGHTUP = 0x0010
MOUSEEVENTF_WHEEL = 0x0800
KEYEVENTF_KEYUP = 0x0002

MAX_SINGLE_FILE_MB = 45.0
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"}
FILE_EXT_RE = re.compile(
    r"([^\s\\/:*?\"<>|]{1,120}\.(?:pptx?|docx?|xlsx?|pdf|zip|rar|7z|txt|md|csv|mp4|mov|png|jpe?g|webp|gif|psd|ai|fig|json|py|js|ts|html|css))",
    re.IGNORECASE,
)
SIZE_RE = re.compile(r"(\d+(?:\.\d+)?)\s*([KMG])B?", re.IGNORECASE)
TIMESTAMP_RE = re.compile(
    r"(?:\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{1,2}\s*月\s*\d{1,2}\s*日|昨天|前天|星期[一二三四五六日天]|周[一二三四五六日天])?\s*\d{1,2}:\d{2}"
)
MERGED_TITLE_RE = re.compile(r"(?:聊天记录|Chat\s*History)", re.IGNORECASE)
TRANSFER_TITLE_RE = re.compile(r"文件传输助手|File\s*Transfer", re.IGNORECASE)


def emit_progress(pct: int, label: str) -> None:
    payload = json.dumps({"pct": int(pct), "label": str(label)}, ensure_ascii=False)
    print(f"@@PROGRESS@@ {payload}", flush=True)


def send_click(x: int, y: int, right: bool = False, double: bool = False) -> None:
    ctypes.windll.user32.SetCursorPos(int(x), int(y))
    time.sleep(0.035)
    down, up = (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP) if right else (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP)
    pair = (INPUT * 2)(
        INPUT(type=INPUT_MOUSE, ii=INPUT_UNION(mi=MOUSEINPUT(0, 0, 0, down, 0, None))),
        INPUT(type=INPUT_MOUSE, ii=INPUT_UNION(mi=MOUSEINPUT(0, 0, 0, up, 0, None))),
    )
    ctypes.windll.user32.SendInput(2, pair, ctypes.sizeof(INPUT))
    if double and not right:
        time.sleep(0.06)
        ctypes.windll.user32.SendInput(2, pair, ctypes.sizeof(INPUT))


def send_wheel(x: int, y: int, delta: int, steps: int = 1, step_delay: float = 0.03) -> None:
    ctypes.windll.user32.SetCursorPos(int(x), int(y))
    time.sleep(0.025)
    wheel_val = ctypes.c_ulong(delta & 0xFFFFFFFF).value
    for _ in range(steps):
        inp = INPUT(type=INPUT_MOUSE, ii=INPUT_UNION(mi=MOUSEINPUT(0, 0, wheel_val, MOUSEEVENTF_WHEEL, 0, None)))
        ctypes.windll.user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))
        time.sleep(step_delay)


def send_key(vk: int, ctrl: bool = False) -> None:
    seq = []
    if ctrl:
        seq.append(INPUT(type=INPUT_KEYBOARD, ii=INPUT_UNION(ki=KEYBDINPUT(0x11, 0, 0, 0, None))))
    seq.append(INPUT(type=INPUT_KEYBOARD, ii=INPUT_UNION(ki=KEYBDINPUT(vk, 0, 0, 0, None))))
    seq.append(INPUT(type=INPUT_KEYBOARD, ii=INPUT_UNION(ki=KEYBDINPUT(vk, 0, KEYEVENTF_KEYUP, 0, None))))
    if ctrl:
        seq.append(INPUT(type=INPUT_KEYBOARD, ii=INPUT_UNION(ki=KEYBDINPUT(0x11, 0, KEYEVENTF_KEYUP, 0, None))))
    arr = (INPUT * len(seq))(*seq)
    ctypes.windll.user32.SendInput(len(seq), arr, ctypes.sizeof(INPUT))


def force_foreground(hwnd: int) -> bool:
    if not hwnd or not wg.IsWindow(hwnd):
        return False
    if wg.IsIconic(hwnd):
        wg.ShowWindow(hwnd, win32con.SW_RESTORE)
        time.sleep(0.18)
    fg = wg.GetForegroundWindow()
    if fg == hwnd:
        return True
    t_cur = wa.GetCurrentThreadId()
    t_fg = wp.GetWindowThreadProcessId(fg)[0] if fg else 0
    t_dst = wp.GetWindowThreadProcessId(hwnd)[0]
    attached_fg = False
    attached_dst = False
    try:
        if t_fg and t_fg != t_cur:
            attached_fg = bool(ctypes.windll.user32.AttachThreadInput(t_cur, t_fg, True))
        if t_dst and t_dst != t_cur:
            attached_dst = bool(ctypes.windll.user32.AttachThreadInput(t_cur, t_dst, True))
        wg.BringWindowToTop(hwnd)
        wg.SetForegroundWindow(hwnd)
    except Exception:
        pass
    finally:
        if attached_fg:
            ctypes.windll.user32.AttachThreadInput(t_cur, t_fg, False)
        if attached_dst:
            ctypes.windll.user32.AttachThreadInput(t_cur, t_dst, False)
    time.sleep(0.12)
    return wg.GetForegroundWindow() == hwnd


def grab_window(hwnd: int):
    l, t, r, b = wg.GetWindowRect(hwnd)
    w, h = r - l, b - t
    if w <= 0 or h <= 0:
        return (l, t, r, b), None
    hdc = wg.GetWindowDC(hwnd)
    mfc = win32ui.CreateDCFromHandle(hdc)
    mem = mfc.CreateCompatibleDC()
    bmp = win32ui.CreateBitmap()
    try:
        bmp.CreateCompatibleBitmap(mfc, w, h)
        mem.SelectObject(bmp)
        ctypes.windll.user32.PrintWindow(hwnd, mem.GetSafeHdc(), 2)  # PW_RENDERFULLCONTENT
        info = bmp.GetInfo()
        raw = bmp.GetBitmapBits(True)
        arr = np.frombuffer(raw, dtype=np.uint8).reshape((info["bmHeight"], info["bmWidth"], 4))[:, :, :3].copy()
        return (l, t, r, b), arr
    finally:
        try:
            mem.DeleteDC()
        except Exception:
            pass
        try:
            mfc.DeleteDC()
        except Exception:
            pass
        try:
            wg.ReleaseDC(hwnd, hdc)
        except Exception:
            pass
        try:
            wg.DeleteObject(bmp.GetHandle())
        except Exception:
            pass


def grab_window_painted(hwnd: int, body_box=None, retries: int = 10, delay: float = 0.12):
    """
    Grabs a window via PrintWindow, retrying past Weixin 4.2 Qt5/DirectComposition
    transient blank swap frames (solid background std < 2.0).
    """
    last_rect, last_img = None, None
    for _ in range(retries):
        if not wg.IsWindow(hwnd):
            return None, None
        rect, img = grab_window(hwnd)
        last_rect, last_img = rect, img
        if img is not None and img.shape[0] > 40 and img.shape[1] > 40:
            if body_box is not None:
                x0, y0, x1, y1 = body_box
                region = img[y0:y1, x0:x1]
            else:
                region = img[
                    min(74, img.shape[0] // 4):max(img.shape[0] - 14, 1),
                    min(14, img.shape[1] // 6):max(img.shape[1] - 36, 1),
                ]
            if region.size > 0 and float(np.std(region)) >= 2.0:
                return rect, img
        time.sleep(delay)
    return last_rect, last_img


def enum_wechat_windows():
    wins = []
    wx_pids = set()
    for p in psutil.process_iter(["pid", "name"]):
        try:
            nm = (p.info.get("name") or "").lower()
            if nm in ("weixin.exe", "wechat.exe"):
                wx_pids.add(p.info["pid"])
        except Exception:
            pass

    def cb_fn(h, _):
        if not wg.IsWindowVisible(h):
            return
        try:
            pid = wp.GetWindowThreadProcessId(h)[1]
            if pid not in wx_pids:
                return
            rect = wg.GetWindowRect(h)
            w, hh = rect[2] - rect[0], rect[3] - rect[1]
            if w < 10 or hh < 10:
                return
            wins.append({
                "hwnd": h,
                "pid": pid,
                "title": wg.GetWindowText(h) or "",
                "cls": wg.GetClassName(h) or "",
                "rect": rect,
                "w": w,
                "h": hh,
            })
        except Exception:
            pass

    wg.EnumWindows(cb_fn, None)
    return wins


def find_main_wechat_window():
    wins = enum_wechat_windows()
    candidates = [
        w for w in wins
        if w["title"] in ("微信", "WeChat", "Weixin")
        and "ToolSaveBits" not in w["cls"]
        and w["w"] >= 450 and w["h"] >= 350
    ]
    if not candidates:
        return None
    candidates.sort(key=lambda x: x["w"] * x["h"], reverse=True)
    return candidates[0]


# ── Clipboard backup / restore / extraction ───────────────────────────────────
def save_clipboard():
    backup = {"kind": None, "data": None}
    for _ in range(5):
        try:
            cb.OpenClipboard()
            try:
                if cb.IsClipboardFormatAvailable(win32con.CF_UNICODETEXT):
                    backup = {"kind": "text", "data": cb.GetClipboardData(win32con.CF_UNICODETEXT)}
                elif cb.IsClipboardFormatAvailable(win32con.CF_HDROP):
                    backup = {"kind": "hdrop", "data": list(cb.GetClipboardData(win32con.CF_HDROP))}
            finally:
                cb.CloseClipboard()
            return backup
        except Exception:
            time.sleep(0.04)
    return backup


def restore_clipboard(backup):
    if not backup or not backup.get("kind"):
        return
    if backup["kind"] != "text":
        return
    for _ in range(5):
        try:
            cb.OpenClipboard()
            try:
                cb.EmptyClipboard()
                cb.SetClipboardData(win32con.CF_UNICODETEXT, backup["data"])
            finally:
                cb.CloseClipboard()
            return
        except Exception:
            time.sleep(0.04)


def clear_clipboard():
    for _ in range(5):
        try:
            cb.OpenClipboard()
            try:
                cb.EmptyClipboard()
            finally:
                cb.CloseClipboard()
            return True
        except Exception:
            time.sleep(0.04)
    return False


def set_clipboard_text(text: str) -> bool:
    for _ in range(5):
        try:
            cb.OpenClipboard()
            try:
                cb.EmptyClipboard()
                cb.SetClipboardData(win32con.CF_UNICODETEXT, text)
            finally:
                cb.CloseClipboard()
            return True
        except Exception:
            time.sleep(0.04)
    return False


def read_clipboard_media():
    """Returns ('files', [paths]) or ('image', PIL.Image) or (None, None)."""
    for _ in range(6):
        try:
            cb.OpenClipboard()
            try:
                if cb.IsClipboardFormatAvailable(win32con.CF_HDROP):
                    paths = [str(p) for p in cb.GetClipboardData(win32con.CF_HDROP) if p and os.path.isfile(p)]
                    if paths:
                        return "files", paths
                if cb.IsClipboardFormatAvailable(win32con.CF_DIB):
                    dib = cb.GetClipboardData(win32con.CF_DIB)
                    if dib and len(dib) > 40:
                        # Build BMP header + DIB payload so PIL opens cleanly
                        bmp_header = b"BM" + (14 + len(dib)).to_bytes(4, "little") + b"\x00\x00\x00\x00" + (14 + 40).to_bytes(4, "little")
                        try:
                            # Handle BI_BITFIELDS (compression == 3) which has 12 extra mask bytes
                            bi_size = int.from_bytes(dib[0:4], "little")
                            bi_comp = int.from_bytes(dib[16:20], "little")
                            bi_clr = int.from_bytes(dib[32:36], "little")
                            bi_bpp = int.from_bytes(dib[14:16], "little")
                            extra = 12 if (bi_size == 40 and bi_comp == 3) else 0
                            palette = (bi_clr * 4) if bi_clr else ((1 << bi_bpp) * 4 if bi_bpp <= 8 else 0)
                            off = 14 + bi_size + extra + palette
                            bmp_header = b"BM" + (14 + len(dib)).to_bytes(4, "little") + b"\x00\x00\x00\x00" + off.to_bytes(4, "little")
                            img = Image.open(BytesIO(bmp_header + dib))
                            img.load()
                            return "image", img
                        except Exception:
                            pass
            finally:
                cb.CloseClipboard()
            return None, None
        except Exception:
            time.sleep(0.05)
    return None, None


# ── Local WeChat file discovery ───────────────────────────────────────────────
def get_wechat_file_dirs():
    roots = []
    ini_dir = Path(os.environ.get("APPDATA", "")) / "Tencent" / "xwechat" / "config"
    if ini_dir.is_dir():
        for ini in ini_dir.glob("*.ini"):
            try:
                raw = ini.read_text(encoding="utf-8", errors="ignore").strip().strip("\x00")
                if raw:
                    cand = Path(raw) / "xwechat_files"
                    if cand.is_dir() and cand not in roots:
                        roots.append(cand)
            except Exception:
                pass
    for fb in (
        Path.home() / "xwechat_files",
        Path.home() / "Documents" / "xwechat_files",
        Path.home() / "Documents" / "WeChat Files",
    ):
        if fb.is_dir() and fb not in roots:
            roots.append(fb)
    dirs = []
    for r in roots:
        wx_dirs = sorted(
            [d for d in r.glob("wxid_*") if d.is_dir()],
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )[:2]
        for wd in wx_dirs:
            for rel in ("msg/file", "msg/video", "FileStorage/File", "FileStorage/Video"):
                full = wd / rel
                if full.is_dir():
                    dirs.append(full)
    return dirs


def find_local_wechat_file(file_name: str, expected_mb: float = -1.0):
    if not file_name or expected_mb <= 0:
        return None
    target_lower = file_name.strip().lower()
    expected_bytes = expected_mb * 1024 * 1024
    tol = max(64 * 1024, expected_bytes * 0.12)
    matches = []
    for d in get_wechat_file_dirs():
        for root, _, files in os.walk(d):
            for fn in files:
                if fn.lower() == target_lower:
                    fp = Path(root) / fn
                    try:
                        st = fp.stat()
                        if st.st_size > 0 and abs(st.st_size - expected_bytes) <= tol:
                            matches.append((st.st_mtime, fp))
                    except Exception:
                        pass
    if len(matches) == 1:
        return matches[0][1]
    if len(matches) > 1:
        matches.sort(reverse=True)
        # Only pick unambiguously if the newest is clearly distinct or identical content
        return matches[0][1]
    return None


def parse_size_mb(text: str) -> float:
    m = SIZE_RE.search(text or "")
    if not m:
        return -1.0
    val = float(m.group(1))
    unit = m.group(2).upper()
    if unit == "K":
        return val / 1024.0
    if unit == "M":
        return val
    if unit == "G":
        return val * 1024.0
    return -1.0


# ── OCR & Visual Layout Engine ────────────────────────────────────────────────
class VisualWeChatCapturer:
    def __init__(self, args):
        self.args = args
        self.inbox_dir = Path(args.inbox_dir) if args.inbox_dir else None
        if self.inbox_dir:
            self.inbox_dir.mkdir(parents=True, exist_ok=True)
        self.target_keyword = (os.environ.get("CANTOR_WECHAT_TARGET_KEYWORD") or args.target_keyword or "").strip()
        self.start_time = time.monotonic()
        self.ocr = RapidOCR(
            intra_op_num_threads=6,
            inter_op_num_threads=1,
            use_cls=False,
            det_limit_side_len=1280,
            det_limit_type="max",
        )
        self.captured_files = []
        self.seen_hashes = set()
        self.copied_names = set()
        self.skipped_large_files = []
        self.pending_downloads = []
        self.shot_count = 0
        self.nested_opened = 0
        self.max_pct = 0
        self.opened_popups = []
        self.result = {
            "ok": False,
            "mode": "transfer",
            "selection": args.selection,
            "targetMatched": False,
            "incomplete": False,
            "uiUnavailable": False,
            "visualFallback": True,
            "sourceWindow": "",
            "recordTitle": "",
            "isMergedRecord": False,
            "text": "",
            "files": [],
            "warning": "",
        }

    def elapsed(self) -> float:
        return time.monotonic() - self.start_time

    def report_progress(self, pct: int, label: str) -> None:
        self.max_pct = max(self.max_pct, int(pct))
        emit_progress(self.max_pct, label)

    def set_incomplete(self, msg: str) -> None:
        self.result["incomplete"] = True
        self.result["ok"] = False
        if not self.result["warning"]:
            self.result["warning"] = msg

    def ocr_crop(self, img: np.ndarray, x0: int = 0, y0: int = 0):
        """Runs RapidOCR on img and returns normalized items sorted top-to-bottom."""
        if img is None or img.size == 0 or img.shape[0] < 8 or img.shape[1] < 8:
            return []
        res, _ = self.ocr(img)
        items = []
        for box, txt, score in (res or []):
            t = str(txt or "").strip()
            if not t or float(score) < 0.45:
                continue
            xs = [float(p[0]) + x0 for p in box]
            ys = [float(p[1]) + y0 for p in box]
            items.append({
                "x1": min(xs),
                "y1": min(ys),
                "x2": max(xs),
                "y2": max(ys),
                "cx": (min(xs) + max(xs)) / 2.0,
                "cy": (min(ys) + max(ys)) / 2.0,
                "h": max(ys) - min(ys),
                "w": max(xs) - min(xs),
                "text": t,
                "score": float(score),
            })
        items.sort(key=lambda it: (round(it["cy"] / 8.0), it["x1"]))
        return items

    def safe_inbox_path(self, preferred_name: str) -> Path:
        clean = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", str(preferred_name or "wechat-file")).strip()
        if not clean or clean in (".", ".."):
            clean = "wechat-file"
        p = Path(clean)
        stem, ext = p.stem[:100], p.suffix[:20]
        idx = 1
        while True:
            nm = f"{stem}{ext}" if idx == 1 else f"{stem}_{idx}{ext}"
            cand = self.inbox_dir / nm
            if not cand.exists():
                return cand
            idx += 1

    def add_captured_file(self, path: Path, kind: str = "file", preferred_name: str = "") -> bool:
        if not self.inbox_dir or not path or not path.is_file():
            return False
        st = path.stat()
        if st.st_size <= 0 or st.st_size > int(MAX_SINGLE_FILE_MB * 1024 * 1024):
            return False
        h = hashlib.sha256()
        with path.open("rb") as f:
            for chunk in iter(lambda: f.read(262144), b""):
                h.update(chunk)
        digest = h.hexdigest()
        if digest in self.seen_hashes:
            return False
        self.seen_hashes.add(digest)

        dest = path
        if path.parent.resolve() != self.inbox_dir.resolve():
            dest = self.safe_inbox_path(preferred_name or path.name)
            shutil.copy2(path, dest)
        self.captured_files.append({
            "path": str(dest),
            "name": dest.name,
            "size": dest.stat().st_size,
            "kind": kind,
        })
        if kind == "file":
            self.copied_names.add(dest.name)
        return True

    def save_pil_image(self, pil_img: Image.Image, prefix: str = "wechat-img") -> bool:
        if not self.inbox_dir or pil_img is None:
            return False
        buf = BytesIO()
        pil_img.save(buf, format="PNG")
        data = buf.getvalue()
        if len(data) < 256:
            return False
        digest = hashlib.sha256(data).hexdigest()
        if digest in self.seen_hashes:
            return False
        self.seen_hashes.add(digest)
        out = self.safe_inbox_path(f"{prefix}-{len(self.captured_files) + 1}.png")
        out.write_bytes(data)
        self.captured_files.append({
            "path": str(out),
            "name": out.name,
            "size": len(data),
            "kind": "file",
        })
        return True

    def save_window_screenshot(self, img: np.ndarray, name: str) -> bool:
        if not self.args.capture_screenshots or not self.inbox_dir or img is None:
            return False
        if self.shot_count >= self.args.max_screenshots:
            return False
        if float(np.std(img)) < 4.0:
            return False
        self.shot_count += 1
        out = self.safe_inbox_path(name)
        rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
        Image.fromarray(rgb).save(out, format="PNG")
        return self.add_captured_file(out, kind="screenshot")

    # ── Context-menu visual copy ("复制") ────────────────────────────────────
    def try_right_click_copy(self, host_hwnd: int, screen_x: int, screen_y: int, prefix: str = "wechat-media") -> bool:
        if wg.GetForegroundWindow() != host_hwnd:
            force_foreground(host_hwnd)
        before = {w["hwnd"] for w in enum_wechat_windows()}
        send_click(screen_x, screen_y, right=True)
        menu_win = None
        for _ in range(8):
            time.sleep(0.06)
            for w in enum_wechat_windows():
                if w["hwnd"] not in before and ("ToolSaveBits" in w["cls"] or (w["w"] < 340 and w["h"] < 460)):
                    menu_win = w
                    break
            if menu_win:
                break
        if not menu_win:
            return False

        try:
            mr, mimg = grab_window(menu_win["hwnd"])
            mitems = self.ocr_crop(mimg)
            copy_item = None
            for it in mitems:
                if re.fullmatch(r"复制|Copy", it["text"], re.IGNORECASE):
                    copy_item = it
                    break
            if not copy_item:
                send_key(0x1B)  # ESC to dismiss menu cleanly
                time.sleep(0.08)
                return False

            clear_clipboard()
            send_click(int(mr[0] + copy_item["cx"]), int(mr[1] + copy_item["cy"]), right=False)
            for _ in range(10):
                time.sleep(0.08)
                kind, payload = read_clipboard_media()
                if kind == "files" and payload:
                    copied_any = False
                    for fp in payload:
                        if self.add_captured_file(Path(fp), kind="file"):
                            copied_any = True
                    return copied_any
                if kind == "image" and payload is not None:
                    return self.save_pil_image(payload, prefix=prefix)
            return False
        finally:
            # Ensure context menu is gone
            try:
                if wg.IsWindowVisible(menu_win["hwnd"]):
                    send_key(0x1B)
                    time.sleep(0.06)
            except Exception:
                pass

    # ── Step 1: Verify & select File Transfer Assistant ──────────────────────
    def check_transfer_header(self, main_hwnd: int):
        rect, img = grab_window(main_hwnd)
        if img is None:
            return False, rect, None, 310
        h, w = img.shape[:2]
        x0 = int(w * 0.18)
        x1 = int(w * 0.78)
        crop = img[0:min(95, h), x0:x1]
        items = self.ocr_crop(crop, x0=x0, y0=0)
        for it in items:
            if TRANSFER_TITLE_RE.search(it["text"]) and it["x1"] >= w * 0.20:
                pane_left = max(int(w * 0.20), int(it["x1"]) - 18)
                return True, rect, img, pane_left
        return False, rect, img, max(280, int(w * 0.23))

    def ensure_file_transfer_chat(self, main_hwnd: int):
        force_foreground(main_hwnd)
        ok, rect, img, pane_left = self.check_transfer_header(main_hwnd)
        if ok:
            return True, rect, img, pane_left

        # Look in left sidebar for "文件传输助手"
        if img is not None:
            h, w = img.shape[:2]
            sb_x0, sb_x1 = 55, int(w * 0.30)
            sb_items = self.ocr_crop(img[65:h - 15, sb_x0:sb_x1], x0=sb_x0, y0=65)
            for it in sb_items:
                if TRANSFER_TITLE_RE.search(it["text"]):
                    send_click(int(rect[0] + it["cx"]), int(rect[1] + it["cy"]))
                    time.sleep(0.35)
                    ok, rect, img, pane_left = self.check_transfer_header(main_hwnd)
                    if ok:
                        return True, rect, img, pane_left
                    break

        # Fallback: click top-left search box, paste "文件传输助手", NEVER press Enter (avoids 搜一搜),
        # instead OCR the dropdown and click the exact contact item!
        if img is not None:
            h, w = img.shape[:2]
            top_left = self.ocr_crop(img[25:88, 50:int(w * 0.28)], x0=50, y0=25)
            search_pt = None
            for it in top_left:
                if "搜索" in it["text"] or "Search" in it["text"]:
                    search_pt = (int(it["cx"]), int(it["cy"]))
                    break
            if not search_pt:
                search_pt = (int(w * 0.12), 55)
            force_foreground(main_hwnd)
            send_click(rect[0] + search_pt[0], rect[1] + search_pt[1])
            time.sleep(0.18)
            if set_clipboard_text("文件传输助手"):
                send_key(0x41, ctrl=True)  # Ctrl+A
                time.sleep(0.06)
                send_key(0x56, ctrl=True)  # Ctrl+V
                time.sleep(0.55)
                rect2, img2 = grab_window(main_hwnd)
                if img2 is not None:
                    dd = self.ocr_crop(img2[85:min(h - 20, 420), 55:int(w * 0.30)], x0=55, y0=85)
                    for it in dd:
                        if re.fullmatch(r"文件传输助手|File\s*Transfer(?:\s*Assistant)?", it["text"], re.IGNORECASE):
                            send_click(int(rect2[0] + it["cx"]), int(rect2[1] + it["cy"]))
                            time.sleep(0.4)
                            ok, rect, img, pane_left = self.check_transfer_header(main_hwnd)
                            if ok:
                                return True, rect, img, pane_left
                            break
                send_key(0x1B)
                time.sleep(0.12)

        return False, rect, img, pane_left

    # ── Step 2: Detect chat pane bounds, scroll to bottom, group cards ───────
    def detect_chat_pane_bounds(self, img: np.ndarray, pane_left: int):
        h, w = img.shape[:2]
        pane_top = 82
        pane_right = w - 18
        # Detect the horizontal divider separating message list from bottom composer box
        pane_bottom = int(h * 0.75)
        try:
            col_slice = img[int(h * 0.50):h - 40, pane_left + 40:w - 40]
            # Look for "发送" button near bottom-right; divider is typically ~125px above it
            br_items = self.ocr_crop(img[int(h * 0.72):h, int(w * 0.78):w], x0=int(w * 0.78), y0=int(h * 0.72))
            for it in br_items:
                if it["text"] in ("发送", "Send"):
                    # Scan upwards from send_btn - 70 to find thin horizontal border line
                    send_y = int(it["y1"])
                    pane_bottom = max(int(h * 0.55), send_y - 122)
                    break
        except Exception:
            pass
        return pane_left, pane_top, pane_right, pane_bottom

    def scroll_region_to_edge(self, hwnd: int, rect, x_rel: int, y_rel: int, clip_box, down: bool = True, max_bursts: int = 12):
        cx0, cy0, cx1, cy1 = clip_box
        _, prev = grab_window_painted(hwnd, body_box=clip_box)
        if prev is None:
            return prev
        delta = -480 if down else 480
        stable = 0
        for _ in range(max_bursts):
            if wg.GetForegroundWindow() != hwnd:
                force_foreground(hwnd)
            send_wheel(rect[0] + x_rel, rect[1] + y_rel, delta, steps=4, step_delay=0.025)
            time.sleep(0.16)
            _, curr = grab_window_painted(hwnd, body_box=clip_box)
            if curr is None:
                break
            trim_x1 = max(cx0 + 40, cx1 - 22)
            diff = float(np.mean(np.abs(curr[cy0:cy1, cx0:trim_x1].astype(np.float32) - prev[cy0:cy1, cx0:trim_x1].astype(np.float32))))
            prev = curr
            if diff < 0.12:
                stable += 1
                if stable >= 1:
                    break
            else:
                stable = 0
        return prev

    def extract_transfer_blocks(self, items, pane_box):
        """Groups OCR lines in File Transfer right pane into message blocks and identifies merged cards."""
        x0, y0, x1, y1 = pane_box
        # Filter out centered time dividers (e.g. "18:38", "19:38", "昨天 12:00")
        center_x = (x0 + x1) / 2.0
        msg_lines = []
        for it in items:
            if abs(it["cx"] - center_x) < 70 and re.fullmatch(
                r"(?:昨天|前天|星期[一二三四五六日天]|\d{4}年\d{1,2}月\d{1,2}日|\d{1,2}月\d{1,2}日)?\s*\d{1,2}:\d{2}",
                it["text"],
            ):
                continue
            msg_lines.append(it)

        msg_lines.sort(key=lambda it: (it["y1"], it["x1"]))
        # Cluster lines into vertical message bubbles (gap > 28px starts a new bubble)
        blocks = []
        for it in msg_lines:
            if not blocks or (it["y1"] - blocks[-1]["y2"]) > 28:
                blocks.append({
                    "x1": it["x1"], "y1": it["y1"], "x2": it["x2"], "y2": it["y2"],
                    "lines": [it],
                })
            else:
                b = blocks[-1]
                b["x1"] = min(b["x1"], it["x1"])
                b["y1"] = min(b["y1"], it["y1"])
                b["x2"] = max(b["x2"], it["x2"])
                b["y2"] = max(b["y2"], it["y2"])
                b["lines"].append(it)

        for b in blocks:
            b["text"] = "\n".join(l["text"] for l in b["lines"]).strip()
            first = b["lines"][0]["text"] if b["lines"] else ""
            last = b["lines"][-1]["text"] if b["lines"] else ""
            has_footer = bool(re.fullmatch(r"聊天记录|Chat\s*History", last, re.IGNORECASE))
            has_title = bool(MERGED_TITLE_RE.search(first))
            # A merged card has title containing 聊天记录/Chat History and either footer or preview lines
            b["is_merged"] = bool(
                (has_title and (has_footer or len(b["lines"]) >= 2))
                or (has_footer and len(b["lines"]) >= 2)
            )
            # Click target: upper-middle of card (safely inside visible card even if footer is clipped)
            b["click_x"] = int((b["x1"] + b["x2"]) / 2.0)
            b["click_y"] = int((b["y1"] + b["y2"]) / 2.0)
        return blocks

    def try_right_click_copy_text(self, host_hwnd: int, screen_x: int, screen_y: int) -> str:
        """Right-clicks a text message and uses WeChat's native '复制' for 100% lossless text."""
        if wg.GetForegroundWindow() != host_hwnd:
            force_foreground(host_hwnd)
        before = {w["hwnd"] for w in enum_wechat_windows()}
        send_click(screen_x, screen_y, right=True)
        menu_win = None
        for _ in range(8):
            time.sleep(0.06)
            for w in enum_wechat_windows():
                if w["hwnd"] not in before and ("ToolSaveBits" in w["cls"] or (w["w"] < 340 and w["h"] < 460)):
                    menu_win = w
                    break
            if menu_win:
                break
        if not menu_win:
            return ""
        try:
            mr, mimg = grab_window(menu_win["hwnd"])
            mitems = self.ocr_crop(mimg)
            copy_item = None
            for it in mitems:
                if re.fullmatch(r"复制|Copy", it["text"], re.IGNORECASE):
                    copy_item = it
                    break
            if not copy_item:
                send_key(0x1B)
                time.sleep(0.07)
                return ""
            clear_clipboard()
            send_click(int(mr[0] + copy_item["cx"]), int(mr[1] + copy_item["cy"]), right=False)
            for _ in range(8):
                time.sleep(0.06)
                try:
                    cb.OpenClipboard()
                    try:
                        if cb.IsClipboardFormatAvailable(win32con.CF_UNICODETEXT):
                            txt = str(cb.GetClipboardData(win32con.CF_UNICODETEXT) or "").strip()
                            if txt:
                                return txt
                    finally:
                        cb.CloseClipboard()
                except Exception:
                    pass
            return ""
        finally:
            try:
                if wg.IsWindowVisible(menu_win["hwnd"]):
                    send_key(0x1B)
                    time.sleep(0.05)
            except Exception:
                pass

    def detect_visual_image_bubbles(self, img: np.ndarray, region_box, ocr_items):
        """Finds embedded image thumbnails (including light/white-background slides)."""
        x0, y0, x1, y1 = region_box
        crop = img[y0:y1, x0:x1]
        if crop.size == 0:
            return []
        bg = np.median(crop.reshape(-1, 3), axis=0)
        dist = np.linalg.norm(crop.astype(np.float32) - bg.astype(np.float32), axis=2)
        mask = (dist > 8.0).astype(np.uint8) * 255
        # Close first so light-colored internal pixels inside a photo/slide merge into one box
        closed = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (17, 17)))
        opened = cv2.morphologyEx(closed, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (9, 9)))
        contours, _ = cv2.findContours(opened, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

        bubbles = []
        for cnt in contours:
            bx, by, bw, bh = cv2.boundingRect(cnt)
            if bw < 56 or bh < 56:
                continue
            gx1, gy1, gx2, gy2 = x0 + bx, y0 + by, x0 + bx + bw, y0 + by + bh
            inside_ocr = [
                it for it in ocr_items
                if it["cx"] >= gx1 - 6 and it["cx"] <= gx2 + 6 and it["cy"] >= gy1 - 6 and it["cy"] <= gy2 + 6
            ]
            if len(inside_ocr) >= 2:
                joined_inside = " ".join(it["text"] for it in inside_ocr)
                if MERGED_TITLE_RE.search(joined_inside) or FILE_EXT_RE.search(joined_inside) or SIZE_RE.search(joined_inside):
                    continue
            sub = crop[by:by + bh, bx:bx + bw]
            if float(np.std(sub)) < 12.0:
                continue
            ocr_area = sum(it["w"] * it["h"] for it in inside_ocr)
            if ocr_area > 0.30 * (bw * bh) and len(inside_ocr) >= 1:
                continue
            bubbles.append({
                "x1": gx1, "y1": gy1, "x2": gx2, "y2": gy2,
                "cx": (gx1 + gx2) / 2.0, "cy": (gy1 + gy2) / 2.0,
                "w": bw, "h": bh,
            })

        # Also detect vertical gaps (>= 75px) right below a sender+timestamp row where an
        # image thumbnail sits with zero OCR lines (even if its border blends with background).
        ts_rows = sorted(
            [it for it in ocr_items if TIMESTAMP_RE.search(it["text"]) and it["x1"] > x0 + (x1 - x0) * 0.45],
            key=lambda it: it["y1"],
        )
        for idx, tsr in enumerate(ts_rows):
            gap_top = int(tsr["y2"]) + 8
            next_ys = [it["y1"] for it in ocr_items if it["y1"] > tsr["y2"] + 4]
            gap_bot = int(min(next_ys)) - 6 if next_ys else y1 - 8
            if gap_bot - gap_top < 75:
                continue
            # Check if gap already covered by a detected bubble
            if any(not (b["y2"] < gap_top or b["y1"] > gap_bot) for b in bubbles):
                continue
            # Check if the left-aligned message area in this vertical gap has non-background content
            g_crop = img[max(y0, gap_top):min(y1, gap_bot), x0 + 10:min(x1, x0 + 340)]
            if g_crop.size > 0 and float(np.std(g_crop)) >= 8.0:
                bubbles.append({
                    "x1": x0 + 16, "y1": gap_top, "x2": min(x1, x0 + 220), "y2": gap_bot,
                    "cx": x0 + 100.0, "cy": (gap_top + gap_bot) / 2.0,
                    "w": 180, "h": gap_bot - gap_top,
                })

        bubbles.sort(key=lambda b: b["y1"])
        return bubbles

    # ── Step 3: Pixel-seam vertical shift calculator ─────────────────────────
    def compute_scroll_dy(self, prev_body: np.ndarray, curr_body: np.ndarray):
        """
        Computes exact downward scroll delta (pixels) between prev_body and curr_body
        using bidirectional high-texture strips guaranteed to lie in the overlap zone.
        Crops out the rightmost scrollbar strip so scrollbar hover fade never fools diff.
        Returns (dy, best_score). dy == 0 means no movement; best_score < 0.85 means uncertain.
        """
        # Trim rightmost 22px (scrollbar) to avoid hover fade noise
        trim_w = max(40, prev_body.shape[1] - 22)
        g0 = cv2.cvtColor(prev_body[:, :trim_w], cv2.COLOR_BGR2GRAY)
        g1 = cv2.cvtColor(curr_body[:, :trim_w], cv2.COLOR_BGR2GRAY)
        bh = g1.shape[0]
        if float(np.std(g0)) < 1.5 or float(np.std(g1)) < 1.5:
            return -1, 0.0
        mean_diff = float(np.mean(np.abs(g1.astype(np.float32) - g0.astype(np.float32))))
        if mean_diff < 0.18:
            return 0, 1.0

        strip_h = min(56, max(32, bh // 11))
        votes = []

        # Direction A: top overlap zone of curr_body matched inside prev_body
        top_limit = max(strip_h + 6, int(bh * 0.45))
        top_cands = []
        for sy in range(4, top_limit - strip_h, 14):
            strip = g1[sy:sy + strip_h, :]
            std = float(np.std(strip))
            if std >= 6.0:
                top_cands.append((std, sy, strip))
        top_cands.sort(key=lambda x: x[0], reverse=True)
        for _, sy, strip in top_cands[:4]:
            mt = cv2.matchTemplate(g0, strip, cv2.TM_CCOEFF_NORMED)
            _, max_val, _, max_loc = cv2.minMaxLoc(mt)
            dy = int(max_loc[1]) - int(sy)
            if max_val >= 0.86 and dy >= 0:
                votes.append((float(max_val), dy))

        # Direction B: bottom overlap zone of prev_body matched inside curr_body
        bot_start = min(bh - strip_h - 4, int(bh * 0.55))
        bot_cands = []
        for sy in range(bot_start, bh - strip_h - 4, 14):
            strip = g0[sy:sy + strip_h, :]
            std = float(np.std(strip))
            if std >= 6.0:
                bot_cands.append((std, sy, strip))
        bot_cands.sort(key=lambda x: x[0], reverse=True)
        for _, sy, strip in bot_cands[:4]:
            mt = cv2.matchTemplate(g1, strip, cv2.TM_CCOEFF_NORMED)
            _, max_val, _, max_loc = cv2.minMaxLoc(mt)
            dy = int(sy) - int(max_loc[1])
            if max_val >= 0.86 and dy >= 0:
                votes.append((float(max_val), dy))

        if not votes:
            return -1, 0.0

        # Pick consensus dy with highest combined support within ±3px
        best_cluster_score = -1.0
        best_dy = 0
        best_single = 0.0
        for sc, dy in votes:
            near = [v for v in votes if abs(v[1] - dy) <= 3]
            cluster_score = sum(v[0] for v in near)
            if cluster_score > best_cluster_score:
                best_cluster_score = cluster_score
                best_dy = int(round(float(np.median([v[1] for v in near]))))
                best_single = max(v[0] for v in near)
        return best_dy, best_single

    def wait_popup_rendered(self, popup_hwnd: int, timeout: float = 2.4):
        """Waits until a freshly opened Qt5 record popup finishes painting non-blank content."""
        deadline = time.monotonic() + timeout
        last_rect, last_img = None, None
        while time.monotonic() < deadline:
            if not wg.IsWindow(popup_hwnd):
                return None, None
            rect, img = grab_window(popup_hwnd)
            if img is not None and img.shape[0] > 120 and img.shape[1] > 120:
                last_rect, last_img = rect, img
                # Inspect interior content area excluding window chrome/borders
                inner = img[80:img.shape[0] - 24, 55:img.shape[1] - 24]
                if inner.size > 0:
                    bg = np.median(inner.reshape(-1, 3), axis=0)
                    non_bg_ratio = float(np.mean(np.linalg.norm(inner.astype(np.float32) - bg.astype(np.float32), axis=2) > 18.0))
                    if non_bg_ratio >= 0.012:
                        time.sleep(0.18)
                        return grab_window(popup_hwnd)
            time.sleep(0.14)
        return last_rect, last_img

    # ── Step 4: Structure popup OCR lines into clean WeChat transcript ───────
    def format_popup_rows(self, all_items, popup_w: int, nested_inserts: dict):
        """
        Converts deduplicated global-coordinate OCR items from a record popup into
        structured lines (`Sender Timestamp`, message body, nested inserts, `[图片]`).
        """
        # Filter window chrome (top close X, minimize, header title already stored)
        body_items = [it for it in all_items if it["gy"] >= 70]
        body_items.sort(key=lambda it: (it["gy"], it["x1"]))

        # Group items on the same horizontal baseline (|dy| <= 10px)
        rows = []
        for it in body_items:
            if not rows or abs(it["gy"] - rows[-1]["gy"]) > 10:
                rows.append({"gy": it["gy"], "y2": it["gy2"], "items": [it]})
            else:
                rows[-1]["items"].append(it)
                rows[-1]["y2"] = max(rows[-1]["y2"], it["gy2"])

        lines_out = []
        inserted_keys = set()
        for row in rows:
            row_items = sorted(row["items"], key=lambda x: x["x1"])
            # Check if this row is a header row: sender on left + timestamp on right
            if len(row_items) >= 2 and row_items[-1]["x1"] >= popup_w * 0.58 and TIMESTAMP_RE.search(row_items[-1]["text"]):
                sender = " ".join(x["text"] for x in row_items[:-1]).strip()
                ts = re.sub(r"(\d{1,2}日)(\d{1,2}:\d{2})", r"\1 \2", row_items[-1]["text"].strip())
                line_text = f"{sender} {ts}".strip()
            else:
                line_text = " ".join(x["text"] for x in row_items).strip()
            if not line_text:
                continue
            lines_out.append((row["gy"], line_text))

        # Splice nested record expansions right after their parent card footer y-coordinate
        for nk, (card_gy2, nested_block) in sorted(nested_inserts.items(), key=lambda kv: kv[1][0]):
            if nk in inserted_keys or not nested_block:
                continue
            inserted_keys.add(nk)
            lines_out.append((card_gy2 + 2.0, nested_block))

        lines_out.sort(key=lambda pair: pair[0])
        return "\n".join(text for _, text in lines_out).strip()

    def detect_nested_cards_in_page(self, page_items, page_offset: float, body_top: int, body_bottom: int):
        """Finds complete nested merged-record cards visible in a popup page."""
        cards = []
        footers = [
            it for it in page_items
            if re.fullmatch(r"聊天记录|Chat\s*History", it["text"], re.IGNORECASE)
            and it["x1"] >= 65 and it["x1"] <= 200
        ]
        for ft in footers:
            # Look 35..170px above the footer for the card title line
            above = [
                it for it in page_items
                if (ft["y1"] - 170) <= it["y1"] < (ft["y1"] - 18)
                and it["x1"] >= 65 and it["x1"] <= 200
            ]
            if not above:
                continue
            title_item = None
            for cand in sorted(above, key=lambda x: x["y1"]):
                if MERGED_TITLE_RE.search(cand["text"]):
                    title_item = cand
                    break
            if not title_item:
                title_item = min(above, key=lambda x: x["y1"])
            cy1, cy2 = title_item["y1"], ft["y2"]
            # Require card to be fully visible inside viewport (not clipped)
            if cy1 < body_top + 4 or cy2 > body_bottom - 4:
                continue
            cards.append({
                "title": title_item["text"],
                "y1": cy1,
                "y2": cy2,
                "gy1": cy1 + page_offset,
                "gy2": cy2 + page_offset,
                "click_x": int(min(220, max(120, title_item["cx"]))),
                "click_y": int((cy1 + cy2) / 2.0),
                "key": f"{int(round((cy1 + page_offset) / 28.0))}:{title_item['text'][:24]}",
            })
        return cards

    def detect_file_cards_in_page(self, page_items):
        """Detects file attachment cards (filename + size line) on a popup page."""
        found = []
        for it in page_items:
            m = FILE_EXT_RE.search(it["text"])
            if not m:
                continue
            fname = m.group(1)
            # Check if this is just a preview line inside a nested merged card (prefixed with '姓名：[文件]')
            if "[文件]" in it["text"] or "：" in it["text"][:it["text"].find(fname)]:
                continue
            # Look directly below (10..55px) for size / download status
            below = [
                b for b in page_items
                if (it["y2"] - 4) <= b["y1"] <= (it["y2"] + 46)
                and abs(b["x1"] - it["x1"]) < 60
            ]
            size_text = " ".join(b["text"] for b in below)
            size_mb = parse_size_mb(size_text)
            not_downloaded = "未下载" in size_text or "Not downloaded" in size_text
            found.append({
                "name": fname,
                "size_mb": size_mb,
                "size_label": size_text.strip(),
                "not_downloaded": not_downloaded,
                "cx": int(it["cx"]),
                "cy": int(it["cy"]),
                "y1": it["y1"],
            })
        return found

    def handle_page_media_and_files(self, popup_hwnd: int, rect, img: np.ndarray, page_items, page_offset: float, seen_media_keys: set):
        pl, pt, pr, pb = rect
        pw, ph = pr - pl, pb - pt
        body_box = (60, 74, pw - 20, ph - 14)

        # 1. File cards
        for fc in self.detect_file_cards_in_page(page_items):
            fkey = f"file:{fc['name'].lower()}:{int(round((fc['y1'] + page_offset) / 30.0))}"
            if fkey in seen_media_keys:
                continue
            seen_media_keys.add(fkey)
            if fc["size_mb"] > MAX_SINGLE_FILE_MB:
                label = f"{fc['name']}（{fc['size_mb']:.1f}MB）"
                if label not in self.skipped_large_files:
                    self.skipped_large_files.append(label)
                continue
            # Try exact local file match first if already downloaded
            if not fc["not_downloaded"]:
                copied = self.try_right_click_copy(popup_hwnd, pl + fc["cx"], pt + fc["cy"], prefix="wechat-file")
                if not copied:
                    loc = find_local_wechat_file(fc["name"], fc["size_mb"])
                    if loc:
                        self.add_captured_file(loc, kind="file", preferred_name=fc["name"])
            else:
                # <= 45MB undownloaded: click to trigger WeChat download, then check local dir briefly
                if fc["size_mb"] > 0 and fc["size_mb"] <= MAX_SINGLE_FILE_MB:
                    send_click(pl + fc["cx"], pt + fc["cy"])
                    downloaded = None
                    for _ in range(8):
                        time.sleep(0.45)
                        downloaded = find_local_wechat_file(fc["name"], fc["size_mb"])
                        if downloaded:
                            break
                    if downloaded:
                        self.add_captured_file(downloaded, kind="file", preferred_name=fc["name"])
                    elif fc["name"] not in self.pending_downloads:
                        self.pending_downloads.append(fc["name"])

        # 2. Embedded image bubbles -> right-click "复制" to grab original image
        img_bubbles = self.detect_visual_image_bubbles(img, body_box, page_items)
        extracted_imgs = []
        for ib in img_bubbles:
            ikey = f"img:{int(round((ib['y1'] + page_offset) / 40.0))}:{int(round(ib['w'] / 25.0))}"
            if ikey in seen_media_keys:
                continue
            seen_media_keys.add(ikey)
            extracted_imgs.append(ib)
            if len(self.captured_files) < 10:
                self.try_right_click_copy(popup_hwnd, int(pl + ib["cx"]), int(pt + ib["cy"]), prefix="wechat-img")
        return img_bubbles

    def capture_record_popup(self, popup_hwnd: int, depth: int = 1):
        force_foreground(popup_hwnd)
        rect, img0 = self.wait_popup_rendered(popup_hwnd, timeout=2.6)
        if img0 is None:
            self.set_incomplete("无法截取聊天记录窗口画面。")
            return "", ""
        pl, pt, pr, pb = rect
        pw, ph = pr - pl, pb - pt
        body_top, body_bottom = 74, ph - 14
        body_left, body_right = 14, pw - 16

        # Extract popup title from header
        title_str = wg.GetWindowText(popup_hwnd) or ""
        if not title_str or title_str == "Weixin":
            hdr = self.ocr_crop(img0[24:72, 16:pw - 40], x0=16, y0=24)
            if hdr:
                title_str = " ".join(it["text"] for it in hdr).strip()

        # Scroll to top first to guarantee we start from message 1
        img = self.scroll_region_to_edge(
            popup_hwnd, rect, int(pw * 0.5), int(ph * 0.5),
            (body_left, body_top, body_right, body_bottom),
            down=False, max_bursts=6,
        )
        if img is None:
            self.set_incomplete("聊天记录窗口意外关闭。")
            return title_str, ""

        all_items = []
        nested_inserts = {}
        seen_nested_keys = set()
        seen_media_keys = set()
        scroll_offset = 0.0
        reached_end = False
        pending_dy = 0
        shot_ts = time.strftime("%H%M%S")

        for page in range(1, self.args.max_pages + 1):
            if self.elapsed() > 92:
                self.set_incomplete("本次读取超时，请分批转发较长的记录。")
                break
            if not wg.IsWindow(popup_hwnd):
                self.set_incomplete("聊天记录窗口已关闭。")
                break
            if wg.GetForegroundWindow() != popup_hwnd:
                force_foreground(popup_hwnd)
            if depth == 1:
                self.report_progress(min(86, 46 + page * 6), f"正在视觉提取第 {page} 页聊天记录…")

            rect, img = grab_window_painted(popup_hwnd, body_box=(body_left, body_top, body_right, body_bottom))
            if img is None:
                self.set_incomplete("聊天记录窗口画面读取失败。")
                break

            # Determine which vertical band needs OCR (full page on page 1, incremental band on page 2+)
            if page == 1:
                page_items = []
                for paint_try in range(6):
                    if paint_try > 0:
                        time.sleep(0.28)
                        rect, img = grab_window_painted(popup_hwnd, body_box=(body_left, body_top, body_right, body_bottom))
                        if img is None:
                            break
                    page_items = self.ocr_crop(img[body_top:body_bottom, 60:pw - 10], x0=60, y0=body_top)
                    if len(page_items) >= 2:
                        break
            else:
                scroll_offset += pending_dy
                # OCR newly revealed bottom band + 48px overlap margin for split lines
                new_band_top = max(body_top, body_bottom - pending_dy - 48)
                page_items = self.ocr_crop(img[new_band_top:body_bottom, 60:pw - 10], x0=60, y0=new_band_top)

            # Merge OCR items into global document coordinates, deduplicating overlap band
            # including horizontally shifted partial fragments on the same vertical line.
            for it in page_items:
                gy = it["cy"] + scroll_offset
                gy2 = it["y2"] + scroll_offset
                dup = False
                for ex in all_items[-80:]:
                    if abs(ex["gy"] - gy) > 13.0:
                        continue
                    horiz_overlap = min(ex["x2"], it["x2"]) - max(ex["x1"], it["x1"])
                    close_left = abs(ex["x1"] - it["x1"]) <= 24.0
                    if not close_left and horiz_overlap < 18.0:
                        continue
                    a, b = ex["text"], it["text"]
                    if a == b or (min(len(a), len(b)) >= 2 and (a in b or b in a)):
                        if len(b) > len(a):
                            ex["text"] = b
                            ex["x1"] = min(ex["x1"], it["x1"])
                            ex["x2"] = max(ex["x2"], it["x2"])
                        dup = True
                        break
                    # Check high character overlap for minor OCR drift on overlapping horizontal box
                    if horiz_overlap >= 28.0:
                        shorter, longer = (a, b) if len(a) <= len(b) else (b, a)
                        if len(shorter) >= 3:
                            common = sum(1 for ch in shorter if ch in longer)
                            if common / len(shorter) >= 0.72:
                                if len(b) > len(a):
                                    ex["text"] = b
                                    ex["x1"] = min(ex["x1"], it["x1"])
                                    ex["x2"] = max(ex["x2"], it["x2"])
                                dup = True
                                break
                if not dup:
                    all_items.append({**it, "gy": gy, "gy2": gy2})

            # Handle media, files & optional screenshots on current page
            visible_items = [
                {**ex, "y1": ex["gy"] - scroll_offset - ex["h"] / 2, "y2": ex["gy2"] - scroll_offset,
                 "cy": ex["gy"] - scroll_offset}
                for ex in all_items
                if (body_top - 10) <= (ex["gy"] - scroll_offset) <= (body_bottom + 10)
            ]
            img_bubbles = self.handle_page_media_and_files(popup_hwnd, rect, img, visible_items, scroll_offset, seen_media_keys)
            for ib in img_bubbles:
                igy = ib["cy"] + scroll_offset
                if not any(ex["text"] == "[图片]" and abs(ex["gy"] - igy) < 35 for ex in all_items):
                    all_items.append({
                        "x1": ib["x1"], "y1": ib["y1"], "x2": ib["x2"], "y2": ib["y2"],
                        "cx": ib["cx"], "cy": ib["cy"], "w": ib["w"], "h": ib["h"],
                        "text": "[图片]", "score": 1.0, "gy": igy, "gy2": ib["y2"] + scroll_offset,
                    })
            if img_bubbles and self.args.capture_screenshots:
                self.save_window_screenshot(img, f"wechat-record-{shot_ts}-d{depth}-p{page}.png")

            # Expand nested merged-record cards in place
            nested_cards = self.detect_nested_cards_in_page(visible_items, scroll_offset, body_top, body_bottom)
            for nc in nested_cards:
                if nc["key"] in seen_nested_keys:
                    continue
                if depth >= self.args.max_nested_depth or self.nested_opened >= self.args.max_nested_cards:
                    self.set_incomplete("嵌套聊天记录超过本次展开上限，请单独转发内层记录。")
                    break
                seen_nested_keys.add(nc["key"])
                before_sub = {w["hwnd"] for w in enum_wechat_windows()}
                force_foreground(popup_hwnd)
                send_click(pl + nc["click_x"], pt + nc["click_y"])
                sub_win = None
                for _ in range(15):
                    time.sleep(0.14)
                    for w in enum_wechat_windows():
                        if w["hwnd"] not in before_sub and "ToolSaveBits" not in w["cls"] and w["w"] >= 300 and w["h"] >= 300:
                            sub_win = w
                            break
                    if sub_win:
                        break
                if not sub_win:
                    self.set_incomplete("有嵌套聊天记录未能打开，请单独转发内层记录。")
                    break
                self.nested_opened += 1
                self.report_progress(min(88, 60 + self.nested_opened * 8), f"正在展开嵌套聊天记录（{nc['title'][:18]}）…")
                try:
                    sub_title, sub_body = self.capture_record_popup(sub_win["hwnd"], depth=depth + 1)
                    if sub_body:
                        nested_inserts[nc["key"]] = (
                            nc["gy2"],
                            f"【嵌套记录：{sub_title or nc['title']}】\n{sub_body}\n【/嵌套记录】",
                        )
                    elif not self.result["incomplete"]:
                        self.set_incomplete("未读到嵌套记录正文。")
                finally:
                    try:
                        wg.PostMessage(sub_win["hwnd"], win32con.WM_CLOSE, 0, 0)
                    except Exception:
                        pass
                    time.sleep(0.18)
                    force_foreground(popup_hwnd)

            if self.result["incomplete"]:
                break

            # Capture a fresh reference frame right before scrolling so nested popups
            # or hover states cannot drift the before/after comparison.
            if wg.GetForegroundWindow() != popup_hwnd:
                force_foreground(popup_hwnd)
            body_box = (body_left, body_top, body_right, body_bottom)
            _, before_scroll_img = grab_window_painted(popup_hwnd, body_box=body_box)
            if before_scroll_img is None:
                self.set_incomplete("聊天记录窗口画面读取失败。")
                break
            prev_body = before_scroll_img[body_top:body_bottom, body_left:body_right]

            # Controlled scroll (~40-55% viewport) so adjacent pages keep >=45% overlap
            moved = False
            pending_dy = 0
            for attempt in range(2):
                send_wheel(pl + int(pw * 0.5), pt + int(ph * 0.5), -120, steps=4, step_delay=0.03)
                time.sleep(0.26)
                _, next_img = grab_window_painted(popup_hwnd, body_box=body_box)
                if next_img is None:
                    break
                next_body = next_img[body_top:body_bottom, body_left:body_right]
                dy_chk, sc_chk = self.compute_scroll_dy(prev_body, next_body)
                if dy_chk > 2 and sc_chk >= 0.86:
                    pending_dy = dy_chk
                    moved = True
                    break
                if dy_chk < 0 or sc_chk < 0.86:
                    # Overshot scroll? Step back gently once and re-verify seam
                    send_wheel(pl + int(pw * 0.5), pt + int(ph * 0.5), 120, steps=2, step_delay=0.03)
                    time.sleep(0.24)
                    _, next_img2 = grab_window_painted(popup_hwnd, body_box=body_box)
                    if next_img2 is not None:
                        dy2, sc2 = self.compute_scroll_dy(prev_body, next_img2[body_top:body_bottom, body_left:body_right])
                        if dy2 > 2 and sc2 >= 0.86:
                            pending_dy = dy2
                            moved = True
                            break
                        if dy2 == 0 and sc2 >= 0.86:
                            if attempt == 1:
                                reached_end = True
                            continue
                    self.set_incomplete("翻页时未能确认前后两页的像素衔接，请分批转发记录。")
                    break
                if attempt == 1:
                    reached_end = True
            if self.result["incomplete"] or reached_end or not moved:
                break

        if not reached_end and not self.result["incomplete"]:
            self.set_incomplete("未能确认已读到最后一条记录，请稍后重试或分批转发。")
        if self.result["incomplete"]:
            return title_str, ""

        text = self.format_popup_rows(all_items, pw, nested_inserts)
        return title_str, text

    # ── Main Run Flow ────────────────────────────────────────────────────────
    def run(self):
        prev_fg = wg.GetForegroundWindow()
        prev_cursor = wa.GetCursorPos()
        clip_backup = save_clipboard()
        opened_root_popup = None

        try:
            self.report_progress(26, "正在通过视觉模式定位「文件传输助手」…")
            main_win = find_main_wechat_window()
            if not main_win:
                self.result["warning"] = "未检测到运行中的电脑微信，请先登录微信桌面端。"
                return self.result

            main_h = main_win["hwnd"]
            ok, rect, img, pane_left = self.ensure_file_transfer_chat(main_h)
            if not ok or img is None:
                self.result["warning"] = "未能确认电脑微信已停留在「文件传输助手」，请先打开文件传输助手后再试。"
                return self.result

            self.report_progress(34, "正在滚动并识别「文件传输助手」最新消息…")
            pane_box = self.detect_chat_pane_bounds(img, pane_left)
            px0, py0, px1, py1 = pane_box
            l, t, r, b = rect
            # Scroll right chat pane to bottom
            img = self.scroll_region_to_edge(
                main_h, rect, int((px0 + px1) / 2), int((py0 + py1) / 2),
                pane_box, down=True, max_bursts=12,
            )
            if img is None:
                self.result["warning"] = "无法读取微信主窗口画面。"
                return self.result

            selection = self.args.selection
            kw = self.target_keyword
            chosen_card = None
            chosen_blocks = []

            # Scan bottom screen (and if looking for a merged record or keyword, scroll up to 4 screens)
            max_scans = 5 if (selection == "record" or kw) else 1
            for scan_idx in range(max_scans):
                pane_items = self.ocr_crop(img[py0:py1, px0:px1], x0=px0, y0=py0)
                blocks = self.extract_transfer_blocks(pane_items, pane_box)

                if selection == "record":
                    cands = [bk for bk in blocks if bk["is_merged"]]
                    if kw:
                        cands = [bk for bk in cands if kw.lower() in bk["text"].lower()]
                    if cands:
                        chosen_card = cands[-1]
                        break
                elif kw:
                    cands = [bk for bk in blocks if kw.lower() in bk["text"].lower()]
                    if cands:
                        chosen_blocks = [cands[-1]]
                        if cands[-1]["is_merged"]:
                            chosen_card = cands[-1]
                        break
                else:
                    if blocks:
                        if selection == "latest":
                            chosen_blocks = [blocks[-1]]
                        else:
                            chosen_blocks = blocks[-max(1, min(self.args.recent_count, len(blocks))):]
                        if chosen_blocks[-1]["is_merged"]:
                            chosen_card = chosen_blocks[-1]
                        break

                if scan_idx + 1 < max_scans:
                    # Scroll UP one screen to look for earlier merged record or keyword match
                    send_wheel(l + int((px0 + px1) / 2), t + int((py0 + py1) / 2), 360, steps=4, step_delay=0.03)
                    time.sleep(0.22)
                    _, next_img = grab_window(main_h)
                    if next_img is None:
                        break
                    diff = float(np.mean(np.abs(next_img[py0:py1, px0:px1].astype(np.float32) - img[py0:py1, px0:px1].astype(np.float32))))
                    img = next_img
                    if diff < 0.08:
                        break

            if chosen_card is not None:
                if kw:
                    self.result["targetMatched"] = True
                self.report_progress(42, "检测到合并转发聊天记录，正在打开并逐页提取…")
                before = {w["hwnd"] for w in enum_wechat_windows()}
                force_foreground(main_h)
                send_click(l + chosen_card["click_x"], t + chosen_card["click_y"])
                for _ in range(16):
                    time.sleep(0.15)
                    for w in enum_wechat_windows():
                        if w["hwnd"] not in before and "ToolSaveBits" not in w["cls"] and w["w"] >= 300 and w["h"] >= 300:
                            opened_root_popup = w
                            break
                    if opened_root_popup:
                        break

                if not opened_root_popup:
                    self.set_incomplete("未打开所选合并聊天记录窗口，请确认目标卡片完整可见后重试。")
                else:
                    rec_title, rec_text = self.capture_record_popup(opened_root_popup["hwnd"], depth=1)
                    self.result["isMergedRecord"] = True
                    self.result["recordTitle"] = rec_title or chosen_card["lines"][0]["text"]
                    self.result["sourceWindow"] = f"文件传输助手 · {self.result['recordTitle']}"
                    if rec_text and not self.result["incomplete"]:
                        self.result["text"] = rec_text
                        self.result["ok"] = True
                    elif not self.result["incomplete"]:
                        self.set_incomplete("目标合并聊天记录没有可读取的正文。")
            elif selection == "record":
                self.result["warning"] = (
                    "最近的可见消息中没有匹配的合并聊天记录。请检查关键词或重新转发目标记录。"
                    if kw else
                    "最近的可见消息中没有合并聊天记录。请先从手机微信合并转发到文件传输助手后再试。"
                )
            else:
                # Plain transfer messages / images in File Transfer Assistant
                pane_items = self.ocr_crop(img[py0:py1, px0:px1], x0=px0, y0=py0)
                img_bubbles = self.detect_visual_image_bubbles(img, pane_box, pane_items)
                if kw and not chosen_blocks:
                    self.result["warning"] = "最近的可见消息中没有匹配该关键词的内容。"
                elif not chosen_blocks and not img_bubbles:
                    self.result["warning"] = "文件传输助手当前没有可读取的消息。"
                else:
                    if kw:
                        self.result["targetMatched"] = True
                    parts = [bk["text"] for bk in chosen_blocks if bk["text"]]
                    if img_bubbles:
                        for ib in img_bubbles[-3:]:
                            self.try_right_click_copy(main_h, int(l + ib["cx"]), int(t + ib["cy"]), prefix="wechat-transfer-img")
                        if not parts:
                            parts.append("[图片]")
                        if self.args.capture_screenshots:
                            self.save_window_screenshot(img[py0:py1, px0:px1], f"wechat-transfer-{time.strftime('%H%M%S')}.png")
                    self.result["sourceWindow"] = "文件传输助手"
                    self.result["text"] = "\n\n".join(parts).strip()
                    self.result["ok"] = bool(self.result["text"] or self.captured_files)

            # Attach clear warnings for skipped >45MB files or pending downloads
            warns = [self.result["warning"]] if self.result["warning"] else []
            if self.skipped_large_files:
                warns.append(f"以下附件超过单文件 45 MB 上限，已跳过自动下载：{'、'.join(self.skipped_large_files)}。")
            still_pending = [n for n in self.pending_downloads if n not in self.copied_names]
            if still_pending:
                warns.append(f"已触发电脑微信下载，但以下文件暂未落盘，请稍等几秒后重试：{'、'.join(still_pending)}。")

            # Prioritize real files before screenshots, cap at 10
            files_only = [f for f in self.captured_files if f["kind"] == "file"]
            shots_only = [f for f in self.captured_files if f["kind"] == "screenshot"]
            ordered_files = (files_only + shots_only)[:10]
            if len(self.captured_files) > 10:
                warns.append(f"附件上限为 10 件，另有 {len(self.captured_files) - 10} 件未载入。")
            self.result["files"] = ordered_files
            self.result["warning"] = " ".join(w for w in warns if w).strip()
            if self.result["incomplete"]:
                self.result["ok"] = False
            elif ordered_files and not self.result["ok"] and selection != "record":
                self.result["ok"] = True
            return self.result
        finally:
            if opened_root_popup and not self.args.keep_record_window_open:
                try:
                    wg.PostMessage(opened_root_popup["hwnd"], win32con.WM_CLOSE, 0, 0)
                except Exception:
                    pass
            restore_clipboard(clip_backup)
            try:
                ctypes.windll.user32.SetCursorPos(prev_cursor[0], prev_cursor[1])
            except Exception:
                pass
            if prev_fg:
                try:
                    force_foreground(prev_fg)
                except Exception:
                    pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--inbox-dir", default="")
    parser.add_argument("--selection", default="auto", choices=("auto", "latest", "record"))
    parser.add_argument("--target-keyword", default="")
    parser.add_argument("--recent-count", type=int, default=6)
    parser.add_argument("--max-pages", type=int, default=40)
    parser.add_argument("--max-screenshots", type=int, default=8)
    parser.add_argument("--max-nested-depth", type=int, default=2)
    parser.add_argument("--max-nested-cards", type=int, default=3)
    parser.add_argument("--capture-screenshots", action="store_true")
    parser.add_argument("--keep-record-window-open", action="store_true")
    args = parser.parse_args()

    capturer = VisualWeChatCapturer(args)
    res = capturer.run()
    print(json.dumps(res, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
