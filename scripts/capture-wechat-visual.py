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

# PC-local WeChat files stay on local disk (never HTTP-uploaded from phone),
# so never reject or skip a file solely because of file size.
FAST_HASH_THRESHOLD_BYTES = 32 * 1024 * 1024
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"}
FILE_EXT_RE = re.compile(
    r"([^\r\n\\/:*?\"<>|\[\]]{1,140}\.(?:pptx?|docx?|xlsx?|pdf|zip|rar|7z|tar|gz|txt|md|csv|mp4|mov|mkv|avi|webm|m4v|mp3|m4a|wav|aac|flac|ogg|png|jpe?g|webp|gif|psd|ai|fig|json|py|js|ts|html?|css))",
    re.IGNORECASE,
)
SIZE_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:([KMG])B?|(B))(?![A-Za-z])", re.IGNORECASE)
TIME_DIVIDER_RE = re.compile(
    r"^(?:昨天|前天|今天|星期[一二三四五六日天]|周[一二三四五六日天]|\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{1,2}\s*月\s*\d{1,2}\s*日)?\s*\d{1,2}:\d{2}(?::\d{2})?$"
)
TIMESTAMP_RE = re.compile(
    r"(?:\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{1,2}\s*月\s*\d{1,2}\s*日|昨天|前天|星期[一二三四五六日天]|周[一二三四五六日天])?\s*\d{1,2}:\d{2}"
)
MERGED_TITLE_RE = re.compile(r"(?:聊天记录|Chat\s*History)", re.IGNORECASE)
TRANSFER_TITLE_RE = re.compile(r"文件传输助手|File\s*Transfer", re.IGNORECASE)


def emit_progress(pct: int, label: str, extra: dict = None) -> None:
    data = {"pct": max(0, min(100, int(pct))), "label": str(label)}
    if isinstance(extra, dict):
        for k, v in extra.items():
            if v is not None:
                data[k] = v
    payload = json.dumps(data, ensure_ascii=False)
    print(f"@@PROGRESS@@ {payload}", flush=True)


def format_mb_human(num_bytes: float) -> str:
    if num_bytes < 1024 * 1024:
        return f"{max(0.0, num_bytes / 1024.0):.0f} KB"
    if num_bytes >= 1024 * 1024 * 1024:
        return f"{num_bytes / (1024.0 * 1024.0 * 1024.0):.2f} GB"
    return f"{num_bytes / (1024.0 * 1024.0):.1f} MB"


def compute_fast_file_fingerprint(path: Path, size: int) -> str:
    """Full SHA-256 for files <= 32MB; 3-point sampled 1MB SHA-256 + size for huge files (<2ms even for multi-GB)."""
    h = hashlib.sha256()
    if size <= FAST_HASH_THRESHOLD_BYTES:
        with path.open("rb") as f:
            for chunk in iter(lambda: f.read(1048576), b""):
                h.update(chunk)
        return f"full:{h.hexdigest()}"
    h.update(f"sampled:{size}:".encode("ascii"))
    sample_len = 1048576
    with path.open("rb") as f:
        h.update(f.read(sample_len))
        mid = max(0, (size // 2) - (sample_len // 2))
        f.seek(mid)
        h.update(f.read(sample_len))
        f.seek(max(0, size - sample_len))
        h.update(f.read(sample_len))
    return f"sampled:{size}:{h.hexdigest()}"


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
def get_wechat_account_dirs():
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
    wx_dirs = []
    for r in roots:
        found = sorted(
            [d for d in r.glob("wxid_*") if d.is_dir()],
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )[:2]
        for wd in found:
            if wd not in wx_dirs:
                wx_dirs.append(wd)
    return wx_dirs


def get_wechat_file_dirs():
    dirs = []
    for wd in get_wechat_account_dirs():
        for rel in ("msg/file", "msg/video", "FileStorage/File", "FileStorage/Video"):
            full = wd / rel
            if full.is_dir():
                dirs.append(full)
    return dirs


def iter_wechat_record_attach_files():
    """Fast targeted scan of Weixin 4.x merged-record file folders: msg/attach/<chat>/<YYYY-MM>/Rec/<rec>/F/<slot>/*."""
    for wd in get_wechat_account_dirs():
        attach_root = wd / "msg" / "attach"
        if not attach_root.is_dir():
            continue
        try:
            for chat_dir in attach_root.iterdir():
                if not chat_dir.is_dir():
                    continue
                try:
                    for month_dir in chat_dir.iterdir():
                        rec_dir = month_dir / "Rec"
                        if not rec_dir.is_dir():
                            continue
                        try:
                            for rec_item in rec_dir.iterdir():
                                f_dir = rec_item / "F"
                                if not f_dir.is_dir():
                                    continue
                                for root, _, files in os.walk(f_dir):
                                    for fn in files:
                                        yield Path(root) / fn
                        except Exception:
                            pass
                except Exception:
                    pass
        except Exception:
            pass


def snapshot_active_temp_files() -> dict:
    """Returns {lower_path: size_bytes} for Weixin 4.x RecTmp/Temp and msg/file temp files."""
    snap = {}
    for wd in get_wechat_account_dirs():
        cache_root = wd / "cache"
        if cache_root.is_dir():
            try:
                for month_dir in sorted(cache_root.iterdir(), key=lambda p: p.name, reverse=True)[:2]:
                    msg_dir = month_dir / "Message"
                    if not msg_dir.is_dir():
                        continue
                    for chat_dir in msg_dir.iterdir():
                        rectmp = chat_dir / "RecTmp"
                        if not rectmp.is_dir():
                            continue
                        try:
                            for sub in rectmp.iterdir():
                                tdir = sub / "Temp"
                                if not tdir.is_dir():
                                    continue
                                for f in tdir.iterdir():
                                    try:
                                        if f.is_file():
                                            snap[str(f).lower()] = f.stat().st_size
                                    except Exception:
                                        pass
                        except Exception:
                            pass
            except Exception:
                pass
        for rel in ("msg/file", "msg/video"):
            d = wd / rel
            if not d.is_dir():
                continue
            try:
                for mdir in sorted(d.iterdir(), key=lambda p: p.name, reverse=True)[:2]:
                    if not mdir.is_dir():
                        continue
                    for f in mdir.iterdir():
                        try:
                            if f.is_file() and re.search(r"\.(?:tmp|part|crdownload|downloading)$", f.name, re.IGNORECASE):
                                snap[str(f).lower()] = f.stat().st_size
                        except Exception:
                            pass
            except Exception:
                pass
    return snap


def compute_temp_download_delta(before_snap: dict) -> int:
    """Computes total bytes written into new or growing WeChat temp download files since before_snap."""
    cur = snapshot_active_temp_files()
    delta = 0
    for k, sz in cur.items():
        prev = before_snap.get(k, 0)
        if sz > prev:
            delta += (sz - prev)
    return delta


def _file_name_matches(actual_name: str, target_name: str) -> bool:
    al = actual_name.strip().lower()
    tl = target_name.strip().lower()
    if al == tl:
        return True
    # Match WeChat duplicate numbering like "答辩ppt (1).pptx" / "答辩ppt(1).pptx"
    stripped = re.sub(r"\s*\(\d+\)(?=\.[^.]+$)", "", al)
    return stripped == tl


def _size_matches(actual_bytes: int, expected_mb: float) -> bool:
    if actual_bytes <= 0:
        return False
    if expected_mb <= 0:
        return True
    expected_bytes = expected_mb * 1024.0 * 1024.0
    tol = max(64 * 1024.0, expected_bytes * 0.03 + 160 * 1024.0)
    return abs(actual_bytes - expected_bytes) <= tol


def find_all_local_wechat_files(file_name: str, expected_mb: float = -1.0):
    """Returns list of (mtime, size, Path) matching file_name across msg/file, msg/video, and msg/attach/.../Rec/*/F."""
    if not file_name:
        return []
    matches = []
    seen = set()

    def check_fp(fp: Path):
        fn = fp.name
        if re.search(r"\.(?:tmp|part|crdownload|downloading|dat|db|db-wal|db-shm|bak|ini|lnk)$", fn, re.IGNORECASE):
            return
        if not _file_name_matches(fn, file_name):
            return
        try:
            key = str(fp).lower()
            if key in seen:
                return
            st = fp.stat()
            if _size_matches(st.st_size, expected_mb):
                seen.add(key)
                matches.append((max(st.st_mtime, st.st_ctime), st.st_size, fp))
        except Exception:
            pass

    for d in get_wechat_file_dirs():
        for root, _, files in os.walk(d):
            for fn in files:
                check_fp(Path(root) / fn)
    for fp in iter_wechat_record_attach_files():
        check_fp(fp)
    matches.sort(key=lambda x: x[0], reverse=True)
    return matches


def find_local_wechat_file(file_name: str, expected_mb: float = -1.0):
    if not file_name or expected_mb <= 0:
        return None
    matches = find_all_local_wechat_files(file_name, expected_mb)
    if not matches:
        return None
    return matches[0][2]


def parse_size_mb(text: str) -> float:
    m = SIZE_RE.search(text or "")
    if not m:
        return -1.0
    val = float(m.group(1))
    unit = (m.group(2) or m.group(3) or "").upper()
    if unit == "B":
        return val / (1024.0 * 1024.0)
    if unit == "K":
        return val / 1024.0
    if unit == "M":
        return val
    if unit == "G":
        return val * 1024.0
    return -1.0


# ── OCR & Visual Layout Engine ────────────────────────────────────────────────
def video_badge(frame, bubble, ocr):
    """Identify a transfer video by its centered control and bottom-right duration."""
    x0, y0 = bubble["x1"], bubble["y1"]
    tile = frame[y0:bubble["y2"], x0:bubble["x2"]]
    h, w = tile.shape[:2]
    half = min(56, h // 2, w // 2)
    if half < 32:
        return None
    mx, my = w // 2, h // 2
    center = tile[my-half:my+half, mx-half:mx+half]
    circles = cv2.HoughCircles(cv2.cvtColor(center, cv2.COLOR_BGR2GRAY),
                               cv2.HOUGH_GRADIENT, 1, 20, param1=90, param2=22,
                               minRadius=13, maxRadius=min(42, half-3))
    if circles is None:
        return None
    for cx, cy, radius in circles[0]:
        # The contour can extend to the pane edge just below the last message.
        if abs(cx-half) > 5 or abs(cy-half) > 12:
            continue
        x, y, r = mx + round(float(cx))-half, my + round(float(cy))-half, round(float(radius))
        if min(x, y, w-x, h-y) <= r:
            continue
        white = np.min(tile[y-r:y+r+1, x-r:x+r+1], axis=2) > 185
        yy, xx = np.ogrid[-r:r+1, -r:r+1]
        ring = np.abs(np.hypot(xx, yy) - r) < 2.4
        if white[ring].mean() < 0.18:
            continue
        # A download arrow has a thin vertical stem over a wide head. Never
        # click the play triangle (or a spinner) to try to force a download.
        stem = white[round(.56*r):round(.9*r), round(.71*r):round(1.29*r)]
        head = white[r-1:r+round(.34*r), round(.71*r):round(1.29*r)]
        arrow = (stem[:, stem.shape[1]//2-1:stem.shape[1]//2+2].mean() > .38
                 and stem.mean() < .36 and head.mean() > .52)
        corner = tile[-min(h//2, max(59, 2*r)):, -min(w, max(94, 4*r)):]
        zoom = cv2.resize(corner, None, fx=3, fy=3)
        seconds = None
        for line in ocr(zoom):
            m = re.fullmatch(r"(\d{1,3})[:：]([0-5]\d)", re.sub(r"\s+", "", line["text"]))
            if m:
                seconds = 60 * int(m[1]) + int(m[2])
                break
        mid = white[r-1:r+2, round(.79*r):round(1.25*r)]
        play = .32 < stem.mean() < .82 and mid.mean() > .85 and head.mean() > .7
        if seconds is None and not (arrow or play):
            continue
        return {"kind": "video", "seconds": seconds, "download": bool(arrow and seconds is not None),
                "click_x": x0+x, "click_y": y0+y, "text": "[视频]"}
    return None


def video_snapshot():
    """Limit candidates to WeChat video folders. Preserve creation and write times."""
    files = {}
    for root in get_wechat_file_dirs():
        if root.name.lower() != "video":
            continue
        try:
            for path in root.glob("*/*.mp4"):
                try:
                    st = path.stat()
                    if st.st_size and path.is_file():
                        files[path] = (st.st_size, st.st_mtime_ns, st.st_ctime_ns, st.st_dev, st.st_ino)
                except OSError:
                    continue
        except OSError:
            continue
    return files


def same_video_cover(tile, frame):
    """Ignore playback controls, timestamp and rounded borders when comparing."""
    if frame is None or not frame.size:
        return False
    h, w = tile.shape[:2]
    fh, fw = frame.shape[:2]
    height = round(w * fh / fw)
    if abs(height-h) > max(20, h*.09):
        return False
    a = cv2.resize(tile[:height], (128, 80), interpolation=cv2.INTER_AREA)
    b = cv2.resize(frame, (128, 80), interpolation=cv2.INTER_AREA)
    def sides(im):
        return np.hstack((im[6:60, 5:42], im[6:60, 86:123]))
    a, b = sides(a), sides(b)
    return (a.std() > 6 and cv2.absdiff(a, b).mean() < 22
            and cv2.matchTemplate(a, b, cv2.TM_CCOEFF_NORMED)[0, 0] > .83)


def matches_video(path, tile, seconds):
    # Cheap thumbnail rejection before attempting to open a movie. Verify the
    # actual stream too, including the end of the file to reject partial writes.
    thumb = path.with_name(path.stem + "_thumb.jpg")
    if thumb.is_file() and 0 < thumb.stat().st_size <= 4 * 1024**2:
        preview = cv2.imdecode(np.frombuffer(thumb.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
        if preview is not None and not same_video_cover(tile, preview):
            return False
    cap = cv2.VideoCapture(str(path))
    try:
        fps = cap.get(cv2.CAP_PROP_FPS)
        count = cap.get(cv2.CAP_PROP_FRAME_COUNT)
        if not (fps > 0 and count > 0 and abs(count / fps - seconds) <= 1.1):
            return False
        if not same_video_cover(tile, cap.read()[1]):
            return False
        cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, int(count)-2))
        return cap.read()[0]
    finally:
        cap.release()


def selected_video(tile, seconds, files):
    matches, seen = [], set()
    # Never fall back to the last MP4 on the PC. New downloads may retain an
    # old mtime. Hard links and alternative paths can identify the same file.
    for path, meta in sorted(files.items(), key=lambda pair: pair[1][2], reverse=True)[:64]:
        key = meta[3:] if meta[4] else path
        if key in seen:
            continue
        seen.add(key)
        try:
            if matches_video(path, tile, seconds):
                matches.append(path)
                if len(matches) > 1:
                    return None
        except (cv2.error, OSError):
            continue
    return matches[0] if matches else None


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
        self.handled_file_keys = set()
        self.skipped_large_files = []
        self.pending_downloads = []
        self.expired_files = []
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

    def report_progress(self, pct: int, label: str, extra: dict = None, allow_reset: bool = False) -> None:
        val = max(0, min(100, int(pct)))
        if allow_reset:
            self.max_pct = val
        else:
            self.max_pct = max(self.max_pct, val)
        emit_progress(self.max_pct, label, extra=extra)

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
        if st.st_size <= 0:
            return False
        digest = compute_fast_file_fingerprint(path, st.st_size)
        if digest in self.seen_hashes:
            return False
        self.seen_hashes.add(digest)

        dest = path
        if path.parent.resolve() != self.inbox_dir.resolve():
            dest = self.safe_inbox_path(preferred_name or path.name)
            try:
                os.link(path, dest)
            except OSError:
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
        # Detect the thin horizontal divider separating message list from bottom composer toolbar
        pane_bottom = int(h * 0.78)
        try:
            send_y = None
            br_items = self.ocr_crop(img[int(h * 0.72):h, int(w * 0.78):w], x0=int(w * 0.78), y0=int(h * 0.72))
            for it in br_items:
                if it["text"] in ("发送", "Send"):
                    send_y = int(it["y1"])
                    break
            search_lo = max(int(h * 0.50), (send_y - 160) if send_y else int(h * 0.60))
            search_hi = min(h - 40, (send_y - 68) if send_y else int(h * 0.88))
            found_div = None
            if search_hi - search_lo >= 16 and (w - 80) > (pane_left + 80):
                band = img[search_lo:search_hi, pane_left + 50:w - 80].mean(axis=2)
                row_std = band.std(axis=1)
                row_mean = band.mean(axis=1)
                for dy in range(len(row_mean) - 2, 0, -1):
                    if row_std[dy] < 3.5 and abs(row_mean[dy] - row_mean[dy - 1]) > 4.5:
                        found_div = search_lo + dy
                        break
            if found_div is not None:
                pane_bottom = found_div - 1
            elif send_y is not None:
                pane_bottom = max(int(h * 0.55), send_y - 102)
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
        """Groups OCR lines in File Transfer right pane into time-grouped message blocks."""
        x0, y0, x1, y1 = pane_box
        center_x = (x0 + x1) / 2.0
        dividers = []
        msg_lines = []
        for it in items:
            if abs(it["cx"] - center_x) < 95 and TIME_DIVIDER_RE.fullmatch(it["text"].strip()):
                dividers.append(it["cy"])
                continue
            msg_lines.append(it)
        dividers.sort()

        def group_for_y(y_val: float) -> int:
            g = 0
            for dy in dividers:
                if y_val > dy:
                    g += 1
            return g

        msg_lines.sort(key=lambda it: (it["y1"], it["x1"]))
        # Cluster lines into vertical message bubbles (gap > 28px OR crossing a time divider starts a new bubble;
        # allow up to 52px before a left-aligned '聊天记录' card footer inside the same time group)
        blocks = []
        for it in msg_lines:
            grp = group_for_y(it["cy"])
            is_card_footer = bool(re.fullmatch(r"聊天记录|Chat\s*History", it["text"].strip(), re.IGNORECASE))
            max_gap = 52 if (is_card_footer and blocks and abs(it["x1"] - blocks[-1]["x1"]) <= 24) else 28
            if not blocks or blocks[-1]["group_id"] != grp or (it["y1"] - blocks[-1]["y2"]) > max_gap:
                blocks.append({
                    "x1": it["x1"], "y1": it["y1"], "x2": it["x2"], "y2": it["y2"],
                    "group_id": grp,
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
            fcs = self.detect_file_cards_in_page(b["lines"], body_bottom=y1) if not b["is_merged"] else []
            b["file_card"] = fcs[0] if fcs else None
            b["kind"] = "merged" if b["is_merged"] else ("file" if b["file_card"] else "text")
            b["click_x"] = int((b["x1"] + b["x2"]) / 2.0)
            b["click_y"] = int((b["y1"] + b["y2"]) / 2.0)
        return blocks

    def capture_transfer_video(self, hwnd, rect, frame, entry):
        sec = entry["seconds"]
        if sec is None:
            return False
        x1, y1, x2, y2 = (entry[k] for k in ("x1", "y1", "x2", "y2"))
        tile = frame[y1:y2, x1:x2]
        before = video_snapshot()
        if entry["download"]:
            x, y = rect[0] + entry["click_x"], rect[1] + entry["click_y"]
            live_rect, live = grab_window(hwnd)
            if (live is None or live_rect != rect or wg.GetForegroundWindow() != hwnd
                    or cv2.absdiff(tile, live[y1:y2, x1:x2]).mean() > 3):
                return False
            # Recheck the icon itself at click time. A download may have
            # completed during OCR, leaving a play button at the same location.
            cx, cy = entry["click_x"], entry["click_y"]
            icon = np.s_[cy-15:cy+16, cx-15:cx+16]
            if (cv2.absdiff(frame[icon], live[icon]).mean() > 2
                    or wg.GetForegroundWindow() != hwnd
                    or wg.GetAncestor(wg.WindowFromPoint((x, y)), 2) != hwnd):
                return False
            send_click(x, y)
        deadline = time.monotonic() + (24 if entry["download"] else 1)
        prev = before
        while time.monotonic() < deadline:
            time.sleep(.35)
            current = video_snapshot()
            stable = {p: meta for p, meta in current.items() if prev.get(p) == meta
                      and (not entry["download"] or before.get(p) != meta)}
            prev = current
            path = selected_video(tile, sec, stable)
            if path:
                st = path.stat()
                if (st.st_size, st.st_mtime_ns) == stable[path][:2]:
                    return self.add_captured_file(path, preferred_name="wechat-video-" + path.name)
            if not entry["download"]:
                break
        return False

    def extract_transfer_timeline(self, img: np.ndarray, items, pane_box):
        """Builds a unified vertical timeline of OCR messages + standalone visual images with strict time-group IDs."""
        x0, y0, x1, y1 = pane_box
        center_x = (x0 + x1) / 2.0
        dividers = sorted(
            it["cy"] for it in items
            if abs(it["cx"] - center_x) < 95 and TIME_DIVIDER_RE.fullmatch(it["text"].strip())
        )

        def group_for_y(y_val: float) -> int:
            g = 0
            for dy in dividers:
                if y_val > dy:
                    g += 1
            return g

        img_bubbles = self.detect_visual_image_bubbles(img, pane_box, items, is_transfer_pane=True) if img is not None else []
        for ib in img_bubbles:
            badge = video_badge(img, ib, self.ocr_crop) if isinstance(img, np.ndarray) else None
            if badge:
                ib.update(badge)
                # Subtitles and partial duration OCR belong to the video itself.
                items = [it for it in items if not (ib["x1"] <= it["cx"] <= ib["x2"]
                                                    and ib["y1"] <= it["cy"] <= ib["y2"])]
        blocks = self.extract_transfer_blocks(items, pane_box)
        entries = list(blocks)

        if img_bubbles:
            for ib in img_bubbles:
                if ib.get("kind") == "video":
                    entries.append(dict(ib, is_merged=False, group_id=group_for_y(ib["cy"]), lines=[], file_card=None))
                    continue
                # Skip contours overlapping an existing OCR block (e.g. text bubble / merged card / file card)
                overlaps_block = False
                for b in blocks:
                    ox = min(ib["x2"], b["x2"] + 16) - max(ib["x1"], b["x1"] - 16)
                    oy = min(ib["y2"], b["y2"] + 14) - max(ib["y1"], b["y1"] - 14)
                    if ox > 12 and oy > 12:
                        overlaps_block = True
                        break
                if overlaps_block:
                    continue
                entries.append({
                    "kind": "image",
                    "is_merged": False,
                    "group_id": group_for_y(ib["cy"]),
                    "x1": ib["x1"], "y1": ib["y1"], "x2": ib["x2"], "y2": ib["y2"],
                    "cx": ib["cx"], "cy": ib["cy"],
                    "click_x": int(ib["cx"]), "click_y": int(ib["cy"]),
                    "w": ib["w"], "h": ib["h"],
                    "text": "",
                    "lines": [],
                    "file_card": None,
                })

        entries.sort(key=lambda e: (e["y1"], e["y2"]))
        return entries

    @staticmethod
    def select_transfer_entries(entries, selection: str, target_keyword: str = "", recent_count: int = 6):
        """Selects target message(s) from File Transfer timeline without ever leaking earlier groups."""
        if not entries:
            return []
        kw = (target_keyword or "").strip().lower()
        if selection == "record":
            cands = [e for e in entries if e.get("is_merged")]
            if kw:
                cands = [e for e in cands if kw in (e.get("text") or "").lower()]
            return [cands[-1]] if cands else []
        if kw:
            cands = [e for e in entries if kw in (e.get("text") or "").lower()]
            return [cands[-1]] if cands else []
        if selection == "latest":
            return [entries[-1]]
        # selection == "auto": only the bottom-most time group (or sole newest merged card)
        newest = entries[-1]
        if newest.get("is_merged"):
            return [newest]
        limit = max(1, min(int(recent_count or 6), len(entries)))
        chosen = []
        target_group = newest.get("group_id")
        for e in reversed(entries):
            if len(chosen) >= limit:
                break
            if e.get("is_merged") or e.get("group_id") != target_group:
                break
            chosen.insert(0, e)
        return chosen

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

    def _detect_popup_image_bubbles(self, img: np.ndarray, region_box, ocr_items):
        """
        Slot-isolated image detector for Weixin merged-record popups.
        1. Dynamically excludes the left avatar column so avatars never bridge messages.
        2. Splits the page by horizontal message dividers & timestamp header rows so
           adjacent merged-record cards / text messages never fuse with image bubbles.
        3. Detects crisp bordered image thumbnails (including white-background chat
           screenshots, slides, documents, and pale loading placeholders) without
           rejecting text-heavy screenshots.
        """
        x0, y0, x1, y1 = region_box
        h, w = img.shape[:2]
        if x1 - x0 < 60 or y1 - y0 < 48:
            return []
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        bg_x0 = min(x1 - 10, max(x0, int(w * 0.13)))
        bg_sample = img[y0:y1, bg_x0:x1]
        if bg_sample.size == 0:
            return []
        bg = np.median(bg_sample.reshape(-1, 3), axis=0)
        bg_g = float(np.median(gray[y0:y1, bg_x0:x1]))

        # Find the vertical blank gutter right after the left avatar column (never past OCR/content start)
        avatar_scan_x1 = min(x1 - 40, max(x0 + 28, int(w * 0.17)))
        col_diff = np.mean(np.abs(gray[y0:y1, :avatar_scan_x1].astype(np.float32) - bg_g) > 10.0, axis=0)
        left_ocr_xs = [it["x1"] for it in ocr_items if 60 <= it["x1"] <= w * 0.35]
        ocr_cap_x = int(min(left_ocr_xs)) - 3 if left_ocr_xs else avatar_scan_x1
        content_x0 = x0
        # Locate avatar column (typically x=24..72 @100% DPI or x=30..88 @125% DPI) then stop at first content col
        in_avatar = False
        gutter_start = -1
        gutter_end = -1
        for cx in range(max(20, int(w * 0.04)), min(avatar_scan_x1, ocr_cap_x + 1)):
            if col_diff[cx] >= 0.025:
                if gutter_start >= 0 and (cx - gutter_start) >= 4:
                    gutter_end = cx - 1
                    break
                in_avatar = True
                gutter_start = -1
            elif in_avatar:
                if gutter_start < 0:
                    gutter_start = cx
                gutter_end = cx
        if gutter_end >= x0 and (gutter_end - gutter_start + 1) >= 4:
            content_x0 = max(x0, min(gutter_end, ocr_cap_x))
        elif left_ocr_xs:
            content_x0 = max(x0, min(int(min(left_ocr_xs)) - 4, int(w * 0.16)))

        # Detect thin horizontal dividers separating individual messages
        div_x0 = min(x1 - 20, content_x0 + 6)
        div_x1 = max(div_x0 + 40, x1 - 24)
        raw_divs = []
        for y in range(y0, y1):
            row = gray[y, div_x0:div_x1]
            if row.size < 40:
                continue
            diff = np.abs(bg_g - row.astype(np.float32))
            if float(np.mean((diff >= 4.0) & (diff <= 42.0))) > 0.72 and float(np.std(row)) < 7.5:
                raw_divs.append(y)
        dividers = []
        for y in raw_divs:
            if not dividers or y - dividers[-1] > 4:
                dividers.append(y)
            else:
                dividers[-1] = y

        # Build isolated message slots; split further if multiple timestamp headers sit in one slot
        ts_rows = sorted(
            [it for it in ocr_items if TIMESTAMP_RE.search(it["text"]) and it["x1"] > content_x0 + (x1 - content_x0) * 0.42],
            key=lambda it: it["y1"],
        )
        cuts = [y0] + [d for d in dividers if y0 + 8 < d < y1 - 8] + [y1]
        final_slots = []
        for sy0, sy1 in zip(cuts[:-1], cuts[1:]):
            slot_ts = [t for t in ts_rows if sy0 - 4 <= t["cy"] <= sy1 + 4]
            if len(slot_ts) <= 1:
                final_slots.append((sy0, sy1))
            else:
                sub_cuts = [sy0] + [max(sy0 + 4, int(t["y1"]) - 6) for t in slot_ts[1:]] + [sy1]
                for a, b in zip(sub_cuts[:-1], sub_cuts[1:]):
                    if b - a >= 24:
                        final_slots.append((a, b))

        file_cards = self.detect_file_cards_in_page(ocr_items, body_bottom=y1)
        bubbles = []

        for sy0, sy1 in final_slots:
            if sy1 - sy0 < 48:
                continue
            slot_ocr = [it for it in ocr_items if sy0 - 4 <= it["cy"] <= sy1 + 4 and it["x2"] >= content_x0 - 4]
            slot_ts = [t for t in ts_rows if sy0 - 4 <= t["cy"] <= sy1 + 4]
            if slot_ts:
                hdr_y = slot_ts[0]["cy"]
                hdr_items = [it for it in slot_ocr if abs(it["cy"] - hdr_y) <= 13]
                body_y0 = int(max(it["y2"] for it in hdr_items)) + 3
            else:
                body_y0 = sy0 + 2
            body_y1 = sy1 - 2
            if body_y1 - body_y0 < 44:
                continue

            body_ocr = [it for it in slot_ocr if body_y0 - 2 <= it["cy"] <= body_y1 + 2]
            joined_body = " ".join(it["text"] for it in body_ocr)

            # Skip merged-record cards & file attachment cards inside this slot
            if MERGED_TITLE_RE.search(joined_body) or any(
                re.fullmatch(r"聊天记录|Chat\s*History", it["text"].strip(), re.IGNORECASE) for it in body_ocr
            ):
                continue
            if any(body_y0 - 12 <= fc["cy"] <= body_y1 + 12 for fc in file_cards):
                continue
            if FILE_EXT_RE.search(joined_body) and (
                SIZE_RE.search(joined_body) or "未下载" in joined_body or "微信电脑版" in joined_body
            ):
                continue
            if (body_y1 - body_y0) <= 135 and len(body_ocr) <= 4 and (
                ("微信电脑版" in joined_body and (SIZE_RE.search(joined_body) or "未下载" in joined_body or "已过期" in joined_body))
                or ("未下载" in joined_body and SIZE_RE.search(joined_body))
            ):
                continue

            slot_crop = img[body_y0:body_y1, content_x0:x1]
            if slot_crop.size == 0:
                continue
            dist = np.linalg.norm(slot_crop.astype(np.float32) - bg.astype(np.float32), axis=2)

            # Path A: bordered rectangular image thumbnails (handles text-heavy chat screenshots & placeholders)
            border_mask = (dist > 9.0).astype(np.uint8) * 255
            border_closed = cv2.morphologyEx(border_mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5)))
            b_contours, _ = cv2.findContours(border_closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            found_in_slot = []
            for cnt in b_contours:
                bx, by, bw, bh = cv2.boundingRect(cnt)
                if bw < 56 or bh < 56:
                    continue
                gx1, gy1, gx2, gy2 = content_x0 + bx, body_y0 + by, content_x0 + bx + bw, body_y0 + by + bh
                inset_x = min(10, max(4, bw // 8))
                inset_y = min(10, max(4, bh // 8))
                d_box = dist[by:by + bh, bx:bx + bw]
                top_cov = float(np.mean(np.max(d_box[:3, inset_x:bw - inset_x], axis=0) > 7.5)) if bw > 2 * inset_x else 0.0
                bot_cov = float(np.mean(np.max(d_box[-3:, inset_x:bw - inset_x], axis=0) > 7.5)) if bw > 2 * inset_x else 0.0
                left_cov = float(np.mean(np.max(d_box[inset_y:bh - inset_y, :3], axis=1) > 7.5)) if bh > 2 * inset_y else 0.0
                right_cov = float(np.mean(np.max(d_box[inset_y:bh - inset_y, -3:], axis=1) > 7.5)) if bh > 2 * inset_y else 0.0
                clipped_top = gy1 <= y0 + 6
                clipped_bot = gy2 >= y1 - 6
                edge_checks = [left_cov >= 0.72, right_cov >= 0.72]
                if not clipped_top:
                    edge_checks.append(top_cov >= 0.72)
                if not clipped_bot:
                    edge_checks.append(bot_cov >= 0.72)
                has_rect_frame = all(edge_checks) and len(edge_checks) >= 3
                if not has_rect_frame:
                    continue
                sub = slot_crop[by:by + bh, bx:bx + bw]
                sub_std = float(np.std(sub))
                p90_dist = float(np.percentile(d_box, 90))
                if sub_std < 2.5 and p90_dist < 8.0:
                    continue
                inside_ocr = [it for it in body_ocr if gx1 - 6 <= it["cx"] <= gx2 + 6 and gy1 - 6 <= it["cy"] <= gy2 + 6]
                inner_roi = d_box[4:-4, 4:-4] if bw > 12 and bh > 12 else d_box
                border_band = np.concatenate([
                    d_box[:2, :].ravel(), d_box[-2:, :].ravel(), d_box[:, :2].ravel(), d_box[:, -2:].ravel(),
                ])
                is_flat_quote = (
                    sub_std < 14.0
                    and len(inside_ocr) >= 1
                    and float(np.median(border_band)) <= float(np.median(inner_roi)) + 2.0
                    and any(("：" in it["text"] or ":" in it["text"] or it["text"].startswith(("|", "｜"))) for it in inside_ocr[:2])
                )
                if not is_flat_quote:
                    found_in_slot.append({
                        "x1": gx1, "y1": gy1, "x2": gx2, "y2": gy2,
                        "cx": (gx1 + gx2) / 2.0, "cy": (gy1 + gy2) / 2.0,
                        "w": bw, "h": bh,
                    })

            # Path B: borderless photos / transparent stickers inside this isolated slot
            if not found_in_slot:
                mask = (dist > 8.0).astype(np.uint8) * 255
                closed = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (15, 15)))
                opened = cv2.morphologyEx(closed, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (9, 9)))
                contours, _ = cv2.findContours(opened, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                for cnt in contours:
                    bx, by, bw, bh = cv2.boundingRect(cnt)
                    if bw < 56 or bh < 56:
                        continue
                    gx1, gy1, gx2, gy2 = content_x0 + bx, body_y0 + by, content_x0 + bx + bw, body_y0 + by + bh
                    sub = slot_crop[by:by + bh, bx:bx + bw]
                    if float(np.std(sub)) < 12.0:
                        continue
                    inside_ocr = [it for it in body_ocr if gx1 - 6 <= it["cx"] <= gx2 + 6 and gy1 - 6 <= it["cy"] <= gy2 + 6]
                    ocr_area = sum(it["w"] * it["h"] for it in inside_ocr)
                    if ocr_area > 0.30 * (bw * bh) and len(inside_ocr) >= 1:
                        continue
                    found_in_slot.append({
                        "x1": gx1, "y1": gy1, "x2": gx2, "y2": gy2,
                        "cx": (gx1 + gx2) / 2.0, "cy": (gy1 + gy2) / 2.0,
                        "w": bw, "h": bh,
                    })

            # Path C: empty-OCR tall visual gap inside this isolated slot (loading / ultra-light image)
            if not found_in_slot and not body_ocr and (body_y1 - body_y0) >= 72:
                g_crop = img[body_y0:body_y1, content_x0:min(x1, content_x0 + 340)]
                if g_crop.size > 0 and float(np.std(g_crop)) >= 4.0:
                    found_in_slot.append({
                        "x1": content_x0 + 4, "y1": body_y0 + 4, "x2": min(x1, content_x0 + 220), "y2": body_y1 - 4,
                        "cx": content_x0 + 100.0, "cy": (body_y0 + body_y1) / 2.0,
                        "w": 180, "h": body_y1 - body_y0 - 8,
                    })

            bubbles.extend(found_in_slot)

        bubbles.sort(key=lambda b: b["y1"])
        return bubbles

    def detect_visual_image_bubbles(self, img: np.ndarray, region_box, ocr_items, is_transfer_pane: bool = False):
        """Finds embedded image thumbnails (including light/white-background slides & chat screenshots)."""
        if not is_transfer_pane:
            return self._detect_popup_image_bubbles(img, region_box, ocr_items)
        x0, y0, x1, y1 = region_box
        # In the main File Transfer pane, exclude rightmost 66px avatar column so avatars never merge with bubbles
        eff_x1 = max(x0 + 40, x1 - 66)
        crop = img[y0:y1, x0:eff_x1]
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

    def detect_file_cards_in_page(self, page_items, body_bottom: int = 99999):
        """Detects file attachment cards (filename + size/status line) on a popup or chat page."""
        found = []
        for it in page_items:
            raw_txt = it["text"].strip()
            if not raw_txt or "[文件]" in raw_txt or raw_txt.startswith(("|", "｜")):
                continue
            m = FILE_EXT_RE.search(raw_txt)
            if not m:
                continue
            fname = m.group(1).strip()
            prefix = raw_txt[:m.start()]
            # Skip quoted preview lines like '静静：答辩ppt.pptx' or '静静: 答辩ppt.pptx'
            if "：" in prefix or ":" in prefix:
                continue
            # Handle 2-line wrapped filenames inside the file card (line directly above with tight gap and no timestamp)
            above_cands = [
                a for a in page_items
                if a is not it
                and (it["y1"] - 30) <= a["y2"] <= (it["y1"] + 4)
                and (it["y1"] - a["y2"]) <= 10
                and abs(a["x1"] - it["x1"]) <= 12
                and not TIMESTAMP_RE.search(a["text"])
                and "：" not in a["text"]
                and not any(
                    TIMESTAMP_RE.search(ts["text"]) and abs(ts["cy"] - a["cy"]) <= 12 and ts["x1"] > a["x2"] + 40
                    for ts in page_items
                )
            ]
            if above_cands:
                prev_line = max(above_cands, key=lambda x: x["y2"])
                combined = (prev_line["text"].strip() + fname).strip()
                if len(combined) <= 150 and not re.search(r'[\\/:*?"<>|]', combined):
                    fname = combined

            # Look directly below (0..62px) for size / download status / WeChat PC badge
            below = [
                b for b in page_items
                if (it["y2"] - 4) <= b["y1"] <= (it["y2"] + 62)
                and abs(b["x1"] - it["x1"]) < 70
            ]
            size_text = " ".join(b["text"] for b in below).strip()
            size_mb = parse_size_mb(size_text)
            not_downloaded = bool(re.search(r"未下载|Not\s*downloaded|未接收", size_text, re.IGNORECASE))
            has_card_signal = bool(
                size_mb > 0
                or not_downloaded
                or re.search(r"下载中|接收中|已接收|已下载|微信电脑版|WeChat|已过期|已清理", size_text, re.IGNORECASE)
            )
            clipped_bottom = (it["y2"] >= body_bottom - 62) and not has_card_signal
            if not has_card_signal and not clipped_bottom:
                continue
            found.append({
                "name": fname,
                "size_mb": size_mb,
                "size_label": size_text,
                "not_downloaded": not_downloaded,
                "clipped_bottom": clipped_bottom,
                "x1": it["x1"],
                "y1": it["y1"],
                "y2": it["y2"],
                "cx": int(it["cx"]),
                "cy": int(it["cy"]),
            })
        return found

    def _trigger_file_card_download(self, host_hwnd: int, rect, fc: dict):
        """Clicks an undownloaded file card and confirms Weixin 4.2's '接收文件' modal dialog."""
        pl, pt, _, _ = rect
        gkey = (fc["name"].lower(), round(fc["size_mb"], 1) if fc["size_mb"] > 0 else -1.0)
        before_wins = {w["hwnd"] for w in enum_wechat_windows()}
        force_foreground(host_hwnd)
        send_click(pl + fc["cx"], pt + fc["cy"], right=False)

        dlg_win = None
        for _ in range(15):
            time.sleep(0.14)
            for w in enum_wechat_windows():
                if (
                    w["hwnd"] not in before_wins
                    and "ToolSaveBits" not in w["cls"]
                    and 160 <= w["w"] <= 560
                    and 110 <= w["h"] <= 460
                ):
                    dlg_win = w
                    break
            if dlg_win:
                break

        if dlg_win:
            dr, dimg = grab_window_painted(dlg_win["hwnd"], retries=6, delay=0.08)
            ditems = self.ocr_crop(dimg) if dimg is not None else []
            joined_dlg = " ".join(x["text"] for x in ditems)
            if re.search(r"已过期|已被清理|文件已失效|无法下载|expired", joined_dlg, re.IGNORECASE):
                try:
                    wg.PostMessage(dlg_win["hwnd"], win32con.WM_CLOSE, 0, 0)
                except Exception:
                    pass
                self.handled_file_keys.add(gkey)
                if fc["name"] not in self.expired_files:
                    self.expired_files.append(fc["name"])
                force_foreground(host_hwnd)
                return "expired", None
            recv_btn = None
            for it in ditems:
                if re.search(r"接收文件|接收|下载文件|下载|Download|Receive", it["text"], re.IGNORECASE):
                    recv_btn = it
                    break
            if recv_btn and dr:
                force_foreground(dlg_win["hwnd"])
                send_click(int(dr[0] + recv_btn["cx"]), int(dr[1] + recv_btn["cy"]), right=False)
                time.sleep(0.25)
                force_foreground(host_hwnd)
                return "started", dlg_win
            try:
                wg.PostMessage(dlg_win["hwnd"], win32con.WM_CLOSE, 0, 0)
            except Exception:
                pass
            force_foreground(host_hwnd)
            return "started", None
        return "started", None

    def download_and_capture_file_cards_batch(self, host_hwnd: int, rect, cards: list, body_box) -> None:
        """Handles any number of file cards (no size limit): triggers all undownloaded cards in parallel and streams live MB/%/speed progress."""
        if not cards:
            return
        pl, pt, pr, pb = rect
        pw, ph = pr - pl, pb - pt

        pending_jobs = []
        for fc in cards:
            gkey = (fc["name"].lower(), round(fc["size_mb"], 1) if fc["size_mb"] > 0 else -1.0)
            if gkey in self.handled_file_keys:
                continue
            if not fc["not_downloaded"]:
                copied = self.try_right_click_copy(host_hwnd, pl + fc["cx"], pt + fc["cy"], prefix="wechat-file")
                if copied:
                    self.handled_file_keys.add(gkey)
                    continue
                loc = find_local_wechat_file(fc["name"], fc["size_mb"])
                if loc and self.add_captured_file(loc, kind="file", preferred_name=fc["name"]):
                    self.handled_file_keys.add(gkey)
                continue
            before_paths = {str(p).lower() for _, _, p in find_all_local_wechat_files(fc["name"], fc["size_mb"])}
            pending_jobs.append({
                "fc": fc,
                "gkey": gkey,
                "before_paths": before_paths,
                "expected_bytes": int(fc["size_mb"] * 1024 * 1024) if fc["size_mb"] > 0 else 0,
                "cand_sizes": {},
                "done": False,
                "done_bytes": 0,
                "dlg_win": None,
                "card_pct": None,
            })

        if not pending_jobs:
            return

        before_tmp_snap = snapshot_active_temp_files()
        total_jobs = len(pending_jobs)
        total_expected_bytes = sum(j["expected_bytes"] for j in pending_jobs)
        active_jobs = []

        # Trigger ALL undownloaded cards on this page first so WeChat downloads them concurrently!
        for idx, job in enumerate(pending_jobs, start=1):
            fc = job["fc"]
            size_hint = f"（{format_mb_human(job['expected_bytes'])}）" if job["expected_bytes"] > 0 else ""
            self.report_progress(
                0,
                f"触发下载({idx}/{total_jobs}) {fc['name']}{size_hint}…",
                extra={
                    "stage": "downloading",
                    "fileName": fc["name"],
                    "fileIndex": idx,
                    "fileTotal": total_jobs,
                    "downloadedBytes": 0,
                    "totalBytes": total_expected_bytes or job["expected_bytes"],
                    "filePct": 0,
                },
                allow_reset=True,
            )
            status, dlg = self._trigger_file_card_download(host_hwnd, rect, fc)
            job["dlg_win"] = dlg
            if status != "expired":
                active_jobs.append(job)

        if not active_jobs:
            return

        total_jobs = len(active_jobs)
        total_expected_bytes = sum(j["expected_bytes"] for j in active_jobs)
        dl_start = time.monotonic()
        last_activity = dl_start
        last_prog_at = 0.0
        last_tmp_delta = 0
        speed_window = [(dl_start, 0)]
        poll_idx = 0
        base_bar_pct = min(65, max(self.max_pct, 55))

        try:
            while (self.elapsed() < 560.0):
                remaining = [j for j in active_jobs if not j["done"]]
                if not remaining:
                    break
                time.sleep(0.55)
                poll_idx += 1
                now_mono = time.monotonic()

                # Signal 1: check newly materialized files on disk for every pending job
                for job in remaining:
                    fc = job["fc"]
                    after_matches = find_all_local_wechat_files(fc["name"], fc["size_mb"])
                    new_paths = [(sz, p) for _, sz, p in after_matches if str(p).lower() not in job["before_paths"]]
                    if not new_paths:
                        continue
                    last_activity = now_mono
                    for sz, p in new_paths:
                        pkey = str(p).lower()
                        prev_sz, hits = job["cand_sizes"].get(pkey, (-1, 0))
                        hits = (hits + 1) if (sz > 0 and sz == prev_sz) else 1
                        job["cand_sizes"][pkey] = (sz, hits)
                        if hits >= 2 or (fc["size_mb"] > 0 and _size_matches(sz, fc["size_mb"]) and (now_mono - dl_start) >= 1.1):
                            if self.add_captured_file(p, kind="file", preferred_name=fc["name"]):
                                self.handled_file_keys.add(job["gkey"])
                                job["done"] = True
                                job["done_bytes"] = sz
                                break

                remaining = [j for j in active_jobs if not j["done"]]

                # Signal 2: check live temp download byte growth (RecTmp/Temp + msg/file/*.tmp)
                cur_tmp_delta = compute_temp_download_delta(before_tmp_snap)
                done_bytes_sum = sum(j["done_bytes"] for j in active_jobs if j["done"])
                est_downloaded_bytes = done_bytes_sum + cur_tmp_delta
                if total_expected_bytes > 0:
                    est_downloaded_bytes = min(total_expected_bytes, est_downloaded_bytes)
                if cur_tmp_delta > last_tmp_delta:
                    last_tmp_delta = cur_tmp_delta
                    last_activity = now_mono

                # Signal 3: inspect card OCR every 3rd poll on remaining cards (ignoring blank frames)
                if remaining and poll_idx % 3 == 0 and wg.IsWindow(host_hwnd):
                    _, cur_img = grab_window_painted(host_hwnd, body_box=body_box, retries=4, delay=0.08)
                    if cur_img is not None:
                        for job in remaining:
                            fc = job["fc"]
                            cy0 = max(body_box[1], int(fc["y1"] - 8))
                            cy1 = min(body_box[3], int(fc["y1"] + 84))
                            cx0 = max(body_box[0], int(fc["x1"] - 12))
                            cx1 = min(pw - 10, int(fc["x1"] + 300))
                            if cy1 <= cy0 + 16 or cx1 <= cx0 + 40:
                                continue
                            c_items = self.ocr_crop(cur_img[cy0:cy1, cx0:cx1], x0=cx0, y0=cy0)
                            c_txt = " ".join(x["text"] for x in c_items)
                            stem_hint = Path(fc["name"]).stem[:4].lower()
                            if not c_items or (stem_hint not in c_txt.lower() and not SIZE_RE.search(c_txt)):
                                continue
                            pm = re.search(r"(\d{1,3})\s*%", c_txt)
                            if pm:
                                pct_num = min(99, max(0, int(pm.group(1))))
                                if job["card_pct"] != pct_num:
                                    last_activity = now_mono
                                job["card_pct"] = pct_num
                            elif re.search(r"下载中|接收中|正在下载|正在接收", c_txt):
                                last_activity = now_mono
                            elif not re.search(r"未下载|Not\s*downloaded|未接收|等待", c_txt, re.IGNORECASE):
                                # Card finished! Extract immediately.
                                time.sleep(0.3)
                                after2 = find_all_local_wechat_files(fc["name"], fc["size_mb"])
                                new2 = [(sz, p) for _, sz, p in after2 if str(p).lower() not in job["before_paths"]]
                                captured_now = False
                                if new2 and self.add_captured_file(new2[0][1], kind="file", preferred_name=fc["name"]):
                                    job["done_bytes"] = new2[0][0]
                                    captured_now = True
                                elif self.try_right_click_copy(host_hwnd, pl + fc["cx"], pt + fc["cy"], prefix="wechat-file"):
                                    job["done_bytes"] = job["expected_bytes"]
                                    captured_now = True
                                else:
                                    loc2 = find_local_wechat_file(fc["name"], fc["size_mb"])
                                    if loc2 and self.add_captured_file(loc2, kind="file", preferred_name=fc["name"]):
                                        job["done_bytes"] = loc2.stat().st_size
                                        captured_now = True
                                if captured_now:
                                    self.handled_file_keys.add(job["gkey"])
                                    job["done"] = True
                                    last_activity = now_mono

                remaining = [j for j in active_jobs if not j["done"]]
                done_count = total_jobs - len(remaining)
                done_bytes_sum = sum(j["done_bytes"] for j in active_jobs if j["done"])
                est_downloaded_bytes = done_bytes_sum + (cur_tmp_delta if remaining else 0)
                if total_expected_bytes > 0:
                    est_downloaded_bytes = min(total_expected_bytes, est_downloaded_bytes)

                # Rolling 4-second speed window
                speed_window.append((now_mono, est_downloaded_bytes))
                while len(speed_window) > 2 and (now_mono - speed_window[0][0]) > 4.5:
                    speed_window.pop(0)
                dt_win = max(0.2, now_mono - speed_window[0][0])
                speed_bps = max(0.0, (est_downloaded_bytes - speed_window[0][1]) / dt_win)

                # Compute real ratio (0.0..1.0)
                if not remaining:
                    ratio = 1.0
                elif total_expected_bytes > 0 and est_downloaded_bytes > 0:
                    ratio = min(0.99, est_downloaded_bytes / float(total_expected_bytes))
                else:
                    pct_parts = [
                        1.0 if j["done"] else ((j["card_pct"] / 100.0) if j["card_pct"] is not None else 0.05)
                        for j in active_jobs
                    ]
                    ratio = min(0.99, sum(pct_parts) / max(1, total_jobs))

                file_pct = min(100, int(round(ratio * 100)))

                if (not remaining) or (now_mono - last_prog_at) >= 0.85:
                    last_prog_at = now_mono
                    if not remaining:
                        names_joined = "、".join(j["fc"]["name"] for j in active_jobs)
                        self.report_progress(
                            94,
                            f"已下载并提取附件({total_jobs}/{total_jobs})：{names_joined}",
                            extra={
                                "stage": "downloaded",
                                "fileName": names_joined,
                                "fileIndex": total_jobs,
                                "fileTotal": total_jobs,
                                "downloadedBytes": total_expected_bytes or done_bytes_sum,
                                "totalBytes": total_expected_bytes or done_bytes_sum,
                                "filePct": 100,
                                "speedBps": 0,
                            },
                            allow_reset=True,
                        )
                    else:
                        cur_name = remaining[0]["fc"]["name"] if len(remaining) == 1 else f"{remaining[0]['fc']['name']} 等{len(remaining)}件"
                        bits = []
                        if total_expected_bytes > 0:
                            bits.append(f"{format_mb_human(est_downloaded_bytes)}/{format_mb_human(total_expected_bytes)}")
                        elif remaining[0]["card_pct"] is not None:
                            bits.append(f"{remaining[0]['card_pct']}%")
                        else:
                            bits.append(f"已等{int(now_mono - dl_start)}s")
                        if speed_bps >= 50 * 1024:
                            bits.append(f"{speed_bps / (1024 * 1024):.1f}MB/s")
                        label = f"下载({done_count}/{total_jobs}) {cur_name} · {' · '.join(bits)}"
                        self.report_progress(
                            max(1, min(99, file_pct)),
                            label,
                            extra={
                                "stage": "downloading",
                                "fileName": cur_name,
                                "fileIndex": min(total_jobs, done_count + 1),
                                "fileTotal": total_jobs,
                                "downloadedBytes": int(est_downloaded_bytes),
                                "totalBytes": int(total_expected_bytes),
                                "filePct": file_pct,
                                "speedBps": int(speed_bps),
                            },
                            allow_reset=True,
                        )

                if not remaining:
                    break
                if (now_mono - last_activity) >= 35.0:
                    break
        finally:
            for job in active_jobs:
                dw = job.get("dlg_win")
                if dw and wg.IsWindow(dw["hwnd"]) and wg.IsWindowVisible(dw["hwnd"]):
                    try:
                        wg.PostMessage(dw["hwnd"], win32con.WM_CLOSE, 0, 0)
                        time.sleep(0.1)
                    except Exception:
                        pass
            force_foreground(host_hwnd)

        for job in active_jobs:
            if not job["done"] and job["fc"]["name"] not in self.pending_downloads:
                self.pending_downloads.append(job["fc"]["name"])

    def download_and_capture_file_card(self, host_hwnd: int, rect, fc: dict, body_box) -> bool:
        """Single-card wrapper around download_and_capture_file_cards_batch."""
        before_cnt = len(self.captured_files)
        self.download_and_capture_file_cards_batch(host_hwnd, rect, [fc], body_box)
        return len(self.captured_files) > before_cnt

    @staticmethod
    def _is_seen_image_range(gy1: float, gy2: float, bw: float, seen_img_ranges: list) -> bool:
        """Checks whether a global-coordinate image box overlaps an already captured image."""
        h_cur = max(1.0, gy2 - gy1)
        for sy1, sy2, sw in seen_img_ranges:
            if abs(sw - bw) > 48:
                continue
            ov = min(gy2, sy2) - max(gy1, sy1)
            h_prev = max(1.0, sy2 - sy1)
            if ov >= 32.0 or ov >= min(h_cur, h_prev) * 0.45:
                return True
        return False

    def handle_page_media_and_files(
        self, popup_hwnd: int, rect, img: np.ndarray, page_items, page_offset: float,
        seen_media_keys: set, seen_img_ranges: list,
    ):
        pl, pt, pr, pb = rect
        pw, ph = pr - pl, pb - pt
        body_box = (60, 74, pw - 20, ph - 14)

        # 1. File cards (trigger all visible undownloaded cards on this page concurrently with live progress)
        page_file_cards = []
        for fc in self.detect_file_cards_in_page(page_items, body_bottom=ph - 14):
            if fc.get("clipped_bottom"):
                # Wait until next scroll reveals the size/status line below the filename
                continue
            fkey = f"file:{fc['name'].lower()}:{int(round((fc['y1'] + page_offset) / 30.0))}"
            if fkey in seen_media_keys:
                continue
            seen_media_keys.add(fkey)
            page_file_cards.append(fc)
        if page_file_cards:
            self.download_and_capture_file_cards_batch(popup_hwnd, rect, page_file_cards, body_box)

        # 2. Embedded image bubbles -> right-click "复制" to grab original image
        img_bubbles = self.detect_visual_image_bubbles(img, body_box, page_items, is_transfer_pane=False)
        has_new_img = False
        for ib in img_bubbles:
            gy1 = ib["y1"] + page_offset
            gy2 = ib["y2"] + page_offset
            if self._is_seen_image_range(gy1, gy2, ib["w"], seen_img_ranges):
                continue
            has_new_img = True
            real_file_count = sum(1 for f in self.captured_files if f["kind"] == "file")
            if real_file_count < 10:
                copied_img = self.try_right_click_copy(popup_hwnd, int(pl + ib["cx"]), int(pt + ib["cy"]), prefix="wechat-img")
                if not copied_img and self.elapsed() < 540:
                    # Thumbnail may still be finishing lazy download right after scrolling in
                    time.sleep(0.55)
                    copied_img = self.try_right_click_copy(popup_hwnd, int(pl + ib["cx"]), int(pt + ib["cy"]), prefix="wechat-img")
                if copied_img:
                    seen_img_ranges.append((gy1, gy2, float(ib["w"])))
            else:
                seen_img_ranges.append((gy1, gy2, float(ib["w"])))
        return img_bubbles, has_new_img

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
        seen_img_ranges = []
        scroll_offset = 0.0
        reached_end = False
        pending_dy = 0
        shot_ts = time.strftime("%H%M%S")

        for page in range(1, self.args.max_pages + 1):
            if self.elapsed() > 560:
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
            img_bubbles, has_new_img = self.handle_page_media_and_files(
                popup_hwnd, rect, img, visible_items, scroll_offset, seen_media_keys, seen_img_ranges
            )
            for ib in img_bubbles:
                igy = ib["y1"] + scroll_offset - 2.0
                if not any(ex["text"] == "[图片]" and abs(ex["gy"] - igy) < 48 for ex in all_items):
                    all_items.append({
                        "x1": ib["x1"], "y1": ib["y1"], "x2": ib["x2"], "y2": ib["y2"],
                        "cx": ib["cx"], "cy": ib["cy"], "w": ib["w"], "h": ib["h"],
                        "text": "[图片]", "score": 1.0, "gy": igy, "gy2": ib["y2"] + scroll_offset,
                    })
            if has_new_img and self.args.capture_screenshots:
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
            chosen_entries = []

            # Scan bottom screen (only scroll up when searching for an older merged record or explicit keyword)
            max_scans = 5 if (selection == "record" or kw) else 1
            for scan_idx in range(max_scans):
                pane_items = self.ocr_crop(img[py0:py1, px0:px1], x0=px0, y0=py0)
                timeline = self.extract_transfer_timeline(img, pane_items, pane_box)
                picked = self.select_transfer_entries(timeline, selection, kw, self.args.recent_count)
                if picked:
                    chosen_entries = picked
                    if picked[-1].get("is_merged"):
                        chosen_card = picked[-1]
                    break

                if scan_idx + 1 < max_scans:
                    # Scroll UP one screen to look for earlier merged record or keyword match
                    send_wheel(l + int((px0 + px1) / 2), t + int((py0 + py1) / 2), 360, steps=4, step_delay=0.03)
                    time.sleep(0.22)
                    _, next_img = grab_window_painted(main_h, body_box=pane_box)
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
                # Strictly extract ONLY the selected transfer message(s) — never leak older messages or images above!
                if kw and not chosen_entries:
                    self.result["warning"] = "最近的可见消息中没有匹配该关键词的内容。"
                elif not chosen_entries:
                    self.result["warning"] = "文件传输助手当前没有可读取的消息。"
                else:
                    if kw:
                        self.result["targetMatched"] = True
                    parts = []
                    has_selected_image = False
                    for entry in chosen_entries:
                        ekind = entry.get("kind")
                        if ekind == "video":
                            if self.capture_transfer_video(main_h, rect, img, entry):
                                parts.append("[视频]")
                            else:
                                self.set_incomplete("未能核实这条视频的原文件。请在电脑微信确认下载完成后重试，未导入封面。")
                                break
                        elif ekind == "image":
                            has_selected_image = True
                            self.try_right_click_copy(main_h, int(l + entry["cx"]), int(t + entry["cy"]), prefix="wechat-transfer-img")
                            parts.append("[图片]")
                        elif ekind == "file" and entry.get("file_card"):
                            fc = entry["file_card"]
                            self.download_and_capture_file_card(main_h, rect, fc, pane_box)
                            if entry.get("text"):
                                parts.append(entry["text"])
                        else:
                            copied_txt = self.try_right_click_copy_text(main_h, int(l + entry["click_x"]), int(t + entry["click_y"]))
                            txt = copied_txt or (entry.get("text") or "").strip()
                            if re.fullmatch(r"\[视频(?:\s*\d+[:：]\d+)?\]", txt):
                                self.set_incomplete("微信仅返回了视频占位文字，请下载原视频后重试。")
                                break
                            if txt:
                                parts.append(txt)
                    # Only attach a tightly cropped screenshot of the selected message(s) if an image was selected
                    if has_selected_image and self.args.capture_screenshots:
                        sy0 = max(py0, int(min(e["y1"] for e in chosen_entries)) - 12)
                        sy1 = min(py1, int(max(e["y2"] for e in chosen_entries)) + 12)
                        if sy1 - sy0 >= 40:
                            self.save_window_screenshot(img[sy0:sy1, px0:px1], f"wechat-transfer-{time.strftime('%H%M%S')}.png")
                    self.result["sourceWindow"] = "文件传输助手"
                    self.result["text"] = "\n\n".join(p for p in parts if p).strip()
                    self.result["ok"] = bool(self.result["text"] or self.captured_files)

            # Attach clear warnings for expired files or pending downloads
            warns = [self.result["warning"]] if self.result["warning"] else []
            if self.expired_files:
                warns.append(f"以下附件在微信中已过期或被清理，无法下载：{'、'.join(self.expired_files)}。")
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
