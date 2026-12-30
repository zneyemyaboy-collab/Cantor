#!/usr/bin/env python3
"""
WeChat / Weixin 4.x Visual OCR + Pixel-Seam Fallback Capture Engine.

Invoked by capture-wechat-record.ps1 when Windows UI Automation cannot expose
the message list or when Weixin has closed its main window to the tray.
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
import stat
import struct
import sys
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path

import cv2
import numpy as np
import psutil
import pywintypes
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
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".heic", ".heif", ".avif"}
FILE_EXT_RE = re.compile(
    r"([^\r\n\\/:*?\"<>|\[\]]{1,140}\.(?:pptx?|docx?|xlsx?|wps|wpt|ett?|dps|dpt|pdf|zip|rar|7z|tar|gz|txt|md|csv|"
    r"mp4|mov|mkv|avi|webm|m4v|mp3|m4a|wav|aac|flac|ogg|png|jpe?g|webp|gif|psd|ai|fig|json|py|js|ts|html?|css))"
    r"(?![A-Za-z0-9_.])",
    re.IGNORECASE,
)
SIZE_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:([KMG])B?|(B))(?![A-Za-z])", re.IGNORECASE)
# An unfamiliar extension alone is never a file card. Require an adjacent,
# aligned size row, and verify the native file offer before accepting it.
CARD_NAME_RE = re.compile(r'[^\r\n\\/:：*?"<>|｜\[\]]{1,140}\.[A-Za-z][A-Za-z0-9]{0,15}')
CARD_STATUS = (r"未下载|未接收|正在下载|正在接收|下载中|接收中|已接收|已下载|微信电脑版|"
               r"已过期|已清理|已被清理|已失效|Not\s*downloaded|Downloaded|Expired")
CARD_LABEL_RE = re.compile(SIZE_RE.pattern + rf"(?:\s*(?:{CARD_STATUS}))?", re.I)
CARD_TRANSIENT_RE = re.compile(r"未下载|未接收|正在下载|正在接收|下载中|接收中|Not\s*downloaded", re.I)
DOWNLOAD_ACTION_RE = re.compile(r"接收(?:文件)?|下载(?:文件)?|Download(?: File)?|Receive(?: File)?", re.I)
TIME_DIVIDER_RE = re.compile(
    r"^(?:昨天|前天|今天|星期[一二三四五六日天]|周[一二三四五六日天]|\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{1,2}\s*月\s*\d{1,2}\s*日)?\s*\d{1,2}:\d{2}(?::\d{2})?$"
)
TIMESTAMP_RE = re.compile(
    r"(?:\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{1,2}\s*月\s*\d{1,2}\s*日|昨天|前天|星期[一二三四五六日天]|周[一二三四五六日天])?\s*\d{1,2}:\d{2}"
)
MERGED_TITLE_RE = re.compile(r"(?:聊天记录|Chat\s*History)", re.IGNORECASE)
# OCR reads the rendered card, while GetWindowText returns the original
# Unicode caption. Weixin sometimes draws nickname emoji as separate glyphs.
# A comparison with these removed is only a reason to check the preview.
_NAME_DECORATIONS = re.compile(
    r"[\U0001f000-\U0001faff\u2600-\u27bf\u2300-\u23ff\u2b50\u2b55"
    r"\u200d\ufe0e\ufe0f\u20e3\ufffc\ufffd\U000e0020-\U000e007f]"
)
_CAPTION_CONTROLS = re.compile(r"[\s\u200b\u200e\u200f\u2060\ufeff\ufe0e\ufe0f]")
_RECORD_SUFFIX = re.compile(r"(?:的聊天记录|的聊天記錄|的聊天紀錄|chathistory)$")


def _caption_parts(text):
    literal = _CAPTION_CONTROLS.sub("", unicodedata.normalize("NFKC", text)).casefold()
    stem = _RECORD_SUFFIX.sub("", literal)
    return literal, stem, _NAME_DECORATIONS.sub("", stem)


def _caption_variant(source, candidate):
    """Only presentation differences, never a fuzzy match on names or IDs."""
    a, a_name, a_plain = _caption_parts(source)
    b, b_name, b_plain = _caption_parts(candidate)
    if not a or not b or b in ("微信", "weixin", "wechat", "设置", "settings"):
        return False
    if a == b:
        return True
    if not _RECORD_SUFFIX.search(a) and not _RECORD_SUFFIX.search(b):
        return False
    # Two explicitly different symbols may identify different people.
    if (a_name != a_plain and b_name != b_plain and a_name != b_name
            and not re.search(r"[\ufffc\ufffd]", a_name)):
        return False
    return bool(a_plain and a_plain == b_plain and any(ch.isalnum() for ch in a_plain))


TRANSFER_TITLE_RE = re.compile(r"文件传输助手|文件傳輸助手|檔案傳輸助手|FileTransfer(?:Assistant)?", re.IGNORECASE)


def transfer_name(text):
    # "文件传输助手的聊天记录" and a group with a similar name are not the assistant.
    return bool(TRANSFER_TITLE_RE.fullmatch(re.sub(r"[\s\u200b\ufeff]+", "", text or "")))


@dataclass(frozen=True)
class WeChatLayout:
    scale: float
    rail: int
    split: int
    top: int

    def px(self, n):
        return round(n * self.scale)

    @property
    def header_end(self):
        return self.top + self.px(80)

    @property
    def chats(self):
        return self.rail - self.px(30), self.top + self.px(112)


def wechat_layout(img, scale=1.0, top=0):
    """Locate the real rail and list edges. The list width is user-adjustable
    and stays nearly constant when the window is maximized on a wide display.
    """
    h, w = img.shape[:2]
    if not .75 <= scale <= 4 or h < 290 * scale or w < 400 * scale:
        return None
    px = lambda n: round(scale * n)
    band = img[top+px(38):h-px(14), :min(w-px(128), px(760))]
    if band.size == 0:
        return None
    gray = cv2.cvtColor(band, cv2.COLOR_BGR2GRAY)
    # A divider persists through the otherwise unrelated list and chat rows.
    changes = cv2.absdiff(gray[:, 1:], gray[:, :-1])
    edges = np.flatnonzero(np.mean(changes >= 2, axis=0) >= .66) + 1
    rail = next((int(x) for x in edges if px(54) <= x <= px(86)), 0)
    if not rail:
        return None
    split = next((int(x) for x in edges if x >= rail + px(155)), 0)
    return WeChatLayout(scale, rail, split, top)


def chat_tab_state(img, layout):
    """True/False for a verified active/inactive chat icon, None for unknown.
    Require a vertical row of navigation icons and the bubble itself. The top
    right corner can be covered by a red unread badge.
    """
    if not layout:
        return None
    px = layout.px
    x, y = layout.chats
    if x < px(20) or y + px(110) >= img.shape[0]:
        return None
    roi = img[y-px(13):y+px(13), x-px(13):x+px(13)]
    nav = img[y-px(13):y+px(110), x-px(25):x-px(18)]
    bg = np.median(nav.reshape(-1, 3), axis=0)

    def icon(offset):
        cy = y + px(offset)
        tile = img[cy-px(13):cy+px(13), x-px(13):x+px(13)]
        return np.max(np.abs(tile.astype(np.int16) - bg), axis=2) > 30

    if any(not .055 < icon(dy).mean() < .88 for dy in (48, 96)):
        return None
    mask = icon(0)
    b, g, r = cv2.split(roi.astype(np.int16))
    green = (g - r > 42) & (g - b > 20)
    if green.mean() > .18 and green[px(10):px(16), px(8):px(14)].mean() > .5:
        return True
    # Outline visible on the left, at the top and along the bottom.
    if (.07 < mask.mean() < .65 and mask[px(9):px(17), :px(7)].mean() > .11
            and mask[:px(9), px(8):px(14)].mean() > .09
            and mask[px(17):, px(7):px(17)].mean() > .09):
        return False
    return None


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


class CaptureInputError(RuntimeError):
    """An input was not delivered to the intended interactive window."""


class _CopyMenuGone(CaptureInputError):
    """The menu vanished before any button event reached its Copy item."""


def idle_time():
    """Last input age only; do not record keys or cursor history."""
    class LastInput(ctypes.Structure):
        _fields_ = [("size", ctypes.c_uint32), ("tick", ctypes.c_uint32)]
    data = LastInput(ctypes.sizeof(LastInput), 0)
    if not ctypes.windll.user32.GetLastInputInfo(ctypes.byref(data)):
        return 0.0
    return ((ctypes.windll.kernel32.GetTickCount() - data.tick) & 0xffffffff) / 1000


def _pointer_target(point, owner):
    try:
        active = wg.GetForegroundWindow()
        if isinstance(owner, tuple):
            host, menu = owner
            # Qt's context menu can take the hit while its owner keeps focus.
            return (active in owner and wp.GetWindowThreadProcessId(host)[1] == wp.GetWindowThreadProcessId(menu)[1]
                    and wg.GetAncestor(wg.WindowFromPoint(point), 2) == menu)
        return active == owner and wg.GetAncestor(wg.WindowFromPoint(point), 2) == owner
    except Exception:
        return False


def _target_patch(owner, point):
    try:
        rect, img = grab_window(owner[1] if isinstance(owner, tuple) else owner)
        x, y = point[0]-rect[0], point[1]-rect[1]
        if img is not None and 0 <= x < img.shape[1] and 0 <= y < img.shape[0]:
            return rect, img[max(0,y-50):y+51, max(0,x-120):x+121].copy()
    except Exception:
        pass
    return None


def _wait_for_target(point, owner):
    """Never dismiss an unknown overlay or take focus away from another app.
    A closing menu can outlive its action. Require the original window, hit
    target and content to be stable again before continuing.
    """
    if owner is None or _pointer_target(point, owner):
        return
    before = _target_patch(owner, point)
    if before is not None:
        until = time.monotonic() + 3.0
        while time.monotonic() < until:
            time.sleep(.1)
            if not _pointer_target(point, owner):
                continue
            time.sleep(.1)
            after = _target_patch(owner, point)
            if (after is not None and before[0] == after[0] and np.array_equal(before[1], after[1])
                    and _pointer_target(point, owner)):
                return
            break
    if isinstance(owner, tuple):
        if not wg.IsWindow(owner[1]) or not wg.IsWindowVisible(owner[1]):
            raise _CopyMenuGone("微信复制菜单已关闭，未点击其他窗口。")
        raise CaptureInputError("微信复制菜单已变化，未点击其他窗口。")
    if wg.GetForegroundWindow() != owner:
        raise CaptureInputError("微信窗口已离开前台，已停止操作以免点错。")
    raise CaptureInputError("微信操作位置仍被遮挡，已保留原内容，未点击其他窗口。")


def position_pointer(x, y, owner=None, pause=.035):
    point = (int(x), int(y))
    for attempt in range(2):
        _wait_for_target(point, owner)
        if not ctypes.windll.user32.SetCursorPos(*point):
            raise CaptureInputError("电脑桌面暂时不能操作鼠标，请确认电脑已解锁、微信可操作。")
        time.sleep(pause)
        _wait_for_target(point, owner)
        if wa.GetCursorPos() == point:
            return
        # No mouse button has been sent yet. Recover one transient movement
        # only on a known surface, after it is quiet and the same pixels remain.
        if owner is None or attempt:
            break
        before = _target_patch(owner, point)
        if before is None:
            break
        end = time.monotonic() + 5
        while idle_time() < .9 and time.monotonic() < end and _pointer_target(point, owner):
            time.sleep(.15)
        if idle_time() < .9 or not _pointer_target(point, owner):
            break
        after = _target_patch(owner, point)
        if (after is None or before[0] != after[0] or not np.array_equal(before[1], after[1])
                or pixel_std(after[1]) < 3):
            break
    raise CaptureInputError("电脑鼠标正在使用或微信画面已变化，未继续点击。")


def _qt_target(owner):
    """Qt receives mouse messages on the verified top-level surface, including its menus."""
    if not owner:
        return None
    hwnd = owner[1] if isinstance(owner, tuple) else owner
    try:
        return hwnd if re.fullmatch(r"Qt\d+QWindow\w+", wg.GetClassName(hwnd)) else None
    except (OSError, pywintypes.error) as exc:
        raise CaptureInputError("微信窗口已关闭，未使用旧坐标。") from exc


def _window_message(hwnd, msg, flags, data):
    # SMTO_BLOCK | SMTO_ABORTIFHUNG | SMTO_ERRORONEXIT. A timeout is
    # ambiguous: replaying a click through SendInput could hit a new window.
    try:
        sent, _ = wg.SendMessageTimeout(hwnd, msg, flags, data, 0x23, 1200)
    except (OSError, pywintypes.error) as exc:
        raise CaptureInputError("微信未及时响应操作，已停止本次抓取，未重复点击。") from exc
    if not sent:
        raise CaptureInputError("微信未及时响应操作，已停止本次抓取，未重复点击。")


def _message_point(point):
    x, y = point
    if not (-32768 <= x <= 32767 and -32768 <= y <= 32767):
        raise CaptureInputError("微信窗口超出可操作的屏幕范围，未继续操作。")
    return (x & 0xffff) | ((y & 0xffff) << 16)


def _qt_mouse(point, owner, hwnd, *, right=False, wheel=None):
    # A child or an overlay can replace the original hit target during hover.
    # Never change the recipient between down/up, even if the action opens a popup.
    if (not _pointer_target(point, owner) or wg.WindowFromPoint(point) != hwnd
            or not wg.IsWindowEnabled(hwnd) or wa.GetCursorPos() != point
            or any(wa.GetAsyncKeyState(k) & 0x8000 for k in (1, 2, 16, 17, 18, 91, 92))):
        raise CaptureInputError("微信操作位置或按键状态发生变化，已停止操作。")
    if wheel is not None:
        # WM_MOUSEWHEEL takes screen coordinates. Button messages use the client area.
        _window_message(hwnd, win32con.WM_MOUSEWHEEL, (wheel & 0xffff) << 16, _message_point(point))
        return
    pos = _message_point(wg.ScreenToClient(hwnd, point))
    down, up, button = ((win32con.WM_RBUTTONDOWN, win32con.WM_RBUTTONUP, win32con.MK_RBUTTON)
                        if right else (win32con.WM_LBUTTONDOWN, win32con.WM_LBUTTONUP, win32con.MK_LBUTTON))
    _window_message(hwnd, down, button, pos)
    _window_message(hwnd, up, 0, pos)


def send_click(x: int, y: int, right: bool = False, double: bool = False, owner=None) -> None:
    # Menu targets are rechecked both before and after positioning. They do
    # not need the longer hover delay used for the original message card.
    position_pointer(x, y, owner, pause=.018 if isinstance(owner, tuple) else .035)
    target = _qt_target(owner)
    if target:
        point = (int(x), int(y))
        _qt_mouse(point, owner, target, right=right)
        if double and not right:
            time.sleep(.06)
            _qt_mouse(point, owner, target)
        return
    _mouse_button_pair(right, double)


def _mouse_button_pair(right=False, double=False):
    down, up = (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP) if right else (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP)
    pair = (INPUT * 2)(
        INPUT(type=INPUT_MOUSE, ii=INPUT_UNION(mi=MOUSEINPUT(0, 0, 0, down, 0, None))),
        INPUT(type=INPUT_MOUSE, ii=INPUT_UNION(mi=MOUSEINPUT(0, 0, 0, up, 0, None))),
    )
    if ctypes.windll.user32.SendInput(2, pair, ctypes.sizeof(INPUT)) != 2:
        raise CaptureInputError("电脑未能投递点击，请确认桌面可操作。")
    if double and not right:
        time.sleep(0.06)
        ctypes.windll.user32.SendInput(2, pair, ctypes.sizeof(INPUT))


def send_wheel(x: int, y: int, delta: int, steps: int = 1, step_delay: float = 0.03, owner=None) -> None:
    position_pointer(x, y, owner, pause=.025)
    target = _qt_target(owner)
    if target:
        for _ in range(steps):
            _qt_mouse((int(x), int(y)), owner, target, wheel=delta)
            time.sleep(step_delay)
        return
    wheel_val = ctypes.c_ulong(delta & 0xFFFFFFFF).value
    for _ in range(steps):
        if owner is not None and not _pointer_target((x,y), owner):
            raise CaptureInputError("微信滚动区域已切换，已停止翻页。")
        inp = INPUT(type=INPUT_MOUSE, ii=INPUT_UNION(mi=MOUSEINPUT(0, 0, wheel_val, MOUSEEVENTF_WHEEL, 0, None)))
        if ctypes.windll.user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT)) != 1:
            raise CaptureInputError("电脑未能滚动微信消息，未将当前画面当成最新一条。")
        time.sleep(step_delay)


def send_key(vk: int, ctrl: bool = False, alt: bool = False) -> None:
    if vk == win32con.VK_ESCAPE and not ctrl and not alt:
        hwnd = _qt_target(wg.GetForegroundWindow())
        if hwnd:
            if wg.GetForegroundWindow() != hwnd or psutil.Process(wp.GetWindowThreadProcessId(hwnd)[1]).name().casefold() not in ("weixin.exe", "wechat.exe"):
                raise CaptureInputError("微信已切换窗口，未执行关闭菜单操作。")
            _window_message(hwnd, win32con.WM_KEYDOWN, vk, 1)
            if wg.GetForegroundWindow() == hwnd:
                _window_message(hwnd, win32con.WM_KEYUP, vk, 0xc0000001)
            return
    seq = []
    if ctrl:
        seq.append(INPUT(type=INPUT_KEYBOARD, ii=INPUT_UNION(ki=KEYBDINPUT(0x11, 0, 0, 0, None))))
    if alt:
        seq.append(INPUT(type=INPUT_KEYBOARD, ii=INPUT_UNION(ki=KEYBDINPUT(0x12, 0, 0, 0, None))))
    seq.append(INPUT(type=INPUT_KEYBOARD, ii=INPUT_UNION(ki=KEYBDINPUT(vk, 0, 0, 0, None))))
    seq.append(INPUT(type=INPUT_KEYBOARD, ii=INPUT_UNION(ki=KEYBDINPUT(vk, 0, KEYEVENTF_KEYUP, 0, None))))
    if alt:
        seq.append(INPUT(type=INPUT_KEYBOARD, ii=INPUT_UNION(ki=KEYBDINPUT(0x12, 0, KEYEVENTF_KEYUP, 0, None))))
    if ctrl:
        seq.append(INPUT(type=INPUT_KEYBOARD, ii=INPUT_UNION(ki=KEYBDINPUT(0x11, 0, KEYEVENTF_KEYUP, 0, None))))
    arr = (INPUT * len(seq))(*seq)
    if ctypes.windll.user32.SendInput(len(seq), arr, ctypes.sizeof(INPUT)) != len(seq):
        raise CaptureInputError("微信未收到完整的按键操作，已停止采集。")


def type_transfer_name(text, hwnd):
    """Input a constant BMP search term without replacing the user's clipboard."""
    if wg.GetForegroundWindow() != hwnd:
        raise CaptureInputError("微信搜索框已失去焦点，未继续输入。")
    if _qt_target(hwnd):
        for ch in text:
            if wg.GetForegroundWindow() != hwnd:
                raise CaptureInputError("微信搜索框已失去焦点，未继续输入。")
            _window_message(hwnd, win32con.WM_CHAR, ord(ch), 1)
        return
    seq = [INPUT(type=INPUT_KEYBOARD, ii=INPUT_UNION(ki=KEYBDINPUT(0, ord(ch), 4 | flag, 0, None)))
           for ch in text for flag in (0, KEYEVENTF_KEYUP)]
    if ctypes.windll.user32.SendInput(len(seq), (INPUT * len(seq))(*seq), ctypes.sizeof(INPUT)) != len(seq):
        raise CaptureInputError("微信搜索框未收到完整的搜索词，已停止采集。")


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


def pixel_std(img):
    """Same population statistic as np.std over all channels, without float64 frame copies."""
    if not img.size:
        return 0.0
    return float(cv2.meanStdDev(img.reshape(-1, 1))[1][0, 0])


def _painted_body(region):
    """Look for local strokes, not a fixed percentage of a full window.
    Blank swaps, flat tint and straight window dividers aren't message content.
    This is a paint gate only. Per-page OCR still verifies loading and seams.
    """
    if region is None or region.size == 0 or min(region.shape[:2]) < 8:
        return False
    gray = cv2.cvtColor(region, cv2.COLOR_BGR2GRAY) if region.ndim == 3 else region
    # Compare a few pixels apart so antialiased glyphs also qualify. Requiring
    # contrast in both directions rejects a scrollbar or divider on its own.
    across = cv2.absdiff(gray[:, 2:], gray[:, :-2])
    along = cv2.absdiff(gray[2:], gray[:-2])
    return (np.count_nonzero(np.count_nonzero(across > 12, axis=1) >= 4) >= 5
            and np.count_nonzero(np.count_nonzero(along > 12, axis=0) >= 4) >= 5)


def grab_window_painted(hwnd: int, body_box=None, retries: int = 10, delay: float = 0.12):
    """
    Grabs a window via PrintWindow, retrying past Weixin 4.2 Qt5/DirectComposition
    transient blank swap frames (solid background std < 2.0).
    """
    for _ in range(retries):
        if not wg.IsWindow(hwnd):
            return None, None
        rect, img = grab_window(hwnd)
        if img is not None and img.shape[0] > 40 and img.shape[1] > 40:
            if body_box is not None:
                x0, y0, x1, y1 = body_box
                region = img[y0:y1, x0:x1]
            else:
                region = img[
                    min(74, img.shape[0] // 4):max(img.shape[0] - 14, 1),
                    min(14, img.shape[1] // 6):max(img.shape[1] - 36, 1),
                ]
            if region.size > 0:
                gray = cv2.cvtColor(region, cv2.COLOR_BGR2GRAY)
                if pixel_std(gray) >= 2.0 or _painted_body(gray):
                    return rect, img
        time.sleep(delay)
    return None, None  # A blank final frame cannot prove the end of history.


def _weixin_renderer(hwnd):
    # Current Weixin uses different child classes for software and hardware rendering.
    return (wg.FindWindowEx(hwnd, 0, "MMUIRenderSubWindow", None)
            or wg.FindWindowEx(hwnd, 0, "MMUIRenderSubWindowHW", None))


def enum_wechat_windows(include_hidden_main=False, *, owner_pid=None):
    wins = []
    # A context menu must belong to the verified message window. No need
    # to enumerate every process on the computer for every single image.
    wx_pids = {owner_pid} if owner_pid else set()
    if not wx_pids:
        for p in psutil.process_iter(["pid", "name"]):
            try:
                nm = (p.info.get("name") or "").lower()
                if nm in ("weixin.exe", "wechat.exe"):
                    wx_pids.add(p.info["pid"])
            except psutil.Error:
                pass

    def cb_fn(h, _):
        visible = bool(wg.IsWindowVisible(h))
        if not visible and not include_hidden_main:
            return
        try:
            pid = wp.GetWindowThreadProcessId(h)[1]
            if pid not in wx_pids:
                return
            if include_hidden_main:
                if wg.GetWindowText(h) not in ("微信", "WeChat", "Weixin") or wg.GetWindow(h, win32con.GW_OWNER):
                    return
                qt = wg.GetClassName(h).startswith("Qt")
                # A separate sign-in screen can have the same title (and
                # exceed the minimum dimensions at high DPI).
                if qt and not wg.GetWindowLong(h, win32con.GWL_STYLE) & win32con.WS_THICKFRAME:
                    return
                if not visible and not (qt and _weixin_renderer(h)):
                    return
            rect = wg.GetWindowPlacement(h)[-1] if include_hidden_main and wg.IsIconic(h) else wg.GetWindowRect(h)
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
    wins = enum_wechat_windows(include_hidden_main=True)
    candidates = [
        w for w in wins
        if w["title"] in ("微信", "WeChat", "Weixin")
        and "ToolSaveBits" not in w["cls"]
        and w["w"] >= 450 and w["h"] >= 350
    ]
    if not candidates:
        return None
    if len(candidates) != 1:
        raise CaptureInputError("检测到多个微信主窗口，无法确认目标账号，未操作其他会话。")
    return candidates[0]


# ── Clipboard backup / restore / extraction ───────────────────────────────────
def _clipboard_format(kind, data):
    if kind == "text":
        return win32con.CF_UNICODETEXT, data
    if kind == "hdrop":
        # DROPFILES header followed by a double-NUL-terminated path list.
        raw = struct.pack("<IiiII", 20, 0, 0, 0, 1) + ("\0".join(data) + "\0\0").encode("utf-16-le")
        return win32con.CF_HDROP, raw
    return win32con.CF_DIB, data


def _clipboard_has_formats():
    # pywin32 raises error(0) for CountClipboardFormats() on an empty board.
    return ctypes.windll.user32.CountClipboardFormats() > 0


def save_clipboard():
    """Hold the Windows clipboard lock across snapshot and clear. A pending
    copy should not destroy a new user value between these two operations."""
    for _ in range(6):
        try:
            cb.OpenClipboard()
            try:
                contents = []
                for kind, fmt in (("text", win32con.CF_UNICODETEXT), ("hdrop", win32con.CF_HDROP),
                                  ("dib", win32con.CF_DIB)):
                    if cb.IsClipboardFormatAvailable(fmt):
                        contents.append(_clipboard_format(kind, cb.GetClipboardData(fmt)))
                if not contents and _clipboard_has_formats():
                    raise CaptureInputError("剪贴板中有无法还原的格式，已保留剪贴板内容。")
                cb.EmptyClipboard()
                return {"contents": contents, "sequence": cb.GetClipboardSequenceNumber()}
            finally:
                cb.CloseClipboard()
        except CaptureInputError:
            raise
        except Exception:
            time.sleep(.04)
    raise CaptureInputError("电脑剪贴板暂时被占用，未覆盖原内容。")


def _clipboard_from_weixin(pid):
    try:
        owner = cb.GetClipboardOwner()
        return bool(owner and wp.GetWindowThreadProcessId(owner)[1] == pid)
    except pywintypes.error:
        return False


def _settle_clipboard(pid, observed=None, plain_text=False):
    # Weixin publishes CF_HDROP first, then replaces it with an image/DIB.
    # Wait for delayed formats only while Weixin still owns the clipboard.
    start = changed = time.monotonic()
    previous = cb.GetClipboardSequenceNumber()
    if observed and previous == observed[0]:
        # Count the quiet period already spent validating/reading that exact
        # offer. A later sequence still resets the full stabilization timer.
        changed = min(start, observed[1])
    while time.monotonic() - start < 1.5 and _clipboard_from_weixin(pid):
        sequence = cb.GetClipboardSequenceNumber()
        if sequence != previous:
            previous = sequence
            changed = time.monotonic()
        pending_image = (cb.IsClipboardFormatAvailable(win32con.CF_HDROP)
                         and not cb.IsClipboardFormatAvailable(win32con.CF_DIB))
        only_text = (plain_text and cb.IsClipboardFormatAvailable(win32con.CF_UNICODETEXT)
                     and not cb.IsClipboardFormatAvailable(win32con.CF_HDROP)
                     and not cb.IsClipboardFormatAvailable(win32con.CF_DIB))
        if time.monotonic() - changed >= (.30 if pending_image else .05 if only_text else .15):
            break
        time.sleep(.02)


def _restore_clipboard_once(backup, pid):
    for _ in range(8):
        try:
            cb.OpenClipboard()
            try:
                if cb.GetClipboardSequenceNumber() != backup["sequence"] and not _clipboard_from_weixin(pid):
                    return False
                cb.EmptyClipboard()
                backup["sequence"] = cb.GetClipboardSequenceNumber()
                for fmt, data in backup["contents"]:
                    cb.SetClipboardData(fmt, data)
                    backup["sequence"] = cb.GetClipboardSequenceNumber()
            finally:
                cb.CloseClipboard()
            return True
        except Exception:
            time.sleep(.05)
    raise CaptureInputError("微信复制后剪贴板仍被占用，无法确认恢复。")


def restore_clipboard(backup, pid):
    """Finish each copy independently of the foreground or popup lifetime."""
    if backup is None:
        return
    for _ in range(3):
        _settle_clipboard(pid, backup.pop("observed", None), backup.pop("text_only", False))
        if not _restore_clipboard_once(backup, pid):
            return
        time.sleep(.09)
        if cb.GetClipboardSequenceNumber() == backup["sequence"] or not _clipboard_from_weixin(pid):
            return
    raise CaptureInputError("微信反复写入剪贴板，请检查剪贴板内容。")


def read_clipboard_media(pid=None):
    """One nonblocking sample. The caller owns the copy deadline.
    Never hold the system clipboard during disk I/O or image decoding.
    """
    try:
        cb.OpenClipboard()
        try:
            if pid is not None and not _clipboard_from_weixin(pid):
                return None, None
            if cb.IsClipboardFormatAvailable(win32con.CF_HDROP):
                try:
                    files = tuple(cb.GetClipboardData(win32con.CF_HDROP))
                except pywintypes.error:
                    # Qt can keep advertising a delayed/invalid file list even
                    # after switching to a bitmap. Don't accept a rendered
                    # bitmap as a replacement for the promised original.
                    return "pending", None
                dib = None
            elif cb.IsClipboardFormatAvailable(win32con.CF_DIB):
                files = ()
                dib = cb.GetClipboardData(win32con.CF_DIB)
            else:
                return None, None
        finally:
            cb.CloseClipboard()
    except (pywintypes.error, OSError, TypeError, ValueError):
        return None, None
    if files:
        paths = [str(path) for path in files if path and os.path.isfile(path)]
        return ("files", paths) if len(paths) == len(files) else ("pending", None)
    if dib and len(dib) > 40:
        try:
            # BITMAPINFOHEADER + optional color masks/palette.
            size = int.from_bytes(dib[:4], "little")
            compression = int.from_bytes(dib[16:20], "little")
            color_count = int.from_bytes(dib[32:36], "little")
            bits = int.from_bytes(dib[14:16], "little")
            masks = 12 if size == 40 and compression == 3 else 0
            palette = color_count * 4 if color_count else (1 << bits) * 4 if bits <= 8 else 0
            header = struct.pack("<2sIII", b"BM", 14 + len(dib), 0, 14 + size + masks + palette)
            img = Image.open(BytesIO(header + dib))
            img.load()
            return "image", img
        except (OSError, ValueError, OverflowError, struct.error):
            pass
    return None, None


def wait_clipboard_media(pid, host, menu, backup=None):
    """Wait once for a usable clipboard offer, without locking Qt out of
    rendering it. The first CF_HDROP can be invalidated as a bitmap arrives."""
    started = changed = time.monotonic()
    previous = None
    last_read = -1.0
    while time.monotonic() - started < 1.15:
        if wg.GetForegroundWindow() not in (host, menu):
            break
        now = time.monotonic()
        if _clipboard_from_weixin(pid):
            state = (cb.GetClipboardSequenceNumber(),
                     bool(cb.IsClipboardFormatAvailable(win32con.CF_HDROP)),
                     bool(cb.IsClipboardFormatAvailable(win32con.CF_DIB)))
            if state != previous:
                previous, changed = state, now
            # Images are usually offered in two steps about 100 ms apart.
            # Generic file cards and some older clients only publish one.
            quiet = .028 if state[1] and state[2] else .22
            if (state[1] or state[2]) and now - changed >= quiet and now - last_read >= .045:
                kind, data = read_clipboard_media(pid)
                last_read = now
                if kind in ("files", "image") and data:
                    if backup is not None and state[1]:
                        backup["observed"] = (state[0], changed)
                    return kind, data
                if kind == "pending" and now - changed >= .35:
                    break
        time.sleep(.009 if now - started < .24 else .025)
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


def _subdirs(root):
    """Use directory metadata for traversal only. Re-stat actual candidates
    for their current file identity; Windows DirEntry can report inode zero."""
    try:
        with os.scandir(root) as entries:
            for entry in entries:
                try:
                    if entry.is_dir(follow_symlinks=False):
                        yield Path(entry.path)
                except OSError:
                    continue
    except OSError:
        return


def iter_wechat_record_attach_files():
    """Weixin 4.x msg/attach/<chat>/<month>/Rec/<record>/F/<slot>/*."""
    for wd in get_wechat_account_dirs():
        for chat in _subdirs(wd / "msg" / "attach"):
            for month in _subdirs(chat):
                for record in _subdirs(month / "Rec"):
                    for folder, _, names in os.walk(record / "F", topdown=False):
                        for name in names:
                            yield Path(folder) / name


def _temp_entries(folder, *, only_downloads=False):
    try:
        with os.scandir(folder) as files:
            for entry in files:
                if only_downloads and not entry.name.lower().endswith((".tmp", ".part", ".crdownload", ".downloading")):
                    continue
                try:
                    if entry.is_file(follow_symlinks=False):
                        path = Path(entry.path)
                        info = path.stat()
                        if stat.S_ISREG(info.st_mode):
                            yield path, info
                except OSError:
                    continue
    except OSError:
        return


def snapshot_active_temp_files(record_writes=None) -> dict:
    """Fresh sizes for live downloads and original revisions for RecTmp slots."""
    snap = {}
    for wd in get_wechat_account_dirs():
        for month in sorted(_subdirs(wd / "cache"), key=lambda p: p.name, reverse=True)[:2]:
            for chat in _subdirs(month / "Message"):
                for slot in _subdirs(chat / "RecTmp"):
                    for path, info in _temp_entries(slot / "Temp"):
                        snap[str(path).lower()] = info.st_size
                        if record_writes is not None and path.name.isdecimal():
                            record_writes[path] = _revision(info)
        for rel in ("msg/file", "msg/video"):
            for month in sorted(_subdirs(wd / rel), key=lambda p: p.name, reverse=True)[:2]:
                for path, info in _temp_entries(month, only_downloads=True):
                    snap[str(path).lower()] = info.st_size
    return snap


def compute_temp_download_delta(before_snap: dict, cur=None) -> int:
    """Computes total bytes written into new or growing WeChat temp download files since before_snap."""
    if cur is None:
        cur = snapshot_active_temp_files()
    delta = 0
    for k, sz in cur.items():
        prev = before_snap.get(k, 0)
        if sz > prev:
            delta += (sz - prev)
    return delta


def _revision(st):
    return st.st_size, st.st_mtime_ns, st.st_dev, st.st_ino


def _file_id(st):
    return (st.st_dev, st.st_ino) if st.st_ino else None


def _ocr_file_key(name):
    # OCR often removes spacing where numbers meet English or Chinese.
    # Preserve word/word and number/number boundaries, punctuation and revision IDs.
    key = name.strip().lower()
    if any(space in key for space in ("\u00a0", "\u202f", "\u2009")):
        key = re.sub(r"[\u00a0\u202f\u2009]", " ", key)
    if " " not in key and "\u3000" not in key:
        return key
    return re.sub(r"(?<=[\u3400-\u9fff])[ \u3000]+(?=\w)|(?<=\w)[ \u3000]+(?=[\u3400-\u9fff])"
                  r"|(?<=[a-z])[ \u3000]+(?=\d)|(?<=\d)[ \u3000]+(?=[a-z])", "", key)


def _same_record_slot(named, temp):
    # account/msg/attach/chat/month/Rec/record/F/slot/name
    # account/cache/month/Message/chat/RecTmp/request/Temp/slot
    a, b = named.parents, temp.parents
    return (len(a) >= 9 and len(b) >= 8 and a[1].name == "F" and a[3].name == "Rec"
            and a[6].name == "attach" and a[7].name == "msg" and a[8] == b[7]
            and a[5].name == b[3].name and a[4].name == b[5].name and a[0].name == temp.name)


def _same_stable_bytes(named, named_rev, temp, temp_rev):
    # A cache path is evidence only. Never expose it as a user attachment.
    try:
        with named.open("rb") as a, temp.open("rb") as b:
            while True:
                chunk = a.read(1024 * 1024)
                if chunk != b.read(1024 * 1024):
                    return False
                if not chunk:
                    break
        if _revision(named.stat()) == named_rev and _revision(temp.stat()) == temp_rev:
            return True
    except OSError:
        pass
    # Locks and concurrent writes are transient, not a content mismatch.
    return None


def _file_name_matches(actual_name: str, target_name: str) -> bool:
    al = _ocr_file_key(actual_name)
    tl = _ocr_file_key(target_name)
    if al == tl:
        return True
    # Match WeChat duplicate numbering like "答辩ppt (1).pptx" / "答辩ppt(1).pptx"
    stripped = re.sub(r"\s*\(\d+\)(?=\.[^.]+$)", "", al)
    return stripped == tl


def _card_name_key(name):
    """Candidate key only. OCR can join adjacent words in a filename.
    Spacing alone must never pick a file without corroborating evidence.
    Keep extensions, number groups, separators and short initials distinct.
    """
    key = _ocr_file_key(name)
    if " " not in key and "\u3000" not in key:
        return key
    stem, dot, suffix = key.rpartition(".")
    if not dot or len(stem.replace(" ", "").replace("\u3000", "")) < 4:
        return key
    return re.sub(r"(?<=[a-z])[ \u3000]+(?=[a-z])", "", stem) + dot + suffix


def _card_name_matches(actual, expected, size_mb):
    if _file_name_matches(actual, expected):
        return True
    if size_mb <= 0:
        return False
    name = _card_name_key(actual)
    wanted = _card_name_key(expected)
    return name == wanted or re.sub(r"\s*\(\d+\)(?=\.[^.]+$)", "", name) == wanted


def _size_matches(actual_bytes: int, expected_mb: float) -> bool:
    if actual_bytes <= 0:
        return False
    if expected_mb <= 0:
        return True
    expected_bytes = expected_mb * 1024.0 * 1024.0
    # A fixed 160 KiB allowance used to accept a half-written small document.
    tol = max(1.0, min(expected_bytes * .025, .05 * 1024 * 1024))
    return abs(actual_bytes - expected_bytes) <= tol


def _same_original(first, other):
    """Distinct Weixin records can carry the identical file. Never compare by size alone."""
    try:
        rev = _revision(first.stat())
        other_rev = _revision(other.stat())
        return (rev[0] > 0 and rev[0] == other_rev[0]
                and _same_stable_bytes(first, rev, other, other_rev) is True)
    except OSError:
        return False


def _record_alias(name):
    """Some Rec/F slots cut the UTF-8 stem to 60 bytes before the extension.
    An alias is a lookup hint only. It needs an exact, byte-identical witness.
    """
    stem, dot, suffix = name.rpartition(".")
    raw = stem.encode("utf-8")
    if not dot or len(raw) <= 60:
        return None
    return _card_name_key(raw[:60].decode("utf-8", errors="ignore") + "." + suffix)


def _copied_record_alias(path, card):
    """Only a fresh single-file Copy from this card may prove a clipped Rec/F name.
    Never use a truncated prefix to search the disk or select among candidates.
    """
    if (card["size_mb"] <= 0 or len(path.parents) < 4 or path.parents[1].name.lower() != "f"
            or path.parents[3].name.lower() != "rec" or not path.parent.name.isdecimal()
            or not 57 <= len(path.stem.encode("utf-8")) <= 60):
        return False
    stem, dot, ext = card["name"].rpartition(".")
    if not dot or path.suffix.casefold() != "." + ext.casefold():
        return False
    clipped = re.search(r"\.{2,}|…", stem)
    if not clipped:
        return False
    prefix = stem[:clipped.start()]
    # Weixin elides the middle in the card but cuts the cached stem by byte length.
    # Chinese 一 is commonly recognized as an em dash between two Han characters.
    def key(name):
        return re.sub(r"(?<=[\u3400-\u9fff])—(?=[\u3400-\u9fff]|-)", "一", _ocr_file_key(name))
    head, actual = key(prefix), key(path.stem)
    return len(head) >= 12 and actual.startswith(head)


def _unique_payload(rows):
    if len(rows) <= 1:
        return rows
    first = rows[0][2]
    return rows[:1] if all(_same_original(first, row[2]) for row in rows[1:]) else rows


def scan_wechat_files(targets):
    """One fresh directory pass per observation, preserving mtime order and size checks."""
    result = dict.fromkeys(targets)
    by_name = {}
    by_alias = {}
    clipped = {}
    for target in result:
        result[target] = []
        if target[0]:
            by_name.setdefault(_card_name_key(target[0]), []).append(target)
            alias = _record_alias(target[0]) if target[1] > 0 else None
            if alias:
                by_alias.setdefault(alias, []).append(target)
    if not by_name:
        return result
    seen = {target: set() for target in result}
    extensions = {name.rpartition(".")[2] for name in by_name}
    def inspect(root, name, path=None):
        if name.rpartition(".")[2].lower() not in extensions:
            return
        key = _card_name_key(name)
        keys = by_name.get(key, [])
        if "(" in key:
            alias = re.sub(r"\s*\(\d+\)(?=\.[^.]+$)", "", key)
            if alias != key:
                keys = keys + by_name.get(alias, [])
        shorter = by_alias.get(key, ()) if path is not None else ()
        if (not keys and not shorter) or re.search(r"\.(?:tmp|part|crdownload|downloading|dat|db|db-wal|db-shm|bak|ini|lnk)$", name, re.I):
            return
        fp = path if path is not None else Path(root) / name
        try:
            st = fp.stat()
        except OSError:
            return
        identity = _file_id(st) or str(fp).lower()
        for target in shorter:
            if _size_matches(st.st_size, target[1]):
                clipped.setdefault(target, []).append((identity, st, fp))
        for target in keys:
            if (identity not in seen[target] and _size_matches(st.st_size, target[1])
                    and _card_name_matches(name, target[0], target[1])):
                seen[target].add(identity)
                result[target].append((max(st.st_mtime, st.st_ctime), st.st_size, fp))

    # A Weixin record entry and the normal file directory often hard-link the
    # same file. Prefer the path with a record slot and count each identity once.
    for fp in iter_wechat_record_attach_files():
        inspect(None, fp.name, fp)
    for directory in get_wechat_file_dirs():
        # Bottom-up iteration uses the enumerated entry's link metadata
        # instead of issuing another lstat per subdirectory on Windows.
        for root, _, names in os.walk(directory, topdown=False):
            for name in names:
                inspect(root, name)
    for target, candidates in clipped.items():
        exact = tuple(result[target])
        if not exact:
            continue
        for identity, st, path in candidates:
            if identity in seen[target]:
                continue
            if any(size == st.st_size and _same_original(original, path)
                   for _, size, original in exact):
                seen[target].add(identity)
                result[target].append((max(st.st_mtime, st.st_ctime), st.st_size, path))
            elif any(size == st.st_size for _, size, _ in exact):
                # The visible name could describe a newer, different revision.
                # Don't let the directory fallback substitute a stale full name.
                result[target] = []
                break
    for matches in result.values():
        matches.sort(key=lambda row: row[0], reverse=True)
    return result


def find_all_local_wechat_files(file_name: str, expected_mb: float = -1.0):
    target = (file_name, expected_mb)
    return scan_wechat_files([target])[target]


def find_local_wechat_file(file_name: str, expected_mb: float = -1.0):
    if not file_name or expected_mb <= 0:
        return None
    matches = find_all_local_wechat_files(file_name, expected_mb)
    matches = _unique_payload(matches)
    return matches[0][2] if len(matches) == 1 else None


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


def _directly_below(name_row, row):
    height = max(12, name_row["h"])
    return (-4 <= row["y1"] - name_row["y2"] <= height
            and abs(row["x1"] - name_row["x1"]) <= max(12, height * .7))


def _aligned_card_label(name_row, rows):
    """Match just the metadata line, not a size mentioned in the next message."""
    labels = [row for row in rows
              if _directly_below(name_row, row) and CARD_LABEL_RE.fullmatch(row["text"].strip())]
    if len(labels) != 1:
        return []
    label = labels[0]
    # OCR sometimes splits "291.7K 未下载" at the space.
    if SIZE_RE.fullmatch(label["text"].strip()):
        height = max(12, name_row["h"])
        labels.extend(row for row in rows
                      if abs(row["cy"] - label["cy"]) <= height * .5
                      and -4 <= row["x1"] - label["x2"] <= height
                      and re.fullmatch(CARD_STATUS, row["text"].strip(), re.I))
    return labels


def _file_card_text(row):
    # Retain the raw OCR until the last page has been matched. Only labels
    # belonging to a completed card can lose the old transfer status.
    return row.get("received_label", row["text"])


def _unmatched_file_status(rows, cards):
    """A damaged name must not turn a file into a photo or silently drop it.
    Only consider a standalone size + transfer state tight under a title.
    """
    for row in rows:
        label = row["text"].strip()
        if not CARD_LABEL_RE.fullmatch(label) or not CARD_TRANSIENT_RE.search(label):
            continue
        if any(abs(card["x1"] - row["x1"]) < 70 and -4 <= row["y1"] - card["y2"] <= 62
               for card in cards):
            continue
        if any(_directly_below(title, row) and not title.get("sender_line")
               and not re.search(r"[:：|｜]|\[文件\]", title["text"]) for title in rows):
            return True
    return False


# ── OCR & Visual Layout Engine ────────────────────────────────────────────────
def record_duration(bubble, rows):
    """A duration belongs to the corner of a media tile, never to the sender line."""
    for line in rows:
        dx, dy = bubble["x2"] - line["cx"], bubble["y2"] - line["cy"]
        if not (0 <= dx <= min(bubble["w"] * .44, 90) and 0 <= dy <= min(bubble["h"] * .36, 48)):
            continue
        m = re.fullmatch(r"(\d{1,3})[:：]([0-5]\d)", re.sub(r"\s+", "", line["text"]))
        if m:
            return 60 * int(m[1]) + int(m[2])
    return None


def record_download_arrow(tile):
    """Recognize a narrow white stem and a downward head on a dark disc.
    This check is deliberately independent of Hough circles: bright covers
    can hide the white perimeter and displace the detected center.
    """
    h, w = tile.shape[:2]
    half = min(46, h//2, w//2)
    if half < 24:
        return False
    roi = tile[h//2-half:h//2+half, w//2-half:w//2+half]
    white = (np.min(roi, axis=2) > 185).astype(np.uint8)
    _, labels, boxes, _ = cv2.connectedComponentsWithStats(white, 8)
    for i, (x, y, gw, gh, area) in enumerate(boxes[1:], 1):
        if (not 11 <= gh <= 40 or not .5*gh <= gw <= 1.12*gh
                or abs(x+gw/2-half) > 3 or abs(y+gh/2-half) > 4):
            continue
        glyph = labels[y:y+gh, x:x+gw] == i
        ink = glyph.sum(axis=1)
        peak = int(ink.argmax())
        if not .43*gh <= peak <= .72*gh or ink[peak] < .78*gw:
            continue
        if ink[:peak].max() > .4*gw or ink[-1] > .45*gw:
            continue
        center = slice(max(0,gw//2-1), gw//2+2)
        if not glyph[:peak,center].any(axis=1).all():
            continue
        if np.count_nonzero(np.diff(ink[peak:]) > 1) or not .22*gw*gh <= area <= .55*gw*gh:
            continue
        yy, xx = np.ogrid[-half:half, -half:half]
        rim = (xx*xx + yy*yy >= (.67*gh)**2) & (xx*xx + yy*yy <= (.84*gh)**2)
        if white[rim].mean() < .15 and float(roi[rim].mean()) < 180:
            return True
    return False


def record_video_snapshot():
    """Include plain video originals saved by Weixin in a forwarded record's V slot."""
    files = {}
    for account in get_wechat_account_dirs():
        root = account / "msg" / "attach"
        try:
            for slot in root.glob("*/*/Rec/*/V"):
                for path in slot.rglob("*"):
                    if path.suffix.lower() not in ("", ".mp4", ".m4v", ".mov"):
                        continue
                    try:
                        st = path.stat()
                        if stat.S_ISREG(st.st_mode) and st.st_size > 0:
                            files[path] = (st.st_size, st.st_mtime_ns, st.st_ctime_ns, st.st_dev, st.st_ino)
                    except OSError:
                        continue
        except OSError:
            continue
    return files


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
                    if st.st_size and stat.S_ISREG(st.st_mode):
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
    # Metadata probes should not launch a full decoder pool for each of
    # dozens of unrelated clips. Retain the normal backend as a fallback.
    cap = None
    if hasattr(cv2, "CAP_PROP_N_THREADS"):
        try:
            cap = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG, [cv2.CAP_PROP_N_THREADS, 2])
            if not cap.isOpened():
                cap.release()
                cap = None
        except (cv2.error, TypeError, AttributeError):
            cap = None
    if cap is None:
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


def _same_video_pair(a, b):
    """Resolve only Weixin's own compressed/original pair, never two forwards.
    Both streams have already matched the selected cover, duration and tail.
    """
    if a.parent != b.parent:
        return None
    compact, raw = (a, b) if b.stem.lower().endswith("_raw") else (b, a)
    if not re.fullmatch(r"[0-9a-f]{32}", compact.stem, re.I):
        return None
    if raw.name.casefold() != compact.stem.casefold() + "_raw.mp4":
        return None
    initial = [_revision(p.stat()) for p in (compact, raw)]
    videos = []
    try:
        for path in (compact, raw):
            videos.append(cv2.VideoCapture(str(path)))
        lengths = [int(c.get(cv2.CAP_PROP_FRAME_COUNT)) for c in videos]
        rates = [c.get(cv2.CAP_PROP_FPS) for c in videos]
        if min(lengths) < 3 or min(rates) <= 0 or abs(lengths[0]/rates[0] - lengths[1]/rates[1]) > .25:
            return None
        # A shared intro and duration alone do not identify a recording.
        for portion in (.17, .47, .78, .96):
            samples = []
            for cap, count in zip(videos, lengths):
                if not cap.set(cv2.CAP_PROP_POS_FRAMES, round((count-1)*portion)):
                    return None
                ok, frame = cap.read()
                if not ok or frame is None:
                    return None
                samples.append(cv2.resize(frame, (128, 80), interpolation=cv2.INTER_AREA))
            first, second = samples
            if cv2.absdiff(first, second).mean() > 12:
                return None
            if pixel_std(first) > 8 and cv2.matchTemplate(first, second, cv2.TM_CCOEFF_NORMED)[0,0] < .94:
                return None
        if initial != [_revision(p.stat()) for p in (compact, raw)]:
            return None
        return raw
    finally:
        for cap in videos:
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
                # Keep the original/preview pair for its own stream checks.
                # Deduplicate only equivalent variants across repeat forwards.
                raw = path.stem.casefold().endswith("_raw")
                if any(prior.stem.casefold().endswith("_raw") == raw and
                       files[prior][0] == meta[0] and _same_original(prior, path)
                       for prior in matches):
                    continue
                matches.append(path)
                if len(matches) > 2:
                    return None
        except (cv2.error, OSError):
            continue
    if len(matches) == 2:
        try:
            return _same_video_pair(*matches)
        except (cv2.error, OSError, ValueError, OverflowError):
            return None
    return matches[0] if matches else None


def _verified_scroll_shift(prev, curr):
    """Propose a shift from two narrow strips, then prove it at full width.
    Duplicate bands, animation and large jumps use the full matching path.
    Only the horizontal dimension is sampled. Vertical coordinates stay exact.
    """
    h, w = curr.shape
    if prev.shape != curr.shape or h < 200 or w < 96:
        return None
    height = max(48, h // 4)
    a, b = (np.ascontiguousarray(img[:, ::max(1, w//64)]) for img in (prev, curr))
    offsets = []
    for surface, strip, start in ((a, b[16:16+height], 16), (b, a[-16-height:-16], h-16-height)):
        if pixel_std(strip) < 6:
            return None
        scores = cv2.matchTemplate(surface, strip, cv2.TM_CCOEFF_NORMED).ravel()
        peak = int(scores.argmax())
        confidence = float(scores[peak])
        scores[max(0, peak-3):peak+4] = -1
        if confidence < .985 or float(scores.max()) > confidence-.025:
            return None
        offsets.append(peak-start)
    dy = offsets[0]
    if dy < 3 or offsets[1] != -dy or dy > h*.65:
        return None
    # The popup's fixed header can cover the first few rows of the body.
    if not np.array_equal(prev[dy+16:h-16], curr[16:h-dy-16]):
        return None
    return dy, 1.0


def _plain_record_slots(frame, rows, top, bottom):
    """Locate fully visible text messages, never file/record cards or photos.
    Use the current sender clock and the divider below it as boundaries. Text
    from an embedded picture is not a candidate for a clipboard action.
    """
    h, w = frame.shape[:2]
    left, right = 74, w-38
    if w < 330 or bottom <= top+46:
        return []
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    bg = int(np.median(gray[top:bottom, int(.68*w):right]))
    body = gray[top:bottom, left+14:right]
    diff = cv2.absdiff(body, np.full_like(body, bg))
    lines = np.flatnonzero(np.mean((diff >= 4) & (diff <= 42), axis=1) > .88)
    dividers = [top+int(y) for y in lines if cv2.meanStdDev(body[y])[1][0, 0] < 4]
    stamps = sorted({round(row["cy"]) for row in rows if row["x1"] >= w*.52
                     and row["x2"] >= w*.82 and TIMESTAMP_RE.fullmatch(row["text"].strip())})
    results = []
    for i, y in enumerate(stamps):
        if not top+12 <= y < bottom-30:
            continue
        first = y+12
        sep = next((dy for dy in dividers if dy > first+6), None)
        if i+1 < len(stamps):
            next_row = stamps[i+1]-20
            sep = min(sep or next_row, next_row)
        last = (sep or bottom)-4
        if last-first < 11:
            continue
        area = gray[first:last, left:right]
        delta = cv2.absdiff(area, np.full_like(area, bg))
        ink = delta > 24
        ys, xs = np.nonzero(ink)
        if not len(ys) or ys.min() > 23 or (not sep and ys.max() > len(area)-12):
            continue
        # Even a nearly white screenshot has a rectangular background/border.
        # Long solid runs and large components denote a non-text message.
        if (delta > 5).mean(axis=1).max() > .84:
            continue
        blobs = cv2.connectedComponentsWithStats((delta > 5).astype(np.uint8))[2][1:]
        if any(bh >= 33 and bw >= 32 for _, _, bw, bh, _ in blobs):
            continue
        y0 = first + int(ys.min())
        y1 = first + int(ys.max()) + 1
        zone = [row for row in rows if first-2 < row["cy"] < last and row["x1"] >= left-6]
        if any(MERGED_TITLE_RE.fullmatch(row["text"].strip()) for row in zone):
            continue
        # Aim at actual glyphs, not the empty space between wrapped lines.
        start = int(ys.min())
        stop = min(start+14, len(area))
        columns = np.flatnonzero(ink[start:stop].any(axis=0))
        if not len(columns):
            continue
        candidates = [(int(columns[min(len(columns)-1, int(len(columns)*fraction))])+left,
                       y0+min(6, (y1-y0)//2)) for fraction in (.5, .23, .78)]
        results.append(dict(stamp=y, start=first, end=last, y0=y0, y1=y1, points=candidates, rows=zone))
    return results


class _CpuOcrSession:
    """Optional CPU execution of the exact ONNX file RapidOCR already uses.

    Detection, decoding, text thresholds and input pixels stay in RapidOCR.
    Each capture has its own sessions. Never cache conversation content here.
    """
    def __init__(self, original, pending, kind):
        self.original = original
        self.pending = pending
        self.kind = kind
        self.request = None
        self.waited = False
        self.failed = False

    def __call__(self, batch):
        if self.failed:
            return self.original(batch)
        if self.request is None:
            # Short header checks can run while the optional backend loads.
            if not self.pending.done() and (self.waited or self.kind == "det" or batch.shape[0] <= 2):
                return self.original(batch)
            try:
                self.waited = True
                self.request = self.pending.result(timeout=1.5)
            except TimeoutError:
                return self.original(batch)
            except Exception:
                self.failed = True
                return self.original(batch)
        try:
            out = self.request.infer([batch], share_inputs=True, share_outputs=True)[0]
            if self.kind == "rec":
                valid = out.ndim == 3 and out.shape[0] == batch.shape[0] and out.shape[2] > 1
            else:
                valid = out.shape == (batch.shape[0], 1, *batch.shape[2:])
            if not valid or out.dtype != np.float32 or not np.isfinite(out).all():
                raise ValueError("unusable inference output")
            # RapidOCR decodes this before calling the same session again.
            return [out]
        except Exception:
            # Disable only the failed accelerator. Repeat this very batch.
            self.failed = True
            self.request = None
            return self.original(batch)


def _prepare_ocr_sessions():
    """Compile the two local models off the critical path, in one worker.
    No background service and no package install or network on capture.
    """
    if (not os.environ.get("LOCALAPPDATA") or os.environ.get("CANTOR_WECHAT_OCR") == "onnx"
            or getattr(RapidOCR, "__module__", "") != "rapidocr_onnxruntime.main"):
        return {}
    local = (Path(os.environ["LOCALAPPDATA"]) / "Cantor" / "Tools" / "wechat-ocr"
             / f"py{sys.version_info.major}{sys.version_info.minor}")
    if not (local / "openvino" / "__init__.py").is_file():
        return {}
    package = Path(sys.modules[RapidOCR.__module__].__file__).parent
    models = {name: package / "models" / f"ch_PP-OCRv4_{name}_infer.onnx" for name in ("rec", "det")}
    if not all(path.is_file() for path in models.values()):
        return {}

    def load():
        # The runtime is isolated from system Python and the other collectors.
        sys.path.insert(0, str(local))
        try:
            import openvino as ov
        finally:
            sys.path.remove(str(local))
        core = ov.Core()
        # Only compiled model graphs live here, never screenshots or text.
        try:
            cache = local / "compiled"
            cache.mkdir(exist_ok=True)
            core.set_property({"CACHE_DIR": str(cache)})
        except (OSError, RuntimeError):
            pass
        return core

    def compile_model(core, model):
        config = {"INFERENCE_NUM_THREADS": min(4, os.cpu_count() or 1),
                  "NUM_STREAMS": 1, "INFERENCE_PRECISION_HINT": "f32"}
        return core.result().compile_model(str(model), "CPU", config).create_infer_request()

    executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="wechat-ocr")
    try:
        core = executor.submit(load)
        return {name: (path, executor.submit(compile_model, core, path)) for name, path in models.items()}
    finally:
        executor.shutdown(wait=False)


def _install_ocr_sessions(ocr, sessions):
    if not sessions:
        return
    for kind, backend, field in (("rec", "text_rec", "session"), ("det", "text_det", "infer")):
        model, pending = sessions[kind]
        component = getattr(ocr, backend, None)
        original = getattr(component, field, None)
        actual = getattr(getattr(original, "session", None), "_model_path", None)
        if isinstance(actual, (str, Path)) and Path(actual) == model:
            setattr(component, field, _CpuOcrSession(original, pending, kind))


class VisualWeChatCapturer:
    def __init__(self, args):
        self.args = args
        self.inbox_dir = Path(args.inbox_dir) if args.inbox_dir else None
        if self.inbox_dir and not getattr(args, "await_host", False):
            self.inbox_dir.mkdir(parents=True, exist_ok=True)
        self.target_keyword = (os.environ.get("CANTOR_WECHAT_TARGET_KEYWORD") or args.target_keyword or "").strip()
        self.start_time = time.monotonic()
        try:
            sessions = _prepare_ocr_sessions()
        except (OSError, RuntimeError, ImportError, KeyError, AttributeError):
            sessions = {}
        self.ocr = RapidOCR(
            intra_op_num_threads=3,
            inter_op_num_threads=1,
            use_cls=False,
            det_limit_side_len=1280,
            det_limit_type="max",
        )
        _install_ocr_sessions(self.ocr, sessions)
        self._ocr_cache = {}
        self.captured_files = []
        self.seen_hashes = set()
        self.originals = {}
        self.pending_downloads = []
        self.expired_files = []
        self.shot_count = 0
        self.nested_opened = 0
        self.max_pct = 0
        self.opened_popups = []
        self._record_windows = {}
        self._record_hints = {}
        self._main_hwnd = None
        self._manual_focus_used = False
        self._attachment_order = {}
        self._attachment_scope = ()
        self._original_revisions = {}
        self._uncopied_text = {}
        self._sender_reads = {}
        self._glyphs = None
        self._new_glyph = False
        self.record_expects_video = False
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
        # Cache raw OCR only for identical pixels in this capture. Recompute
        # offsets and output dicts every time: page merging mutates the rows.
        key = (img.shape, img.dtype.str, hashlib.sha256(img.tobytes()).digest())
        cache = self._ocr_cache
        res = cache.get(key)
        if res is None:
            res, _ = self.ocr(img)
            if res and all(float(score) >= .65 and str(text or "").strip() for _, text, score in res):
                if len(cache) >= 16:
                    cache.pop(next(iter(cache)))
                cache[key] = res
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
        if preferred_name and _card_name_key(path.name) == _card_name_key(preferred_name):
            preferred_name = path.name
        digest = compute_fast_file_fingerprint(path, st.st_size)
        identity = (kind, (preferred_name or path.name).casefold(), digest)
        if kind == "screenshot" and digest in self.seen_hashes:
            return False
        # A sampled hash is a lookup hint, never proof that originals match.
        # Only pay for a full comparison when a large file has a collision.
        for prev in self.originals.get(identity, []):
            if not prev.is_file() or prev.stat().st_size != st.st_size:
                continue
            if digest.startswith("full:"):
                return True
            with prev.open("rb") as a, path.open("rb") as b:
                while True:
                    chunk = a.read(1024 * 1024)
                    if chunk != b.read(1024 * 1024):
                        break
                    if not chunk:
                        return True

        dest = path
        if path.parent.resolve() != self.inbox_dir.resolve():
            dest = self.safe_inbox_path(preferred_name or path.name)
            try:
                os.link(path, dest)
            except OSError:
                shutil.copy2(path, dest)
        after = path.stat()
        if (after.st_size, after.st_mtime_ns, after.st_ino) != (st.st_size, st.st_mtime_ns, st.st_ino) or dest.stat().st_size != st.st_size:
            self.set_incomplete("附件写入中，文件内容发生变化，请下载完成后重试。")
            return False
        if kind == "file":
            self.originals.setdefault(identity, []).append(dest)
            self._original_revisions[str(dest)] = _revision(dest.stat())
        else:
            self.seen_hashes.add(digest)
        self.captured_files.append({
            "path": str(dest),
            "name": dest.name,
            "size": dest.stat().st_size,
            "kind": kind,
        })
        return True

    def save_pil_image(self, pil_img: Image.Image, prefix: str = "wechat-img") -> bool:
        if not self.inbox_dir or pil_img is None:
            return False
        buf = BytesIO()
        pil_img.save(buf, format="PNG", compress_level=1)
        data = buf.getvalue()
        if len(data) < 256:
            return False
        digest = hashlib.sha256(data).hexdigest()
        if digest in self.seen_hashes:
            return True  # Original already verified; retain each message in the text.
        out = self.safe_inbox_path(f"{prefix}-{len(self.captured_files) + 1}.png")
        out.write_bytes(data)
        self.seen_hashes.add(digest)
        self._original_revisions[str(out)] = _revision(out.stat())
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
        if pixel_std(img) < 4.0:
            return False
        self.shot_count += 1
        out = self.safe_inbox_path(name)
        rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
        Image.fromarray(rgb).save(out, format="PNG", compress_level=1)
        return self.add_captured_file(out, kind="screenshot")

    # ── Context-menu visual copy ("复制") ────────────────────────────────────
    def _same_copy_target(self, hwnd, pid, point, before):
        if before is None:
            return False
        until = time.monotonic() + .65
        while time.monotonic() < until and wg.GetForegroundWindow() != hwnd:
            time.sleep(.06)
        if (wg.GetForegroundWindow() != hwnd or not wg.IsWindow(hwnd)
                or wp.GetWindowThreadProcessId(hwnd)[1] != pid or not _pointer_target(point, hwnd)):
            return False
        self._check_record_identity(hwnd, before[0])
        after = _target_patch(hwnd, point)
        return (after is not None and after[0] == before[0] and pixel_std(after[1]) >= 3
                and np.array_equal(before[1], after[1]) and _pointer_target(point, hwnd))

    @contextmanager
    def _copy_menu(self, host, x, y, expected=None, *, download_only=False):
        """One guarded menu transaction for text, files and images.
        A dismissed menu can be opened once more before any action.
        An ambiguous send, a new foreground app or a changed card cannot.
        """
        if host in self._record_windows:
            self._wait_record_focus(host)
        elif wg.GetForegroundWindow() != host:
            yield None
            return
        pid = wp.GetWindowThreadProcessId(host)[1]
        point = (x, y)
        original = _target_patch(host, point)
        for attempt in range(2):
            if attempt:
                if not self._same_copy_target(host, pid, point, original):
                    raise CaptureInputError("微信复制菜单已关闭，无法核实原消息，已停止操作。")
                self.report_progress(self.max_pct, "已核对原消息，正在重新打开复制菜单…",
                                     extra={"stage": "menu_retry"})
            before = {w["hwnd"] for w in enum_wechat_windows(owner_pid=pid)}
            send_click(x, y, right=True, owner=host)
            menu = None
            for delay in (.035, .045, .06, .06, .07, .07, .08, .08):
                time.sleep(delay)
                menus = [w for w in enum_wechat_windows(owner_pid=pid) if w["hwnd"] not in before
                         and ("ToolSaveBits" in w["cls"] or (w["w"] < 340 and w["h"] < 460))]
                if len(menus) == 1:
                    menu = menus[0]["hwnd"]
                    break
            if not menu:
                yield None
                return
            backup = None
            try:
                mr, mimg = grab_window(menu)
                items = self.ocr_crop(mimg)
                if expected is not None and any(re.search(r"打开.*文件夹|Show in Folder|Open Folder",
                                                          it["text"], re.I) for it in items):
                    expected["already_local"] = True
                action = DOWNLOAD_ACTION_RE if download_only else re.compile("复制|Copy", re.I)
                actions = [it for it in items if action.fullmatch(it["text"])]
                if len(actions) != 1:
                    yield None
                    return
                item = actions[0]
                if not download_only:
                    backup = save_clipboard()
                try:
                    send_click(int(mr[0] + item["cx"]), int(mr[1] + item["cy"]), owner=(host, menu))
                except _CopyMenuGone:
                    if attempt:
                        raise
                    continue
                yield pid, menu, backup
                return
            finally:
                if backup is not None:
                    restore_clipboard(backup, pid)
                try:
                    if (wg.IsWindowVisible(menu) and wg.GetForegroundWindow() in (host, menu)
                            and wp.GetWindowThreadProcessId(menu)[1] == pid):
                        send_key(0x1B)
                        for _ in range(12):
                            time.sleep(.04)
                            if not wg.IsWindow(menu) or not wg.IsWindowVisible(menu):
                                break
                except (AttributeError, OSError, pywintypes.error):
                    pass

    def try_right_click_copy(self, host_hwnd: int, screen_x: int, screen_y: int, prefix: str = "wechat-media", expected=None) -> bool:
        with self._copy_menu(host_hwnd, screen_x, screen_y, expected) as context:
            if context is None:
                return False
            pid, menu, backup = context
            kind, payload = wait_clipboard_media(pid, host_hwnd, menu, backup)
            if kind == "files" and payload:
                if len(payload) != 1:
                    return False
                path = Path(payload[0])
                if not expected and path.suffix.casefold() not in IMAGE_EXTS:
                    # Some clients offer a real bitmap under an extensionless
                    # temporary name. A document must never become a photo.
                    try:
                        with Image.open(path) as image:
                            image.verify()
                    except (OSError, ValueError, SyntaxError) as exc:
                        raise CaptureInputError("微信复制的是文件，无法确认它是所选图片，未导入不匹配的附件。") from exc
                if expected:
                    try:
                        if not _size_matches(path.stat().st_size, expected["size_mb"]):
                            return False
                        if not _card_name_matches(path.name, expected["name"], expected["size_mb"]):
                            if not _copied_record_alias(path, expected):
                                return False
                            return self.add_captured_file(path)
                    except OSError:
                        return False
                return self.add_captured_file(path, preferred_name=expected["name"] if expected else "")
            if not expected and kind == "image" and payload is not None:
                return self.save_pil_image(payload, prefix=prefix)
            return False

    # ── Step 1: Verify & select File Transfer Assistant ──────────────────────
    @staticmethod
    def _window_layout(hwnd, img):
        try:
            scale = (ctypes.windll.user32.GetDpiForWindow(hwnd) or 96) / 96
            top = wg.ClientToScreen(hwnd, (0, 0))[1] - wg.GetWindowRect(hwnd)[1]
        except (AttributeError, OSError, pywintypes.error):
            scale, top = 1., 0
        return wechat_layout(img, scale, max(0, min(round(15 * scale), top)))

    @staticmethod
    def _nav_guard(hwnd, rect):
        if not wg.IsWindow(hwnd) or wg.GetForegroundWindow() != hwnd:
            raise CaptureInputError("微信已离开前台，未继续操作其他窗口。")
        if wg.GetWindowRect(hwnd) != rect:
            raise CaptureInputError("定位时微信窗口已移动，未使用旧坐标。")

    def _nav_frame(self, hwnd, rect):
        self._nav_guard(hwnd, rect)
        actual, img = grab_window(hwnd)
        if actual != rect:
            raise CaptureInputError("定位时微信窗口已移动，未使用旧坐标。")
        return img

    def _responds_to_hover(self, hwnd, rect, img, layout):
        """A native HWND can still show the last frame after Qt went to the
        tray. A local hover transition in the title bar proves live rendering
        without editing text, opening a menu or clicking a message."""
        px = layout.px
        x = img.shape[1] - px(116)
        y = layout.top + px(16)
        box = (slice(y-px(11), y+px(11)), slice(x-px(15), x+px(15)))
        before = img[box]
        if not before.size:
            return False
        for dx in (0, -80):
            position_pointer(rect[0]+x+px(dx), rect[1]+y, hwnd, pause=.08)
            for delay in (.04, .10, .16):
                time.sleep(delay)
                frame = self._nav_frame(hwnd, rect)
                if frame is None:
                    continue
                if np.mean(cv2.absdiff(before, frame[box]) > 3) > .4:
                    return True
        return False

    def _show_weixin(self, hwnd, pid):
        current = find_main_wechat_window()
        if (not current or current["hwnd"] != hwnd or current["pid"] != pid
                or not wg.IsWindowEnabled(hwnd) or not _weixin_renderer(hwnd)):
            raise CaptureInputError("微信窗口身份已变化，未切换账号。")
        if not wg.IsWindowVisible(hwnd):
            wg.ShowWindow(hwnd, win32con.SW_SHOWNOACTIVATE)
        self._focus_main(hwnd)

    def _revive_weixin(self, hwnd):
        """Use Weixin's own visibility toggle for a dormant Qt renderer,
        checking the original app and the live title bar after each step."""
        pid = wp.GetWindowThreadProcessId(hwnd)[1]
        self.report_progress(27, "正在唤醒托盘里的微信并核实画面…")
        for _ in range(2):
            if wg.IsWindowVisible(hwnd) and not wg.IsIconic(hwnd) and wg.GetForegroundWindow() != hwnd:
                raise CaptureInputError("等待唤起时微信已离开前台，已停止操作。")
            self._show_weixin(hwnd, pid)
            if (wg.GetForegroundWindow() != hwnd or
                    any(wa.GetAsyncKeyState(k) & 0x8000 for k in (1, 2, 16, 17, 18, 91, 92))):
                raise CaptureInputError("微信唤起时鼠标或键盘正在使用，未继续操作。")
            send_key(0x57, ctrl=True, alt=True)  # Weixin: show/hide main window.
            time.sleep(.45)
            if not wg.IsWindow(hwnd) or not wg.IsWindowVisible(hwnd) or wg.IsIconic(hwnd):
                continue
            if wg.GetForegroundWindow() != hwnd:
                raise CaptureInputError("唤起时微信已离开前台，未继续操作其他窗口。")
            rect, img = grab_window_painted(hwnd, retries=4)
            if img is not None:
                layout = self._window_layout(hwnd, img)
                if layout and self._responds_to_hover(hwnd, rect, img, layout):
                    return
        raise CaptureInputError("电脑微信仍未刷新，未导入旧画面。请用微信的「打开微信」快捷键唤起主窗口后重试。")

    def _ensure_renderer(self, main):
        hwnd = main["hwnd"]
        if not (main["cls"].startswith("Qt") and _weixin_renderer(hwnd)):
            return
        hidden = not wg.IsWindowVisible(hwnd)
        self._show_weixin(hwnd, main["pid"])
        rect, img = grab_window_painted(hwnd)
        layout = self._window_layout(hwnd, img) if img is not None else None
        if hidden and not layout:
            # A tray window has no obligation to retain even its last frame.
            # Its resizable top-level frame, process and renderer were verified.
            self._revive_weixin(hwnd)
            return
        if img is None:
            raise CaptureInputError("微信画面仍是空白，未读取未加载的消息。")
        if not layout:
            raise CaptureInputError("未识别到微信主窗口的导航栏，请检查登录状态或窗口遮挡。")
        if not self._responds_to_hover(hwnd, rect, img, layout):
            self._revive_weixin(hwnd)

    def _require_transfer_frame(self, hwnd, rect, img, left):
        self._nav_guard(hwnd, rect)
        layout = self._window_layout(hwnd, img)
        if not layout or layout.split != left or not self._transfer_heading(img, layout):
            raise CaptureInputError("微信会话或分栏已切换，未读取其他聊天。")
        return layout

    def _nav_click(self, hwnd, rect, img, x, y, owner=None):
        # OCR may take longer than the lifetime of a row or a transient menu.
        # Recheck the actual pixels and window before using a location.
        x, y = int(x), int(y)
        if not (0 <= x < img.shape[1] and 0 <= y < img.shape[0]):
            return False
        if owner is None:
            fresh = self._nav_frame(hwnd, rect)
        else:
            actual, fresh = grab_window(hwnd)
            if actual != rect:
                return False
        a, b = slice(max(0, y-10), y+11), slice(max(0, x-26), x+27)
        if fresh is None or img.shape != fresh.shape or not np.array_equal(img[a, b], fresh[a, b]):
            return False
        send_click(rect[0]+x, rect[1]+y, owner=owner or hwnd)
        return True

    def _transfer_heading(self, img, layout):
        if not layout or not layout.split or chat_tab_state(img, layout) is False:
            return False
        # Only read the title band to the RIGHT of the list divider. A typed
        # search, a first sidebar row or a message can say the exact same thing.
        px = layout.px
        x, y = layout.split + px(2), layout.top + px(29)
        region = img[y:layout.header_end, x:x+px(490)]
        if not _painted_body(region):
            return False
        for factor in (1, 2):
            crop = region if factor == 1 else cv2.resize(region, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)
            rows = sorted((it for it in self.ocr_crop(crop)
                           if px(10)*factor <= it["cy"] <= px(42)*factor),
                          key=lambda item: item["x1"])
            if not rows or rows[0]["x1"] > px(85)*factor:
                continue
            text, end = rows[0]["text"], rows[0]["x2"]
            for it in rows[1:]:
                if it["x1"] - end > px(12)*factor:
                    break
                text += it["text"]
                end = it["x2"]
            if transfer_name(text):
                return True
            # Don't crop and retry a *longer* name as if it were the assistant.
            if TRANSFER_TITLE_RE.search(re.sub(r"\s+", "", text)):
                return False
        return False

    def check_transfer_header(self, main_hwnd: int):
        rect, img = grab_window_painted(main_hwnd, retries=5)
        if img is None:
            return False, rect, None, 0
        layout = self._window_layout(main_hwnd, img)
        return self._transfer_heading(img, layout), rect, img, layout.split if layout else 0

    def _wait_transfer(self, hwnd, rect, timeout=3.5):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            time.sleep(.14)
            img = self._nav_frame(hwnd, rect)
            if img is None:
                continue
            layout = self._window_layout(hwnd, img)
            if self._transfer_heading(img, layout) and not self._search_focused(img, layout):
                return True, rect, img, layout.split
        return None

    def _open_chats(self, hwnd, rect, img):
        """Switch back from Discover, Contacts, Favorites etc. Never type on
        any of these pages, even if they also have a field called Search."""
        layout = self._window_layout(hwnd, img)
        for attempt in range(2):
            state = chat_tab_state(img, layout)
            if state is True:
                return img, layout
            if state is None:
                break
            self.report_progress(28, "正在切回微信聊天列表…" if not attempt else "正在重新确认微信已切回聊天列表…")
            if not self._nav_click(hwnd, rect, img, *layout.chats):
                img = self._nav_frame(hwnd, rect)
                layout = self._window_layout(hwnd, img) if img is not None else None
                continue
            until = time.monotonic() + (2.0 if not attempt else 3.5)
            while time.monotonic() < until:
                time.sleep(.13)
                current = self._nav_frame(hwnd, rect)
                if current is None:
                    continue
                current_layout = self._window_layout(hwnd, current)
                if chat_tab_state(current, current_layout) is True:
                    return current, current_layout
                img, layout = current, current_layout
        if chat_tab_state(img, layout) is False:
            raise CaptureInputError("已尝试切回聊天两次，电脑微信仍停在原页面。请检查微信是否卡住，未读取其他页面。")
        raise CaptureInputError("无法辨认电脑微信的聊天导航栏，未向未知位置输入文字。")

    @staticmethod
    def _assistant_row(rows, img, x0, scale):
        # A preview line mentioning the assistant is not a contact. In both
        # lists WeChat draws its green folder to the left of the contact name.
        px = lambda n: round(n * scale)
        matches = []
        for row in rows:
            if not transfer_name(row["text"]):
                continue
            x, y = int(row["x1"]), int(row["cy"])
            if not px(33) < x - x0 < px(119):
                continue
            start = max(0, x0 + px(5))
            icon = img[max(0, y-px(11)):y+px(12), start:x-px(4)]
            if not icon.size:
                continue
            b, g, r = cv2.split(icon.astype(np.int16))
            if np.count_nonzero((g-r > 35) & (g-b > 16) & (g > 98)) < px(10) ** 2:
                continue
            if any(0 <= other["x1"] - row["x2"] < px(8)
                   and abs(other["cy"] - y) < px(7) and other["text"].strip() for other in rows):
                continue
            matches.append(row)
        return matches[0] if len(matches) == 1 else None

    def _find_assistant(self, img, layout, *, popup=False):
        px = layout.px
        x0 = 0 if popup else layout.rail
        x1 = img.shape[1] if popup else layout.split
        y0 = 0 if popup else layout.header_end
        if x1 - x0 < px(132):
            return None
        # Limit OCR to potential contact rows. Search suggestions can insert
        # themselves above "Features" after the first results are painted.
        band = img[y0:, x0:x0+px(90)]
        b, g, r = cv2.split(band.astype(np.int16))
        green = ((g-r > 40) & (g-b > 22) & (g > 102)).astype(np.uint8)
        candidates = []
        for x, y, w, h, area in cv2.connectedComponentsWithStats(green)[2][1:]:
            if not (px(20) <= w <= px(54) and px(20) <= h <= px(54)
                    and abs(w-h) <= px(6) and x < px(49) and area >= w*h*.28):
                continue
            y = int(y) + y0
            top = max(y0, y-px(50 if popup else 12))
            bottom = min(img.shape[0], y+int(h)+px(10))
            rows = self.ocr_crop(img[top:bottom, x0:x1], x0=x0, y0=top)
            row = self._assistant_row(rows, img, x0, layout.scale)
            if row is None or not y-px(4) < row["cy"] < y+h+px(3):
                continue
            if popup and not any(re.fullmatch(r"功能|Features?|Functions?", t["text"], re.I)
                                 and t["cy"] < row["cy"] for t in rows):
                continue
            candidates.append(row)
        return candidates[0] if len(candidates) == 1 else None

    def _search_label(self, img, layout):
        if not layout or not layout.split:
            return None
        y = layout.top + layout.px(28)
        rows = self.ocr_crop(img[y:layout.header_end, layout.rail:layout.split], x0=layout.rail, y0=y)
        # RapidOCR sometimes joins the magnifying glass onto the placeholder.
        return next((row for row in rows if re.fullmatch(r"[QO〇○]?\s*(搜索|搜尋|Search)", row["text"].strip(), re.I)
                     and row["x1"] < layout.rail + layout.px(72)), None)

    @staticmethod
    def _search_focused(img, layout):
        if not layout or not layout.split or chat_tab_state(img, layout) is not True:
            return False
        px = layout.px
        # Both long horizontal strokes of Weixin's focused green field must
        # be present. A blinking caret or changed preview alone is not focus.
        box = img[layout.top+px(34):layout.header_end-px(3),
                  layout.rail+px(20):layout.split-px(55)]
        if box.shape[1] < px(60):
            return False
        b, g, r = cv2.split(box.astype(np.int16))
        rows = np.flatnonzero(((g-r > 30) & (g-b > 12)).mean(axis=1) > .75)
        return len(rows) >= 2 and px(18) <= rows[-1] - rows[0] <= px(39)

    @staticmethod
    def _search_popup(hwnd, rect, layout):
        px = layout.px
        pid = wp.GetWindowThreadProcessId(hwnd)[1]
        popups = []
        for w in enum_wechat_windows():
            if w["hwnd"] == hwnd or w["pid"] != pid or "ToolSaveBits" not in w["cls"]:
                continue
            x, y = w["rect"][:2]
            if (abs(x - rect[0] - layout.rail) <= px(26)
                    and px(40) <= y - rect[1] <= layout.header_end + px(28)
                    and px(150) <= w["w"] <= px(600) and w["h"] >= px(65)):
                popups.append(w)
        return popups[0] if len(popups) == 1 else None

    def _search_transfer(self, hwnd, rect, img, layout):
        label = self._search_label(img, layout)
        if not label:
            raise CaptureInputError("已进入聊天列表，但没有找到可核实的微信搜索框，未在其他位置输入。")
        self.report_progress(31, "正在微信联系人中查找「文件传输助手」…")
        if not self._search_focused(img, layout) and not self._nav_click(hwnd, rect, img, label["cx"], label["cy"]):
            raise CaptureInputError("微信搜索框已改变，未使用原坐标。")
        # The results can be painted inline or in a separate Qt popup.
        end = time.monotonic() + 2.5
        while time.monotonic() < end:
            time.sleep(.12)
            current = self._nav_frame(hwnd, rect)
            if current is not None and self._search_focused(current, layout):
                break
        else:
            raise CaptureInputError("电脑微信没有响应搜索框点击，未输入文字。请检查微信是否卡住。")
        self._nav_guard(hwnd, rect)
        type_transfer_name("File Transfer" if "search" in label["text"].lower() else "文件传输助手", hwnd)
        deadline = time.monotonic() + 9.0
        while time.monotonic() < deadline:
            time.sleep(.16)
            self._nav_guard(hwnd, rect)
            popup = self._search_popup(hwnd, rect, layout)
            target = popup["hwnd"] if popup else hwnd
            bounds, current = grab_window(target)
            if current is None or bounds != (popup["rect"] if popup else rect):
                continue
            row = self._find_assistant(current, layout, popup=bool(popup))
            if not row:
                continue
            owner = (hwnd, target) if popup else None
            if self._nav_click(target, bounds, current, row["cx"], row["cy"], owner):
                return self._wait_transfer(hwnd, rect, timeout=5)
        current = self._nav_frame(hwnd, rect)
        if current is not None and self._search_focused(current, layout) and self._search_popup(hwnd, rect, layout):
            send_key(0x1B)
        return None

    def _activate_transfer_title(self, hwnd, previous):
        """One manual activation on an idle desktop, before any chat input.
        Windows can refuse SetForegroundWindow even for a visible, responsive
        Qt main window. Never use this path for popups or to replay an action.
        """
        if not previous or hwnd != self._main_hwnd or idle_time() < 4:
            return False
        win = find_main_wechat_window()
        if not win or win["hwnd"] != hwnd or not win["cls"].startswith("Qt"):
            return False
        pid, original = win["pid"], wa.GetCursorPos()
        rect, frame = grab_window_painted(hwnd, retries=2)
        layout = self._window_layout(hwnd, frame) if frame is not None else None
        if not layout or not layout.split or not self._transfer_heading(frame, layout):
            return False
        # Only the empty part of the native title bar, away from the window
        # buttons, message list, search field and chat header controls.
        px = layout.px
        x, y = (layout.split + frame.shape[1] - px(180)) // 2, layout.top + px(16)
        if x < layout.split + px(36) or x > frame.shape[1] - px(216):
            return False
        patch = np.s_[y-px(6):y+px(6), x-px(26):x+px(26)]
        heading = np.s_[layout.top+px(29):layout.header_end, layout.split+px(2):layout.split+px(190)]
        if np.ptp(frame[patch], axis=(0,1)).max() > 8:
            return False
        point = rect[0]+x, rect[1]+y

        def same():
            return (wg.IsWindow(hwnd) and wp.GetWindowThreadProcessId(hwnd)[1] == pid
                    and wg.GetClassName(hwnd) == win["cls"] and wg.GetWindowRect(hwnd) == rect
                    and wg.GetWindowText(hwnd) in ("微信", "Weixin", "WeChat")
                    and wg.GetForegroundWindow() == previous and wg.IsWindowVisible(hwnd)
                    and wg.IsWindowEnabled(hwnd) and not wg.IsIconic(hwnd)
                    and not any(wa.GetAsyncKeyState(k) & 0x8000 for k in (1, 2, 16, 17, 18, 91, 92)))

        if not same() or idle_time() < 4 or wa.GetCursorPos() != original:
            return False
        flags = win32con.SWP_NOSIZE | win32con.SWP_NOMOVE | win32con.SWP_NOACTIVATE | win32con.SWP_NOOWNERZORDER
        raised = False
        try:
            if not wg.GetWindowLong(hwnd, win32con.GWL_EXSTYLE) & win32con.WS_EX_TOPMOST:
                wg.SetWindowPos(hwnd, win32con.HWND_TOPMOST, 0, 0, 0, 0, flags)
                raised = True
                time.sleep(.1)
            if not same() or wa.GetCursorPos() != original or wg.WindowFromPoint(point) != hwnd:
                return False
            wa.SetCursorPos(point)
            time.sleep(.06)
            actual, live = grab_window(hwnd)
            if (live is None or actual != rect or live.shape != frame.shape
                    or not np.array_equal(frame[patch], live[patch])
                    or not np.array_equal(frame[heading], live[heading])
                    or not same() or wa.GetCursorPos() != point or wg.WindowFromPoint(point) != hwnd):
                return False
            _mouse_button_pair()
            time.sleep(.18)
            return wg.GetForegroundWindow() == hwnd
        finally:
            if raised and wg.IsWindow(hwnd) and wp.GetWindowThreadProcessId(hwnd)[1] == pid:
                wg.SetWindowPos(hwnd, win32con.HWND_NOTOPMOST, 0, 0, 0, 0, flags)
            if wa.GetCursorPos() == point:
                wa.SetCursorPos(original)

    def _focus_main(self, main_hwnd):
        previous = wg.GetForegroundWindow()
        if not force_foreground(main_hwnd):
            self.report_progress(self.max_pct, "等待电脑微信切到前台…")
            start = time.monotonic()
            deadline = start + 7
            manual = getattr(self.args, "manual_focus", False) and not self._manual_focus_used
            next_try = start + .25
            while (wg.GetForegroundWindow() != main_hwnd and wg.IsWindow(main_hwnd)
                   and time.monotonic() < deadline):
                time.sleep(.25)
                fg = wg.GetForegroundWindow()
                if fg == main_hwnd:
                    break
                if fg and fg != previous:
                    raise CaptureInputError("等待微信时前台窗口发生变化，未继续操作。")
                if idle_time() < 1.5 or time.monotonic() < next_try:
                    continue
                if force_foreground(main_hwnd):
                    break
                next_try = time.monotonic() + 1
                if manual and time.monotonic()-start >= 1 and idle_time() >= 4:
                    manual = False
                    self._manual_focus_used = True
                    self.report_progress(self.max_pct, "正在核对文件传输助手并唤起微信主窗口…")
                    if self._activate_transfer_title(main_hwnd, previous):
                        break
            if wg.GetForegroundWindow() != main_hwnd:
                raise CaptureInputError("电脑微信未能切到前台，请确认桌面空闲且微信可操作。")

    def ensure_file_transfer_chat(self, main_hwnd: int):
        self._focus_main(main_hwnd)
        ok, rect, img, pane_left = self.check_transfer_header(main_hwnd)
        if img is not None:
            layout = self._window_layout(main_hwnd, img)
            if self._search_focused(img, layout) and self._search_popup(main_hwnd, rect, layout):
                # Dismiss only Weixin's confirmed search overlay. It can hide
                # a sidebar result or intercept the first scroll.
                self._nav_guard(main_hwnd, rect)
                send_key(0x1B)
                for _ in range(15):
                    time.sleep(.10)
                    self._nav_guard(main_hwnd, rect)
                    if not self._search_popup(main_hwnd, rect, layout):
                        break
                else:
                    raise CaptureInputError("微信搜索浮层未收起，未点击下方的会话。")
                ok, rect, img, pane_left = self.check_transfer_header(main_hwnd)
        if ok:
            return True, rect, img, pane_left
        if img is None:
            raise CaptureInputError("电脑微信尚未绘制主窗口，未读取空白画面。")
        img, layout = self._open_chats(main_hwnd, rect, img)
        # Let the list and the right pane catch up with the active tab.
        end = time.monotonic() + 8
        sidebar_clicked = False
        while time.monotonic() < end:
            if layout and layout.split and chat_tab_state(img, layout) is True:
                if self._transfer_heading(img, layout):
                    return True, rect, img, layout.split
                row = None if sidebar_clicked else self._find_assistant(img, layout)
                if row:
                    self.report_progress(29, "已找到「文件传输助手」，正在切换会话…")
                if row and self._nav_click(main_hwnd, rect, img, row["cx"], row["cy"]):
                    sidebar_clicked = True
                    self.report_progress(30, "正在核对「文件传输助手」会话标题…")
                    result = self._wait_transfer(main_hwnd, rect)
                    if result:
                        return result
                elif self._search_label(img, layout):
                    result = self._search_transfer(main_hwnd, rect, img, layout)
                    if result:
                        return result
                    raise CaptureInputError("微信搜索后未找到可核实的文件传输助手会话，未导入其他聊天。")
            time.sleep(.15)
            img = self._nav_frame(main_hwnd, rect)
            layout = self._window_layout(main_hwnd, img) if img is not None else None
        raise CaptureInputError("电脑微信聊天列表未加载完整，未能核实文件传输助手的会话标题。")

    # ── Step 2: Detect chat pane bounds, scroll to bottom, group cards ───────
    def detect_chat_pane_bounds(self, img: np.ndarray, pane_left: int):
        h, w = img.shape[:2]
        layout = getattr(self, "_main_layout", None)
        px = layout.px if layout else int
        pane_top = layout.header_end + px(2) if layout else 82
        pane_right = w - px(18)
        # Detect the thin horizontal divider separating message list from bottom composer toolbar
        pane_bottom = int(h * 0.78)
        try:
            send_y = None
            br_items = self.ocr_crop(img[int(h * 0.72):h, int(w * 0.78):w], x0=int(w * 0.78), y0=int(h * 0.72))
            for it in br_items:
                if it["text"] in ("发送", "Send"):
                    send_y = int(it["y1"])
                    break
            search_lo = max(int(h * 0.50), (send_y - px(160)) if send_y else int(h * 0.60))
            search_hi = min(h - px(40), (send_y - px(68)) if send_y else int(h * 0.88))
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
                pane_bottom = max(int(h * 0.55), send_y - px(102))
        except Exception:
            pass
        return pane_left, pane_top, pane_right, pane_bottom

    def scroll_region_to_edge(self, hwnd: int, rect, x_rel: int, y_rel: int, clip_box, down: bool = True, max_bursts: int = 12):
        cx0, cy0, cx1, cy1 = clip_box
        seen_rect, prev = grab_window_painted(hwnd, body_box=clip_box)
        if prev is None or seen_rect != rect:
            self.set_incomplete("翻页前微信窗口已变化，未继续操作。")
            return None
        delta = -480 if down else 480
        main_pane = down and hwnd == self._main_hwnd
        started = time.monotonic()
        for burst in range(max_bursts):
            if self.elapsed() >= 555:
                break
            if main_pane and burst:
                if time.monotonic() - started >= 18:
                    break
                self._require_transfer_frame(hwnd, rect, prev, cx0)
                if burst in (3, 12, 24, 36):
                    self.report_progress(34, "正在从较早的聊天记录返回最新消息…")
            if wg.GetForegroundWindow() != hwnd:
                raise CaptureInputError("微信窗口已离开前台，已停止滚动以避免误操作。")
            # Only accelerate the jump to a known edge, never page traversal.
            # The first burst confirms movement; every event still checks its
            # window, and matching painted frames must confirm the boundary.
            steps = 4 if not burst else 9
            send_wheel(rect[0] + x_rel, rect[1] + y_rel, delta, steps=steps, step_delay=.014, owner=hwnd)
            time.sleep(0.16)
            seen_rect, curr = grab_window_painted(hwnd, body_box=clip_box)
            if curr is None or seen_rect != rect:
                self.set_incomplete("翻页时微信窗口画面变化，未确认消息边界。")
                return None
            trim_x1 = max(cx0 + 40, cx1 - 22)
            a = curr[cy0:cy1, cx0:trim_x1]
            b = prev[cy0:cy1, cx0:trim_x1]
            if a.shape != b.shape or a.size == 0:
                return None
            if cv2.norm(a, b, cv2.NORM_L1) / a.size < 0.12:
                return curr
            prev = curr
        self.set_incomplete("未能确认消息边界，请在电脑微信核对后重试。")
        return None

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
            send_click(x, y, owner=hwnd)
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
        """Use WeChat's native Copy only in the verified foreground window."""
        with self._copy_menu(host_hwnd, screen_x, screen_y) as context:
            if context is None:
                return ""
            pid, menu, backup = context
            for delay in (0.02, 0.04) + (0.06,) * 7:
                time.sleep(delay)
                if wg.GetForegroundWindow() not in (host_hwnd, menu):
                    return ""
                if not _clipboard_from_weixin(pid):
                    continue
                try:
                    cb.OpenClipboard()
                    try:
                        if (_clipboard_from_weixin(pid) and cb.IsClipboardFormatAvailable(win32con.CF_UNICODETEXT)
                                and not cb.IsClipboardFormatAvailable(win32con.CF_HDROP)
                                and not cb.IsClipboardFormatAvailable(win32con.CF_DIB)):
                            txt = str(cb.GetClipboardData(win32con.CF_UNICODETEXT) or "").strip()
                            if txt:
                                backup["text_only"] = True
                                return txt
                    finally:
                        cb.CloseClipboard()
                except Exception:
                    pass
            return ""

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
        rows = gray[y0:y1, div_x0:div_x1]
        raw_divs = []
        if rows.shape[1] >= 40:
            diff = np.abs(rows.astype(np.float32) - bg_g)
            likely = np.flatnonzero(np.mean((diff >= 4.0) & (diff <= 42.0), axis=1) > .72)
            raw_divs = [int(y0 + y) for y in likely if pixel_std(rows[y]) < 7.5]
        dividers = []
        for y in raw_divs:
            if not dividers or y - dividers[-1] > 4:
                dividers.append(y)
            else:
                dividers[-1] = y

        # Build isolated message slots; split further if multiple timestamp headers sit in one slot
        ts_rows = sorted(
            # Header clocks sit flush against the right margin. A duration on
            # the bottom right of a video is inside the bubble, not a new row.
            [it for it in ocr_items if TIMESTAMP_RE.fullmatch(it["text"].strip())
             and it["x1"] >= w * .52 and it["x2"] >= w * .78],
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
        if pixel_std(g0) < 1.5 or pixel_std(g1) < 1.5:
            return -1, 0.0
        mean_diff = cv2.norm(g1, g0, cv2.NORM_L1) / g1.size
        if mean_diff < 0.18:
            return 0, 1.0
        exact = _verified_scroll_shift(g0, g1)
        if exact is not None:
            return exact

        strip_h = min(56, max(32, bh // 11))
        votes = []

        # Direction A: top overlap zone of curr_body matched inside prev_body
        top_limit = max(strip_h + 6, int(bh * 0.45))
        top_cands = []
        for sy in range(4, top_limit - strip_h, 14):
            strip = g1[sy:sy + strip_h, :]
            std = pixel_std(strip)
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
            std = pixel_std(strip)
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

    @staticmethod
    def _record_key(text):
        return re.sub(r"\s+", "", text).casefold()

    @staticmethod
    def _same_card_pixels(original, current, card):
        # Do not follow an old screen point after a scroll or a window change.
        # Qt may tint a card on hover without changing any of the lettering.
        if current is None or original.shape != current.shape:
            return False
        left, top, right, bottom = (int(card[k]) for k in ("x1", "y1", "x2", "y2"))
        if not (0 <= left < right <= current.shape[1] and 0 <= top < bottom <= current.shape[0]):
            return False
        a, b = original[top:bottom, left:right], current[top:bottom, left:right]
        if min(pixel_std(a), pixel_std(b)) < 3:
            return False
        return np.array_equal(a, b) or cv2.matchTemplate(b, a, cv2.TM_CCOEFF_NORMED)[0, 0] >= .994

    def _refind_transfer_card(self, hwnd, original):
        if getattr(self.args, "record_index", 0):
            # After a scroll an identical preview can represent another forward.
            # An ordinal is only valid on the continuously verified timeline.
            return None
        ok, rect, frame, left = self.check_transfer_header(hwnd)
        if not ok:
            return None
        box = self.detect_chat_pane_bounds(frame, left)
        x0, y0, x1, y1 = box
        rows = self.ocr_crop(frame[y0:y1, x0:x1], x0=x0, y0=y0)
        entries = self.extract_transfer_timeline(frame, rows, box)
        picked = self.select_transfer_entries(entries, self.args.selection, self.target_keyword, self.args.recent_count)
        key = self._record_key(original["text"])
        matches = [c for c in entries if c.get("is_merged") and self._record_key(c["text"]) == key]
        if len(matches) != 1 or not picked or picked[-1] is not matches[0]:
            return None
        return rect, frame, matches[0]

    @staticmethod
    def _preview_key(text):
        # Punctuation, invisible spacing and line breaks often differ between
        # the small transfer card and the full record.
        return re.sub(r"[\s\u200b。，,、.…:：！!？?]+", "", text).casefold()

    @staticmethod
    def _short_record_title(title, label):
        # Weixin also uses just the conversation name in the native caption.
        # A prefix/substring is not sufficient, even for a clipped title.
        return bool(label and label not in ("微信", "wechat", "weixin", "聊天记录", "chathistory")
                    and title == label + "的聊天记录")

    @staticmethod
    def _record_headers(rows, width):
        # A record viewer has sender/clock pairs, unlike the conversation list
        # and ordinary chat windows, which may have the very same caption.
        return [stamp for stamp in rows if stamp["x1"] >= width * .52
                and TIMESTAMP_RE.fullmatch(stamp["text"].strip())
                and any(row["x2"] < stamp["x1"] - 15 and abs(row["cy"]-stamp["cy"]) < 12
                        for row in rows)]

    @staticmethod
    def _preview_lines(card):
        # Exclude the title and footer. An attachment marker alone is not
        # a text match. Keep filenames, numbers and punctuation in the hint.
        for row in card["lines"][1:]:
            text = unicodedata.normalize("NFKC", row["text"]).strip()
            if not text or re.fullmatch(r"聊天记录|Chat\s*History", text, re.I):
                continue
            sender, colon, hint = text.partition(":")
            if not colon:
                if not text.startswith("["):
                    continue
                sender, hint = "", text
            hint = hint.strip()
            tag = re.fullmatch(r"\[([^\]]+)\]", hint)
            if tag:
                yield sender.strip(), tag[1].casefold(), ""
            else:
                hint = re.sub(r"^\[(?:文件|File)\]\s*", "", hint, flags=re.I)
                if hint:
                    yield sender.strip(), "text", hint

    def _matches_record_preview(self, rows, card, height, abbreviated):
        body = self._preview_key("".join(row["text"] for row in rows))
        hints = set()
        nested = 0
        for _, kind, text in self._preview_lines(card):
            if kind in ("聊天记录", "chat history"):
                nested += 1
            elif kind == "text":
                hint = self._preview_key(text)
                if len(hint) >= 4:
                    hints.add(hint)
        hits = [hint for hint in hints if hint in body]
        if hits and (not abbreviated or len(hits) >= 2 or max(map(len, hits)) >= 5):
            return True
        if nested and not hints:
            children = self.detect_nested_cards_in_page(rows, 0, 74, height-14)
            if len(children) == nested:
                return True
        return False

    @staticmethod
    def _picture_preview_count(card):
        return sum(kind in ("图片", "image", "photo")
                   for _, kind, _ in VisualWeChatCapturer._preview_lines(card))

    def _record_photos(self, frame, rows, card):
        # A name can be a single symbol that OCR omits. Match pictured
        # messages to their own right-aligned timestamps, not to avatars,
        # file icons or the first picture repeated at the next page seam.
        expected = self._picture_preview_count(card)
        if not expected:
            return False
        h, w = frame.shape[:2]
        times = sorted(row["cy"] for row in rows if row["x1"] >= w*.52 and
                       TIMESTAMP_RE.fullmatch(row["text"].strip()))
        required = min(2, expected)
        if len(times) < required:
            return False
        photos = self.detect_visual_image_bubbles(frame, (60, 74, w-20, h-14), rows, is_transfer_pane=False)
        slots = sum(any(start < photo["cy"] < end for photo in photos)
                    for start, end in zip(times, times[1:]+[h-14]))
        return slots >= required

    def _preview_evidence(self, frame, rows, card, mode):
        h, w = frame.shape[:2]
        headers = self._record_headers(rows, w)
        lines = list(self._preview_lines(card))
        hints = [self._preview_key(text) for _, kind, text in lines if kind == "text"]
        if mode == "reread":
            # A second OCR reading cannot authorize a viewer by itself. Match
            # an actual message in its clock-delimited slot, not a sender or
            # a substring assembled across two different messages.
            stamps = sorted(r["cy"] for r in headers if r["x2"] >= w * .78)
            for i, (start, end) in enumerate(zip(stamps, stamps[1:] + [h-14])):
                if i >= len(lines):
                    break
                _, kind, text = lines[i]
                body = [row["text"] for row in rows if start+12 < row["cy"] < end-12]
                if kind in ("聊天记录", "chat history"):
                    if not any(MERGED_TITLE_RE.fullmatch(t.strip()) for t in body):
                        return False
                elif kind == "text":
                    hint = self._preview_key(text)
                    if len(hint) >= 5 and self._preview_key("".join(body)).startswith(hint):
                        return True
            return False
        if mode == "unnamed":
            return self._record_photos(frame, rows, card)
        if mode == "symbol" and not headers:
            dates = [row for row in rows if row["x1"] >= w*.52 and row["x2"] >= w*.78
                     and TIMESTAMP_RE.fullmatch(row["text"].strip())]
            return bool(dates and hints and self._matches_record_preview(rows,card,h,True))
        if mode != "exact" and not headers:
            return False
        if self._matches_record_preview(rows, card, h, mode != "exact"):
            return True
        # A contradictory caption is not redeemed by two unrelated photos.
        if hints:
            # When a short note accompanies media, require the entire note
            # as its own message, not a substring of a sender or a screenshot.
            if not headers or not all(2 <= len(hint) <= 4 for hint in hints):
                return False
            body = {self._preview_key(row["text"]) for row in rows
                    if row["x1"] < w*.52 and not any(abs(row["cy"]-ts["cy"]) < 12 for ts in headers)}
            if not all(hint in body for hint in hints):
                return False
            if len(hints) > 1:
                return True
        photos = self._record_photos(frame, rows, card)
        if photos and mode == "exact":
            return True
        # For a symbol/format difference, media-only records also need
        # independent sender evidence. No generic-title or count-only match.
        if not headers or mode in ("generic", "clipped", "symbol"):
            return False
        senders = {_caption_parts(row["text"])[2] for row in rows if row["x1"] < w*.52
                   and any(abs(row["cy"]-ts["cy"]) < 12 for ts in headers)}
        same_sender = any(_caption_parts(sender)[2] in senders for sender, _, _ in lines
                          if _caption_parts(sender)[2])
        if photos and same_sender and (len(headers) >= 2 or hints):
            return True
        if not same_sender:
            return False
        if any(kind in ("视频", "video") for _, kind, _ in lines):
            tiles = self.detect_visual_image_bubbles(frame, (60, 74, w-20, h-14), rows)
            return any(record_duration(tile, rows) for tile in tiles)
        if any(kind in ("文件", "file") for _, kind, _ in lines):
            return bool(self.detect_file_cards_in_page(rows, body_bottom=h-14))
        return False

    def _confirm_reused_record(self, hwnd, card, *, mode="exact"):
        # Only an eligible window brought forward by this click may be read.
        # A reused viewer may be scrolled partway through the target record.
        rect, frame = grab_window_painted(hwnd, retries=5)
        if frame is None or wg.GetForegroundWindow() != hwnd:
            return False
        h, w = frame.shape[:2]
        identity = (wp.GetWindowThreadProcessId(hwnd)[1], wg.GetWindowText(hwnd))
        scrolled = False
        for _ in range(3):
            if wg.GetForegroundWindow() != hwnd:
                return False
            rows = self.ocr_crop(frame[74:-14, 60:-10], x0=60, y0=74)
            if wg.GetForegroundWindow() != hwnd or wg.GetWindowRect(hwnd) != rect:
                return False
            if self._preview_evidence(frame, rows, card, mode):
                return True
            right_dates = any(row["x1"] >= w*.52 and TIMESTAMP_RE.fullmatch(row["text"].strip())
                              for row in rows)
            if not scrolled and (self._record_headers(rows, w) or
                                 (right_dates and self._picture_preview_count(card))):
                frame = self.scroll_region_to_edge(hwnd, rect, w//2, h//2,
                                                   (14, 74, w-16, h-14), down=False, max_bursts=24)
                scrolled = True
                if frame is None:
                    return False
                continue
            # Empty shells and delayed text are common. Recheck changed pixels
            # in place. Never reclick a card with an open but unverified viewer.
            end = time.monotonic() + .75
            while time.monotonic() < end:
                time.sleep(.12)
                if wg.GetForegroundWindow() != hwnd:
                    return False
                actual, painted = grab_window_painted(hwnd, retries=2)
                if actual != rect or painted is None:
                    return False
                if not np.array_equal(frame[74:-14, 60:-24], painted[74:-14, 60:-24]):
                    frame = painted
                    break
            else:
                # A compact nested card can use just the chat name as its
                # caption. Small text in the first render sometimes loses a
                # character. Read the same stable body at a second scale and
                # reapply all of the sender/time and preview checks.
                if mode in ("plain", "short", "reread") and self.elapsed() < 550:
                    return self._verify_small_record_text(hwnd, identity, rect, frame, card, mode)
                return False
        return False

    def _verify_small_record_text(self, hwnd, identity, rect, frame, card, mode):
        def unchanged():
            return (wg.IsWindow(hwnd) and wg.GetForegroundWindow() == hwnd
                    and wg.GetWindowRect(hwnd) == rect
                    and (wp.GetWindowThreadProcessId(hwnd)[1], wg.GetWindowText(hwnd)) == identity)
        if not unchanged():
            return False
        region = frame[74:-14, 60:-10]
        if not region.size or region.size > 6_000_000:
            return False
        self.report_progress(self.max_pct, "正在复核同一份聊天记录的时间和预览文字…")
        larger = cv2.resize(region, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)
        rows = []
        for row in self.ocr_crop(larger):
            item = dict(row)
            for key in ("x1", "x2", "cx"):
                item[key] = row[key]/2 + 60
            for key in ("y1", "y2", "cy"):
                item[key] = row[key]/2 + 74
            item.update(w=row["w"]/2, h=row["h"]/2)
            rows.append(item)
        if not unchanged() or not self._preview_evidence(frame, rows, card, mode):
            return False
        actual, current = grab_window(hwnd)
        return (actual == rect and current is not None and unchanged()
                and np.array_equal(frame[74:-14, 60:-24], current[74:-14, 60:-24]))

    def _popup_title_mode(self, title, label, card, owner, nested):
        if not label or label in ("微信", "weixin", "wechat", "设置", "settings"):
            return None
        if label in ("聊天记录", "chathistory"):
            return "generic"
        if title == label and MERGED_TITLE_RE.search(label) and title not in ("的聊天记录",):
            return "exact"
        if self._short_record_title(title, label):
            return "short"
        footer = (len(card["lines"]) >= 3 and
                  self._record_key(card["lines"][-1]["text"]) in ("聊天记录", "chathistory"))
        if nested and title == label and footer:
            return "plain"
        if (nested and title == "的聊天记录" and label.endswith("的聊天记录")
                and len(label) > len(title) and self._picture_preview_count(card) >= 2
                and self._record_key(wg.GetWindowText(owner)) == label):
            return "unnamed"
        if footer and _RECORD_SUFFIX.search(label):
            stem = _caption_parts(label)[1]
            if title in ("的聊天记录", "聊天记录") and stem and not any(ch.isalnum() for ch in stem):
                return "symbol"
            clipped = _caption_parts(title)[1]
            if clipped.endswith("...") and len(clipped.rstrip(".")) >= 4 and stem.startswith(clipped.rstrip(".")):
                return "clipped"
        if (MERGED_TITLE_RE.search(title) or footer) and _caption_variant(title, label):
            return "variant"
        return None

    def _reread_nested_title(self, frame, card):
        """Read the entire original title line in isolation, at native scale.
        Scaling a whole page can repeat the same spurious leading character.
        Do not trim the title to fit a candidate window.
        """
        lines = card["lines"]
        if (frame is None or len(lines) < 3 or
                not MERGED_TITLE_RE.fullmatch(lines[-1]["text"].strip()) or
                not any(kind == "text" and len(self._preview_key(text)) >= 5
                        for _, kind, text in self._preview_lines(card))):
            return ""
        title = lines[0]
        left, top, right, bottom = (round(title[k]) for k in ("x1","y1","x2","y2"))
        if not (0 <= left < right <= frame.shape[1] and 74 <= top < bottom <= frame.shape[0]-14):
            return ""
        crop = frame[max(74,top-4):min(bottom+3, round(lines[1]["y1"])), max(0,left-6):right+44]
        rows = self.ocr_crop(crop)
        if len(rows) != 1 or rows[0].get("score", 0) < .90:
            return ""
        original = self._record_key(title["text"])
        recovered = self._record_key(rows[0]["text"])
        if (not recovered or re.findall(r"\d+", original) != re.findall(r"\d+", recovered)
                or _NAME_DECORATIONS.findall(original) != _NAME_DECORATIONS.findall(recovered)):
            return ""
        return recovered

    def _wait_record_open(self, owner, pid, before, card, nested, deadline, source_frame=None):
        """Only retry a click when the original owner stayed foreground.
        A record becoming foreground is the expected outcome, not focus loss.
        """
        title = self._record_key(card["lines"][0]["text"])
        stage = "内层记录" if nested else "合并记录"
        reason = ""
        first_seen = {}
        next_check = time.monotonic()+.4
        pending_viewer = False
        reread = None
        while time.monotonic() < deadline:
            time.sleep(.08)
            handle = wg.GetForegroundWindow()
            if handle == owner and time.monotonic() >= next_check and not pending_viewer:
                # A newly created viewer can remain behind its caller. Only
                # raise a unique exact title from this click, never an older
                # or unrelated window, and never while another app has focus.
                next_check = time.monotonic()+.45
                candidates = [w for w in enum_wechat_windows() if w["pid"] == pid
                              and w["hwnd"] not in before and w["hwnd"] not in self.opened_popups
                              and w.get("w",0) >= 300 and w.get("h",0) >= 300
                              and "ToolSaveBits" not in w.get("cls","")
                              and self._record_key(w.get("title","")) == title
                              and MERGED_TITLE_RE.search(title) and title not in ("聊天记录","chathistory","的聊天记录")]
                if candidates:
                    pending_viewer = True
                    reason = "已发现后台聊天记录，无法唯一核实前台窗口，未重复点击。"
                    if len(candidates) == 1 and wg.GetForegroundWindow() == owner:
                        fresh = candidates[0]["hwnd"]
                        if (wg.IsWindow(fresh) and wp.GetWindowThreadProcessId(fresh)[1] == pid
                                and self._record_key(wg.GetWindowText(fresh)) == title):
                            force_foreground(fresh)
                    continue
            if not handle or handle == owner:
                continue
            try:
                if wp.GetWindowThreadProcessId(handle)[1] != pid:
                    reason = "其他程序占用了前台，未点击其他窗口。"
                    continue
                if handle in self.opened_popups:
                    reason = "微信返回了上一层，未继续读取。"
                    continue
                cls = wg.GetClassName(handle)
                bounds = wg.GetWindowRect(handle)
                label = self._record_key(wg.GetWindowText(handle))
                if ("ToolSaveBits" in cls or bounds[2]-bounds[0] < 300 or bounds[3]-bounds[1] < 300):
                    reason = "微信弹出了其他菜单或提示，未点击该窗口。"
                    continue
                since = first_seen.setdefault(handle, time.monotonic())
                mode = self._popup_title_mode(title, label, card, owner, nested)
                if (not mode and nested and time.monotonic()-since >= .24
                        and label and label not in ("微信", "weixin", "wechat", "设置", "settings")
                        and handle != self._main_hwnd and cls.startswith("Qt")):
                    if reread is None:
                        reread = self._reread_nested_title(source_frame, card)
                    if reread == label:
                        if (wg.GetForegroundWindow() != handle or not wg.IsWindow(handle)
                                or wp.GetWindowThreadProcessId(handle)[1] != pid
                                or self._record_key(wg.GetWindowText(handle)) != label):
                            reason = "重读卡片标题时窗口发生变化，未继续读取。"
                            continue
                        mode = "reread"
                if not mode:
                    if MERGED_TITLE_RE.search(label):
                        reason = "已打开聊天记录，但窗口标题和原卡片不符，未导入。"
                    elif reread is not None:
                        reason = "重读卡片后仍无法核对窗口标题，未导入其他记录。"
                    else:
                        reason = "微信打开的窗口还不能确认为聊天记录。"
                    continue
                if mode == "generic" and time.monotonic()-since < .32:
                    # A default caption often precedes the real title.
                    continue
            except Exception:
                reason = "微信窗口在核对时已关闭。"
                continue
            reused = handle in before
            if reused or pending_viewer or mode != "exact":
                if not self._confirm_reused_record(handle, card, mode=mode):
                    if self.result["incomplete"]:
                        return None
                    # A late title may have superseded the generic caption.
                    if (wg.IsWindow(handle) and wg.GetForegroundWindow() == handle and
                            self._record_key(wg.GetWindowText(handle)) != label):
                        reason = "微信窗口的标题仍在更新。"
                        continue
                    self.set_incomplete(f"{stage}已打开，但预览和窗口正文未能相互核实，未导入其他记录。")
                    return None
            if (wg.GetForegroundWindow() != handle or not wg.IsWindow(handle)
                    or wp.GetWindowThreadProcessId(handle)[1] != pid
                    or self._record_key(wg.GetWindowText(handle)) != label):
                self.set_incomplete(f"核对{stage}时窗口发生变化，未继续读取。")
                return None
            self.opened_popups.append(handle)
            popup = {"hwnd": handle, "pid": pid, "label": label, "reused": reused, "match": mode}
            self._record_windows[handle] = (pid, label)
            self._record_hints[handle] = tuple(kind for _, kind, _ in self._preview_lines(card))
            return popup
        if pending_viewer or wg.GetForegroundWindow() != owner:
            self.set_incomplete(f"{stage}核验失败。" + (reason or "微信未返回原窗口，未继续点击。"))
        return None

    def open_record_card(self, owner, rect, frame, card, *, nested=False):
        """A bounded handshake shared by outer and nested record cards."""
        pid = wp.GetWindowThreadProcessId(owner)[1]
        before = {w["hwnd"] for w in enum_wechat_windows() if w["pid"] == pid}
        before.add(owner)
        for attempt, budget in enumerate((2.8, 2.4, 3.4)):
            if self.elapsed() >= 548:
                break
            if wg.GetForegroundWindow() != owner:
                # A popup can arrive between the last poll and the retry.
                if attempt:
                    return self._wait_record_open(owner, pid, before, card, nested, time.monotonic()+1.4, frame)
                until = time.monotonic() + 1.0
                while wg.GetForegroundWindow() != owner and time.monotonic() < until:
                    time.sleep(.08)
                if wg.GetForegroundWindow() != owner:
                    self.set_incomplete("准备打开记录时原微信窗口不在前台，未尝试点击其他窗口。")
                    return None
            actual, current = grab_window_painted(owner, retries=3)
            if actual != rect or not self._same_card_pixels(frame, current, card):
                fresh = None if nested else self._refind_transfer_card(owner, card)
                if not fresh:
                    self.set_incomplete("原聊天记录卡片已变化或移出画面，未改抓其他消息。")
                    return None
                rect, frame, card = fresh
                actual, current = grab_window_painted(owner, retries=3)
                if actual != rect or not self._same_card_pixels(frame, current, card):
                    self.set_incomplete("微信中的卡片位置仍在变化，未使用旧坐标。")
                    return None
            if attempt:
                self.report_progress(self.max_pct, f"已核对同一张卡片，正在重新打开聊天记录（{attempt+1}/3）…")
            if not attempt:
                px, py = card["click_x"], card["click_y"]
            else:
                line = card["lines"][0 if attempt == 1 else len(card["lines"]) // 2]
                px, py = int(line["cx"]), int(line["cy"])
            if not (card["x1"] <= px <= card["x2"] and card["y1"] <= py <= card["y2"]):
                self.set_incomplete("聊天记录卡片未完整显示，已停止点击。")
                return None
            if (not wg.IsWindow(owner) or wp.GetWindowThreadProcessId(owner)[1] != pid or
                    wg.GetForegroundWindow() != owner or wg.GetWindowRect(owner) != rect):
                self.set_incomplete("打开记录前原窗口已变化，未使用旧位置。")
                return None
            send_click(rect[0]+px, rect[1]+py, owner=owner)
            popup = self._wait_record_open(owner, pid, before, card, nested, time.monotonic()+budget, current)
            if popup or self.result["incomplete"]:
                return popup
        self.set_incomplete("已核对并重试打开同一张卡片，微信仍未显示匹配的聊天记录窗口。")
        return None

    def release_record(self, popup, keep=False):
        handle = popup["hwnd"]
        self._record_windows.pop(handle, None)
        self._record_hints.pop(handle, None)
        if handle in self.opened_popups:
            self.opened_popups.remove(handle)
        if keep or popup["reused"]:
            return
        try:
            if (wg.IsWindow(handle) and wp.GetWindowThreadProcessId(handle)[1] == popup["pid"]
                    and self._record_key(wg.GetWindowText(handle)) == popup["label"]):
                wg.PostMessage(handle, win32con.WM_CLOSE, 0, 0)
        except Exception:
            pass

    def wait_popup_rendered(self, popup_hwnd: int, timeout: float = 2.4):
        """Require two painted frames from the selected, foreground record."""
        deadline = time.monotonic() + timeout
        last_rect = None
        while time.monotonic() < deadline and self.elapsed() < 560:
            if not wg.IsWindow(popup_hwnd) or wg.GetForegroundWindow() != popup_hwnd:
                self.set_incomplete("聊天记录窗口已关闭或切换，未继续抓取其他窗口。")
                return None, None
            rect, img = grab_window(popup_hwnd)
            if img is not None and _painted_body(img[80:-24, 55:-24]):
                if rect == last_rect and wg.GetForegroundWindow() == popup_hwnd:
                    return rect, img
                last_rect = rect
            else:
                last_rect = None
            time.sleep(.14)
        return None, None

    # ── Step 4: Structure popup OCR lines into clean WeChat transcript ───────
    @staticmethod
    def _color_icon(patch):
        """Isolate a single compact color glyph, never a name or avatar."""
        if not patch.size:
            return None
        yy, xx = np.nonzero(np.ptp(patch, axis=2) > 32)
        if len(xx) < 5 or xx.max()-xx.min() > 22 or yy.max()-yy.min() > 22:
            return None
        gray = cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY)
        ink = cv2.absdiff(gray, np.full_like(gray, int(np.median(gray)))) > 24
        cols = ink.any(axis=0)
        a, b = int(xx.min()), int(xx.max()+1)
        while a and cols[a-1]:
            a -= 1
        while b < len(cols) and cols[b]:
            b += 1
        active = np.flatnonzero(ink[:, a:b].any(axis=1))
        if not len(active):
            return None
        tile = patch[active[0]:active[-1]+1, a:b]
        ht, wd = tile.shape[:2]
        if not (7 <= ht <= 24 and 7 <= wd <= 24 and .72 < wd/ht < 1.35):
            return None
        return a, b, tile

    @staticmethod
    def _emoji_store():
        local = os.environ.get("LOCALAPPDATA")
        if not local:
            return None
        return Path(local) / "Cantor" / "Tools" / "wechat-ocr" / "glyphs-v1.json"

    def _emoji_symbol(self, img, icon, caption, base):
        # Store only hashes of individual emoji bitmaps and one Unicode
        # symbol. Never use a stored nickname or the symbol to authorize a
        # conversation. Require a visible matching glyph in the native title.
        if self._glyphs is None:
            self._glyphs = {}
            path = self._emoji_store()
            if path:
                try:
                    if path.stat().st_size < 65536:
                        table = json.loads(path.read_text(encoding="utf8"))
                        if isinstance(table, dict):
                            self._glyphs = {k:v for k,v in table.items()
                                if re.fullmatch(r"[0-9a-f]{64}", k) and isinstance(v,str)
                                and len(v) == 1 and _NAME_DECORATIONS.fullmatch(v)
                                and unicodedata.category(v) == "So"}
                except (OSError, ValueError):
                    pass
        glyph = hashlib.sha256(bytes(icon.shape)+icon.tobytes()).hexdigest()
        name = caption.removesuffix("的聊天记录").rstrip("\ufe0f") if caption.endswith("的聊天记录") else ""
        if (len(name)>1 and name[:-1] == base and _NAME_DECORATIONS.fullmatch(name[-1])
                and unicodedata.category(name[-1]) == "So"):
            top = self._color_icon(img[35:74, 22:min(432,img.shape[1]-66)])
            if top is not None:
                a, b = (cv2.resize(tile,(24,24)) for tile in (top[2],icon))
                if (cv2.absdiff(a,b).mean() < 15
                        and cv2.matchTemplate(a,b,cv2.TM_CCOEFF_NORMED)[0,0] > .85):
                    if self._glyphs.get(glyph) != name[-1]:
                        self._glyphs[glyph] = name[-1]
                        self._new_glyph = True
        return self._glyphs.get(glyph)

    def _save_verified_glyphs(self):
        path = self._emoji_store()
        if not path or not self._new_glyph:
            return
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(f".{os.getpid()}.tmp")
            tmp.write_text(json.dumps(dict(list(self._glyphs.items())[-512:]), ensure_ascii=False),encoding="utf8")
            os.replace(tmp, path)
        except OSError:
            pass  # This optional cache must never block an import.

    def _consistent_sender(self, img, patch, caption):
        """Repeated identical pixels should not create multiple participants
        just because the OCR detector cropped a slightly different margin."""
        if not patch.size:
            return ""
        gray = cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY)
        bg = int(np.median(gray))
        yy,xx = np.nonzero(cv2.absdiff(gray, np.full_like(gray,bg)) > 24)
        if (not len(xx) or not 2 <= xx.min() <= 36 or xx.max() >= patch.shape[1]-2
                or xx.max()-xx.min() > 95 or yy.min() < 1 or yy.max() >= patch.shape[0]-1 or yy.max()-yy.min() < 6):
            return ""
        cropped = patch[yy.min():yy.max()+1,xx.min():xx.max()+1]
        key = (cropped.shape, hashlib.sha256(cropped.tobytes()).digest())
        if key in self._sender_reads:
            return self._sender_reads[key]
        color = self._color_icon(patch)
        stop = int(xx.max()+1)
        if color is not None:
            # Corporate contacts can have a colored annotation in the
            # middle of the label. Never strip it as a trailing emoji.
            if color[1] != stop or color[0]-xx.min() < 7:
                return ""
            stop = color[0]
        src=patch[max(0,int(yy.min())-3):int(yy.max())+4, max(0,int(xx.min())-3):stop]
        crop=cv2.copyMakeBorder(src,6,6,6,6,cv2.BORDER_CONSTANT,value=(bg,bg,bg))
        result = self.ocr_crop(cv2.resize(crop,None,fx=3,fy=3,interpolation=cv2.INTER_CUBIC))
        name = ""
        if len(result)==1 and result[0].get("score",0)>=.94 and re.search(r"\w",result[0]["text"]):
            name = result[0]["text"].strip()
            if "@" in name:
                return ""
            if color is not None:
                suffix=self._emoji_symbol(img,color[2],caption,name)
                if suffix:
                    name+=suffix
                else:
                    name=""  # Keep the initial read when the glyph is unknown.
        if len(self._sender_reads)<256:
            self._sender_reads[key]=name
        return name

    @staticmethod
    def _punctuation_sender(caption, patch):
        """A tiny punctuation-only name may never produce an OCR box.
        Require the corresponding native title AND an isolated glyph of
        the right size, shape and position on this individual message."""
        match = re.fullmatch(r"([。．.·])的聊天记录", (caption or "").strip())
        if not match or patch.size == 0:
            return ""
        gray = cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY)
        contrast = np.abs(gray.astype(np.int16) - int(np.median(gray)))
        yy, xx = np.nonzero(contrast > 26)
        if not 2 <= len(yy) <= 32 or not 3 <= xx.min() <= 26:
            return ""
        width, height = xx.max()-xx.min()+1, yy.max()-yy.min()+1
        if max(width, height) > 7:
            return ""
        glyph = match[1]
        if glyph == "。":
            ink = contrast[yy.min():yy.max()+1, xx.min():xx.max()+1]
            if min(width, height) < 3 or np.min(ink[1:-1, 1:-1]) > 26:
                return ""
        elif max(width, height) > 4:
            return ""
        mid = (yy.max()+yy.min())/2
        if (glyph == "·" and abs(mid-13) <= 2) or (glyph != "·" and 15 <= mid <= 21):
            return glyph
        return ""

    def _recover_sender_labels(self, img, rows, top, bottom, caption=""):
        """Re-read only a missed name alongside a complete record timestamp.
        Never infer a sender from a neighboring message or another viewer."""
        width = img.shape[1]
        found = []
        for stamp in rows:
            if (stamp["x1"] < width*.52 or stamp["x2"] < width*.86
                    or not TIMESTAMP_RE.fullmatch(stamp["text"].strip())):
                continue
            labels = [r for r in rows if r["x2"] < stamp["x1"] - 15 and abs(r["cy"] - stamp["cy"]) < 12]
            y = round(stamp["cy"])
            if not (top+13 <= y <= bottom-13):
                continue
            left, right = 72, int(stamp["x1"])-16
            patch = img[y-13:y+13, left:right]
            glyph = self._punctuation_sender(caption, patch)
            canonical = glyph
            if not canonical and len(labels) <= 1 and caption and self._record_windows:
                canonical = self._consistent_sender(img, patch, caption)
            if labels:
                if len(labels) == 1:
                    labels[0]["sender_line"] = True
                    if canonical:
                        labels[0].update(text=canonical, verified_label=True)
                continue
            if canonical:
                # The first view of a row can miss the name. Use the same
                # isolated-glyph read as a subsequent overlapping viewport.
                ink = np.abs(cv2.cvtColor(patch,cv2.COLOR_BGR2GRAY).astype(np.int16)
                             - int(np.median(patch))) > 24
                cols = np.flatnonzero(ink.any(axis=0))
                if len(cols):
                    x1, x2 = int(left+cols[0]), int(left+cols[-1]+1)
                    found.append(dict(text=canonical, x1=x1, x2=x2, cx=(x1+x2)/2,
                                      y1=y-8, y2=y+8, cy=y, h=16, w=x2-x1, score=1.0,
                                      sender_line=True, verified_label=True))
                continue
            if not _painted_body(patch):
                continue
            # Crop and magnify the actual line. A blank left side, a
            # picture, a clipped name or a low-confidence read stays empty.
            gray = cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY)
            mask = cv2.absdiff(gray, np.full_like(gray, int(np.median(gray)))) > 26
            yy, xx = np.nonzero(mask)
            if (not len(xx) or xx.min() < 2 or xx.min() > 75 or xx.max() >= patch.shape[1]-2
                    or yy.min() < 1 or yy.max() >= 25 or mask.mean() > .38):
                continue
            end = min(patch.shape[1], int(xx.max())+10)
            scale = 3
            zoom = cv2.resize(patch[:, :end], None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
            candidates = self.ocr_crop(zoom)
            if len(candidates) != 1:
                continue
            row = candidates[0]
            if row.get("score", 0) < .85 or not re.search(r"\w", row["text"]):
                continue
            name = dict(row)
            for field in ("x1", "cx", "x2"):
                name[field] = left + row[field]/scale
            for field in ("y1", "cy", "y2"):
                name[field] = y-13 + row[field]/scale
            name["w"], name["h"] = row["w"]/scale, row["h"]/scale
            if abs(name["cy"] - stamp["cy"]) < 9 and name["x2"] < stamp["x1"]-15:
                name["sender_line"] = True
                found.append(name)
        return sorted(rows+found, key=lambda r: (r["cy"],r["x1"])) if found else rows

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
            row_items = sorted((it for it in row["items"] if _file_card_text(it)), key=lambda x: x["x1"])
            if not row_items:
                continue
            # Check if this row is a header row: sender on left + timestamp on right
            if len(row_items) >= 2 and row_items[-1]["x1"] >= popup_w * 0.58 and TIMESTAMP_RE.search(row_items[-1]["text"]):
                sender = " ".join(x["text"] for x in row_items[:-1]).strip()
                ts = re.sub(r"(\d{1,2}日)(\d{1,2}:\d{2})", r"\1 \2", row_items[-1]["text"].strip())
                line_text = f"{sender} {ts}".strip()
            else:
                line_text = " ".join(_file_card_text(x) for x in row_items).strip()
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
            # The sender and timestamp live outside the card. In compact
            # layouts that row, or even the preceding footer, can be in the
            # 170px search band. The first line *inside* the card is its
            # title, including captions with no chat-history suffix.
            boundaries = [line["cy"] for line in page_items
                          if line["cy"] < ft["cy"] - 15 and (
                              (line["x1"] > ft["x1"] + 150
                               and TIMESTAMP_RE.fullmatch(line["text"].strip()))
                              or any(line is other for other in footers))]
            start = max(boundaries, default=-1)
            above = sorted((line for line in above if line["cy"] > start + 12),
                           key=lambda line: (line["y1"], line["x1"]))
            if not above:
                continue
            title_item = above[0]
            cy1, cy2 = title_item["y1"], ft["y2"]
            # Require card to be fully visible inside viewport (not clipped)
            if cy1 < body_top + 4 or cy2 > body_bottom - 4:
                continue
            cards.append({
                "title": title_item["text"],
                "lines": [title_item] + [line for line in above if line["y1"] > cy1] + [ft],
                "x1": min(title_item["x1"], ft["x1"]),
                "x2": max(title_item["x2"], ft["x2"]),
                "y1": cy1,
                "y2": cy2,
                "gy1": cy1 + page_offset,
                "gy2": cy2 + page_offset,
                "click_x": int(title_item["cx"]),
                "click_y": int((cy1 + cy2) / 2.0),
                "key": f"{int(round((cy1 + page_offset) / 28.0))}:{title_item['text'][:24]}",
            })
        return cards

    def detect_file_cards_in_page(self, page_items, body_bottom: int = 99999):
        """Detects file attachment cards (filename + size/status line) on a popup or chat page."""
        found = []
        for it in page_items:
            raw_txt = it["text"].strip()
            if (not raw_txt or it.get("sender_line") or "[文件]" in raw_txt
                    or raw_txt.startswith(("|", "｜")) or "：" in raw_txt or ":" in raw_txt):
                continue
            if "." not in raw_txt and "．" not in raw_txt:
                continue
            raw_txt = re.sub(r"．(?=[A-Za-z0-9]{1,16}$)", ".", raw_txt)
            m = FILE_EXT_RE.fullmatch(raw_txt)
            if not m and not CARD_NAME_RE.fullmatch(raw_txt):
                continue
            labels = _aligned_card_label(it, page_items)
            if not m and (not labels or parse_size_mb(labels[0]["text"]) <= 0):
                continue
            fname = m.group(1).strip() if m else raw_txt
            # Handle 2-line wrapped filenames inside the file card (line directly above with tight gap and no timestamp)
            above_cands = [
                a for a in page_items
                if a is not it
                and (it["y1"] - 30) <= a["y2"] <= (it["y1"] + 4)
                and (it["y1"] - a["y2"]) <= 10
                and abs(a["x1"] - it["x1"]) <= 12
                and not a.get("sender_line")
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
            below = labels or [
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
                or re.search(CARD_STATUS + r"|WeChat", size_text, re.IGNORECASE)
            )
            clipped_bottom = (it["y2"] >= body_bottom - 62) and not has_card_signal
            if not has_card_signal and not clipped_bottom:
                continue
            found.append({
                "name": fname,
                "size_mb": size_mb,
                "size_label": size_text,
                "label_rows": labels,
                "inferred": not m,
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
        self._wait_record_focus(host_hwnd, rect)
        pid = wp.GetWindowThreadProcessId(host_hwnd)[1]
        before_wins = {w["hwnd"] for w in enum_wechat_windows(owner_pid=pid)}
        if fc.get("inferred"):
            # Never open an unfamiliar file or follow a link on OCR evidence.
            with self._copy_menu(host_hwnd, pl + fc["cx"], pt + fc["cy"], download_only=True) as action:
                if action is None:
                    raise CaptureInputError("微信没有提供明确的下载选项，请在电脑微信接收附件后重试：" + fc["name"])
        else:
            send_click(pl + fc["cx"], pt + fc["cy"], right=False, owner=host_hwnd)

        dlg_win = None
        for _ in range(15):
            time.sleep(0.14)
            for w in enum_wechat_windows(owner_pid=pid):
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
                if fc["name"] not in self.expired_files:
                    self.expired_files.append(fc["name"])
                force_foreground(host_hwnd)
                return "expired", None
            buttons = [it for it in ditems if DOWNLOAD_ACTION_RE.fullmatch(it["text"])]
            if len(buttons) == 1 and dr:
                recv_btn = buttons[0]
                force_foreground(dlg_win["hwnd"])
                send_click(int(dr[0] + recv_btn["cx"]), int(dr[1] + recv_btn["cy"]), right=False,
                           owner=dlg_win["hwnd"])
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
        # Downloads can complete in any order. Keep originals aligned to the visible cards.
        first = len(self.captured_files)
        self._collect_file_cards(host_hwnd, rect, cards, body_box)
        if not self.result["incomplete"] and not self.pending_downloads and not self.expired_files:
            for card in cards:
                for row in card.get("label_rows", ()):
                    if CARD_TRANSIENT_RE.search(row["text"]):
                        row.get("source_row", row)["received_label"] = CARD_TRANSIENT_RE.sub("", row["text"]).strip()

        def position(item):
            for i, card in enumerate(cards):
                if _card_name_matches(item["name"], card["name"], card["size_mb"]):
                    return i
            return len(cards)
        self.captured_files[first:] = sorted(self.captured_files[first:], key=position)

    def _recover_downloaded_cards(self, cards, snapshot):
        """Clipboard copy failed on cards already marked received. Recheck the
        whole set together: Weixin can update the UI before renaming a temp file.
        Stop on ambiguity rather than accepting a later, less populated scan.
        """
        remaining = {}
        for card in cards:
            key = card["name"], card["size_mb"]
            if key[1] <= 0:
                self.set_incomplete("无法从所选卡片确认附件大小，未按文件名猜测原件：" + key[0])
            else:
                remaining[key] = None
        if not remaining:
            return
        deadline = min(self.start_time + 552, time.monotonic() + 5)
        for delay in (0, .18, .46, .92, 1.35):
            if delay:
                if time.monotonic() + delay > deadline:
                    break
                if delay == .46:
                    self.report_progress(self.max_pct, "正在等微信写入附件，并复查文件名和大小…")
                time.sleep(delay)
                snapshot = scan_wechat_files(remaining)
            for key in list(remaining):
                matches = _unique_payload(snapshot.get(key, ()))
                if len(matches) > 1:
                    self.set_incomplete("有多个名称和大小相符的文件，未自动选取：" + key[0])
                    del remaining[key]
                    continue
                if not matches:
                    remaining[key] = None
                    continue
                _, size, path = matches[0]
                try:
                    rev = _revision(path.stat())
                    if rev[0] != size or not _size_matches(size, key[1]):
                        remaining[key] = None
                        continue
                    # A growing file can briefly enter the size rounding window.
                    # Require two observations of the same path and revision.
                    if remaining[key] != (path, rev):
                        remaining[key] = (path, rev)
                        continue
                    if self.add_captured_file(path, kind="file", preferred_name=key[0]):
                        del remaining[key]
                except OSError:
                    remaining[key] = None
            if not remaining:
                return
        if remaining:
            self.set_incomplete("复查后仍未找到已完整写入且大小相符的原件：" +
                                "、".join(key[0] for key in remaining))

    def _collect_file_cards(self, host_hwnd: int, rect, cards: list, body_box) -> None:
        """Handles any number of file cards (no size limit): triggers all undownloaded cards in parallel and streams live MB/%/speed progress."""
        if not cards:
            return
        pl, pt, pr, pb = rect
        pw, ph = pr - pl, pb - pt

        pending_jobs = []
        unresolved = []
        for fc in cards:
            if re.search(r"已过期|已清理|已被清理|失效|expired", fc.get("size_label", ""), re.I):
                self.expired_files.append(fc["name"])
                continue
            receiving = re.search(r"下载中|接收中|正在下载|正在接收|\d+\s*%", fc.get("size_label", ""))
            # The status text can lag behind a completed transfer. Opening an
            # already available card can launch its associated desktop app.
            if not receiving:
                copied = self.try_right_click_copy(host_hwnd, pl + fc["cx"], pt + fc["cy"], prefix="wechat-file", expected=fc)
                if copied:
                    continue
                if not fc["not_downloaded"] or fc.get("already_local"):
                    if fc.get("inferred"):
                        self.set_incomplete("未能从这张文件卡片核实原件，已保留原草稿：" + fc["name"])
                        return
                    unresolved.append(fc)
                    continue
            pending_jobs.append({
                "fc": fc,
                "receiving": bool(receiving),
                "target": (fc["name"], fc["size_mb"]),
                "expected_bytes": int(fc["size_mb"] * 1024 * 1024) if fc["size_mb"] > 0 else 0,
                "candidate": None,
                "done": False,
                "done_bytes": 0,
                "dlg_win": None,
                "card_pct": None,
            })

        targets = [job["target"] for job in pending_jobs]
        targets.extend((fc["name"], fc["size_mb"]) for fc in unresolved if fc["size_mb"] > 0)
        before = scan_wechat_files(targets)
        if unresolved:
            self._recover_downloaded_cards(unresolved, before)
        if not pending_jobs:
            return
        for job in pending_jobs:
            name = job["target"][0]
            job["ambiguous_name"] = any(other is not job and
                (_card_name_matches(other["target"][0], name, job["target"][1])
                 or _card_name_matches(name, other["target"][0], other["target"][1]))
                for other in pending_jobs)
            prior = before[job["target"]]
            job["before_paths"] = {p for _, _, p in prior}
            job["before_ids"] = set()
            for _, _, path in prior:
                try:
                    job["before_ids"].add(_file_id(path.stat()))
                except OSError:
                    pass

        prior_writes = {}
        before_tmp_snap = snapshot_active_temp_files(prior_writes)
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
            status, dlg = ("started", None) if job["receiving"] else self._trigger_file_card_download(host_hwnd, rect, fc)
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

                snapshot = scan_wechat_files(j["target"] for j in remaining)
                writes = {}
                current_tmp = snapshot_active_temp_files(writes)
                fresh = [(p, rev) for p, rev in writes.items()
                         if rev[0] > 0 and prior_writes.get(p) != rev]
                for job in remaining:
                    fc = job["fc"]
                    if job["target"][1] <= 0 or job["ambiguous_name"]:
                        continue
                    candidates = []
                    for _, sz, p in snapshot[job["target"]]:
                        try:
                            st = p.stat()
                        except OSError:
                            continue
                        if sz != st.st_size:
                            continue
                        existing = p in job["before_paths"] or (
                            _file_id(st) is not None and _file_id(st) in job["before_ids"])
                        witness = None
                        if existing:
                            # A repeat transfer may only rewrite RecTmp, leaving the
                            # original and both hard links completely unchanged.
                            evidence = [(tmp, rev) for tmp, rev in fresh
                                        if sz == rev[0] and _same_record_slot(p, tmp)]
                            if len(evidence) != 1:
                                continue
                            witness = evidence[0]
                        candidates.append((p, _revision(st), witness))
                    if len(candidates) != 1:
                        job["candidate"] = None
                        continue
                    candidate = candidates[0]
                    if candidate != job["candidate"]:
                        last_activity = now_mono
                        job["candidate"] = candidate
                        continue
                    p, version, witness = candidate
                    if witness:
                        if job.get("rejected") == candidate:
                            continue
                        verified = _same_stable_bytes(p, version, *witness)
                        if not verified:
                            if verified is False:
                                job["rejected"] = candidate
                            continue
                    sz = version[0]
                    if self.add_captured_file(p, kind="file", preferred_name=fc["name"]):
                        job["done"] = True
                        job["done_bytes"] = sz
                        last_activity = now_mono

                remaining = [j for j in active_jobs if not j["done"]]

                # Signal 2: check live temp download byte growth (RecTmp/Temp + msg/file/*.tmp)
                cur_tmp_delta = compute_temp_download_delta(before_tmp_snap, current_tmp) if remaining else 0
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
                                # The clipboard identifies this exact card. Never fall back
                                # to a same-name file that predates the download.
                                captured_now = self.try_right_click_copy(
                                    host_hwnd, pl + fc["cx"], pt + fc["cy"],
                                    prefix="wechat-file", expected=fc)
                                if captured_now:
                                    job["done_bytes"] = job["expected_bytes"]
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
        """Extend a matched thumbnail across viewports. Its first and last
        clipped fragments can be disjoint even though both match the middle."""
        h_cur = max(1.0, gy2 - gy1)
        for index, (sy1, sy2, sw) in enumerate(seen_img_ranges):
            if abs(sw - bw) > 48:
                continue
            ov = min(gy2, sy2) - max(gy1, sy1)
            h_prev = max(1.0, sy2 - sy1)
            if ov >= 32.0 or ov >= min(h_cur, h_prev) * 0.45:
                seen_img_ranges[index] = (min(sy1, gy1), max(sy2, gy2), sw)
                return True
        return False

    @staticmethod
    def _record_transcript_rows(rows, ranges):
        """Keep verified media markers and omit OCR inside the thumbnails.
        Keep adjacent text and repeated photos in distinct message slots."""
        boxes = []
        for row in rows:
            if "media_index" not in row:
                continue
            start, end, _ = ranges[row["media_index"]]
            row.update(gy=(start+end)/2, gy2=end, h=end-start)
            boxes.append((row["x1"], start, row["x2"], end))
        if not boxes:
            return rows
        return [row for row in rows if "media_index" in row or not any(
            top <= row["gy"] <= bottom and left <= row["cx"] <= right
            for left, top, right, bottom in boxes)]

    @staticmethod
    def waiting_media(img, items, top, bottom):
        # Text and timestamps often paint before the thumbnail area in a merged record.
        if any(re.fullmatch(r"(?:\[?图片\]?\s*)?(?:加载中|正在加载|Loading)(?:\s*(?:图片|正文|image))?"
                            r"[\s.…]*(?:\d{1,3}\s*[%％])?[\s.…]*", it["text"].strip(), re.I)
               for it in items):
            return True
        stamps = sorted(it["cy"] for it in items
                        if it["x1"] >= img.shape[1] * .52 and TIMESTAMP_RE.fullmatch(it["text"].strip()))
        for y, end in zip(stamps, stamps[1:] + [bottom + 18]):
            start = max(top, int(y + 20))
            stop = min(bottom, int(end - 20))
            if stop - start < 66:
                continue  # partially visible row; inspect it after scrolling
            if any(start <= it["cy"] <= stop and it["text"].strip() not in ("图片", "[图片]") for it in items):
                continue
            crop = img[start:stop, max(78, int(img.shape[1]*.14)):-30]
            if crop.size and pixel_std(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)) < 4:
                return True
        return False

    def settle_record_page(self, hwnd, rect, img, items, band_top, bottom, timeout=30.0):
        """Wait for Weixin's paint, not for OCR. Recheck the same page after every OCR pass."""
        if img is None:
            self.set_incomplete("合并记录画面丢失，请重新读取。")
            return img, []
        deadline = time.monotonic() + timeout
        # The last small scroll may uncover only the bottom margin. A uniformly
        # blank OCR strip says nothing about whether the window has painted.
        # Re-read the whole viewport (including the preceding sender/clock) on
        # such pages. Keep the normal loading/empty-slot checks and seam checks.
        if band_top > 74 and (not items or pixel_std(img[band_top:bottom, 60:-25]) < 2.0):
            band_top = 74
            items = self.ocr_crop(img[band_top:bottom, 60:-10], x0=60, y0=band_top)
        area = (60, min(74, band_top), img.shape[1]-25, bottom)
        region = np.s_[band_top:bottom, 60:-25]
        last_ocr = last = img
        waiting = self.waiting_media(img, items, band_top, bottom)
        changed = False
        next_notice = time.monotonic() + 1.0
        blank = False
        recheck = True

        def differs(a, b):
            return np.count_nonzero(cv2.absdiff(a[region], b[region]) > 12) > 90

        while self.elapsed() < 560 and (recheck or time.monotonic() < deadline):
            # Always check the foreground again, even if recognition took longer
            # than a normal page load. Do not reuse old coordinates after a switch.
            if not recheck:
                time.sleep(.18)
            recheck = False
            if not wg.IsWindow(hwnd) or wg.GetForegroundWindow() != hwnd:
                self.set_incomplete("聊天记录窗口已关闭或切换，未继续抓取。")
                return last, []
            if time.monotonic() >= next_notice:
                self.report_progress(self.max_pct, "正在等微信显示完整内容，已在当前页自动复查…")
                next_notice = time.monotonic() + 4.0
            actual, current = grab_window_painted(hwnd, body_box=area, retries=3, delay=.08)
            if current is None:
                # Qt can return blank frames during a repaint. Retry only while the
                # original window is still present at the exact same coordinates.
                try:
                    same = wg.IsWindow(hwnd) and wg.GetWindowRect(hwnd) == rect
                except Exception:
                    same = False
                if same:
                    blank = True
                    continue
            if actual != rect or current is None or img.shape != current.shape:
                self.set_incomplete("聊天记录窗口位置或画面发生变化，请重试。")
                return last, []
            blank = False
            if differs(current, last):
                last = current
                changed = True
                continue
            last = current
            # Compare with the actual OCR source as well as the previous frame.
            # Gradual painting can be below the threshold on every single update.
            if differs(current, last_ocr):
                self.report_progress(self.max_pct, "页面已更新，正在重新识别文字和附件…")
                started = time.monotonic()
                items = self.ocr_crop(current[band_top:bottom, 60:-10], x0=60, y0=band_top)
                # The outer 560 s capture budget still applies, including CPU time.
                deadline += time.monotonic() - started
                last_ocr = current
                waiting = self.waiting_media(current, items, band_top, bottom)
                recheck = True
                changed = False
                continue
            changed = False
            if not waiting:
                return current, items

        if self.elapsed() >= 560:
            warning = "本次读取达到总时限，请分批转发较长的记录。"
        elif blank:
            warning = "电脑微信的聊天记录窗口一直没有显示内容，请检查窗口后重试。"
        elif changed:
            warning = "聊天记录画面持续变化，未能核实当前页，请检查电脑微信。"
        else:
            warning = "电脑微信仍有未显示的图片或正文，请在电脑微信打开这条记录检查。"
        self.set_incomplete(warning)
        return last, []

    def copy_record_image(self, hwnd, rect, bubble, source_frame=None):
        """Only retry the same media slot. Never click a stale screen coordinate after reflow."""
        pl, pt, pr, pb = rect
        x, y = int(bubble["cx"]), int(bubble["cy"])
        if wg.GetForegroundWindow() != hwnd:
            return False
        if hwnd in self._record_windows and source_frame is not None:
            self._check_record_identity(hwnd, rect)
            actual, latest = grab_window_painted(hwnd, retries=3, delay=.06)
            left, top, right, bottom = (int(bubble[k]) for k in ("x1","y1","x2","y2"))
            if (actual != rect or latest is None or latest.shape != source_frame.shape or
                    not np.array_equal(source_frame[top:bottom,left:right],latest[top:bottom,left:right])):
                return False
        if self.try_right_click_copy(hwnd, pl + x, pt + y, prefix="wechat-img"):
            return True
        for delay in (.15, .50, 1.45, 2.2):
            if self.elapsed() >= 550 or wg.GetForegroundWindow() != hwnd:
                break
            time.sleep(delay)
            current_rect, img = grab_window_painted(hwnd, retries=3, delay=.08)
            if current_rect != rect or img is None:
                break
            h, w = img.shape[:2]
            unchanged = (source_frame is not None and img.shape == source_frame.shape
                         and np.array_equal(img[74:-14, 60:-24], source_frame[74:-14, 60:-24]))
            if not unchanged:
                items = self.ocr_crop(img[74:h-14, 60:w-10], x0=60, y0=74)
                slots = self.detect_visual_image_bubbles(img, (60, 74, w-20, h-14), items)
                matches = [slot for slot in slots if all(abs(slot[k]-bubble[k]) <= 12 for k in ("x1","x2","y1","y2"))]
                if len(matches) != 1:
                    break
            if wg.GetForegroundWindow() != hwnd:
                break
            if self.try_right_click_copy(hwnd, pl + x, pt + y, prefix="wechat-img"):
                return True
        return False

    def capture_record_video(self, hwnd, rect, frame, bubble, seconds):
        x1, y1, x2, y2 = [int(bubble[k]) for k in ("x1","y1","x2","y2")]
        tile = frame[y1:y2, x1:x2]
        if not seconds or not tile.size:
            return False
        should_download = record_download_arrow(tile)
        before = record_video_snapshot()
        if should_download:
            # Never click playback. Revalidate the arrow and whole crop after any disk access.
            actual, current = grab_window_painted(hwnd, retries=2)
            if (current is None or rect != actual or current.shape != frame.shape
                    or wg.GetForegroundWindow() != hwnd):
                return False
            live = current[y1:y2, x1:x2]
            if cv2.absdiff(live, tile).mean() > 3 or not record_download_arrow(live):
                return False
            self.report_progress(self.max_pct, "正在下载合并记录中的视频原件…")
            send_click(rect[0]+(x1+x2)//2, rect[1]+(y1+y2)//2, owner=hwnd)
        prev = before
        stop = time.monotonic() + (45 if should_download else 3)
        while self.elapsed() < 548 and time.monotonic() < stop:
            time.sleep(.45)
            current = record_video_snapshot()
            stable = {p: r for p,r in current.items() if prev.get(p)==r and
                      (not should_download or before.get(p)!=r)}
            prev = current
            path = selected_video(tile, seconds, stable)
            if path is not None and _revision(path.stat()) == (stable[path][0], stable[path][1], *stable[path][3:]):
                name = "wechat-video-" + path.name
                if not path.suffix:
                    name += ".mp4"
                return self.add_captured_file(path, preferred_name=name)
            if not should_download and current == before:
                break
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
        cards = self.detect_file_cards_in_page(page_items, body_bottom=ph - 14)
        if _unmatched_file_status(page_items, cards):
            self.set_incomplete("微信显示了附件大小和下载状态，但未能识别完整文件名。请单独转发该附件，已保留原草稿。")
            return [], False
        for fc in cards:
            if fc.get("clipped_bottom"):
                # Wait until next scroll reveals the size/status line below the filename
                continue
            fkey = f"file:{fc['name'].lower()}:{int(round((fc['y1'] + page_offset) / 30.0))}"
            if fkey in seen_media_keys:
                continue
            seen_media_keys.add(fkey)
            page_file_cards.append(fc)
        if page_file_cards:
            start = len(self.captured_files)
            self.download_and_capture_file_cards_batch(popup_hwnd, rect, page_file_cards, body_box)
            pending = list(page_file_cards)
            for entry in self.captured_files[start:]:
                if entry["kind"] != "file":
                    continue
                fc = next((f for f in pending
                           if _card_name_matches(entry["name"], f["name"], f["size_mb"])
                           and _size_matches(entry["size"], f["size_mb"])), None)
                if fc is None and pending:
                    fc = pending[0]
                if fc is not None:
                    pending.remove(fc)
                    self._attachment_order[entry["path"]] = self._attachment_scope + (fc["y1"]+page_offset,)

        # 2. Embedded image bubbles -> right-click "复制" to grab original image
        img_bubbles = self.detect_visual_image_bubbles(img, body_box, page_items, is_transfer_pane=False)
        # The next viewport can contain a clipped part of the same image,
        # far from its previous top coordinate. Only emit transcript markers
        # for newly verified slots, using the same overlap check as the files.
        new_slots = []
        for ib in img_bubbles:
            gy1 = ib["y1"] + page_offset
            gy2 = ib["y2"] + page_offset
            if self._is_seen_image_range(gy1, gy2, ib["w"], seen_img_ranges):
                continue
            seconds = record_duration(ib, page_items)
            expected = self._record_hints.get(popup_hwnd)
            expects_video = self.record_expects_video if expected is None else any(
                kind in ("视频", "video") for kind in expected)
            is_video = bool(seconds and (expects_video or
                record_download_arrow(img[ib["y1"]:ib["y2"], ib["x1"]:ib["x2"]])
                or video_badge(img, ib, self.ocr_crop)))
            start = len(self.captured_files)
            if is_video:
                copied = self.capture_record_video(popup_hwnd, rect, img, ib, seconds)
            else:
                copied = self.copy_record_image(popup_hwnd, rect, ib, source_frame=img)
            if copied:
                for entry in self.captured_files[start:]:
                    self._attachment_order[entry["path"]] = self._attachment_scope + (gy1,)
                seen_img_ranges.append((gy1, gy2, float(ib["w"])))
                new_slots.append(dict(ib, kind="video", seconds=seconds) if is_video else ib)
            else:
                self.set_incomplete("未核实合并记录中的视频原件，未导入封面。" if is_video else
                                    "有图片未能复制原件，请核对电脑微信后重试。")
        return new_slots, bool(new_slots)

    def _after_record_scroll(self, hwnd, rect, body_box, previous):
        """Use the first stable moved frame. A non-moving viewport still
        needs the full response window, plus the caller's second end check."""
        x0, y0, x1, y1 = body_box
        region = np.s_[y0:y1, x0:x1-22]
        old = previous[region]
        begin = time.monotonic()
        last = None
        # Qt scrolls over several frames. Avoid repeated PrintWindow calls
        # during its initial animation and while confirming an unmoved edge.
        delay = .12
        while time.monotonic() - begin < 1.25:
            time.sleep(delay)
            if wg.GetForegroundWindow() != hwnd:
                raise CaptureInputError("微信已切换窗口，已停止翻页。")
            actual, current = grab_window_painted(hwnd, body_box=body_box, retries=3, delay=.06)
            if actual != rect or current is None or current.shape != previous.shape:
                return None
            pane = current[region]
            moved = cv2.norm(pane, old, cv2.NORM_L1) >= .18 * pane.size
            if last is not None and cv2.norm(pane, last, cv2.NORM_L1) < .10 * pane.size:
                if moved or time.monotonic() - begin >= .32:
                    return current
            last = pane
            delay = .04 if moved else max(.04, .32 - (time.monotonic() - begin))
        return None

    def _check_record_identity(self, hwnd, rect=None):
        """A Qt handle can be recycled while its old record is closing."""
        expected = self._record_windows.get(hwnd)
        if expected is None:
            return
        try:
            valid = (wg.IsWindow(hwnd) and wp.GetWindowThreadProcessId(hwnd)[1] == expected[0]
                     and self._record_key(wg.GetWindowText(hwnd)) == expected[1]
                     and (rect is None or wg.GetWindowRect(hwnd) == rect))
        except (OSError, pywintypes.error):
            valid = False
        if not valid:
            raise CaptureInputError("聊天记录的窗口、标题或位置改变，已停止使用旧坐标。")

    def _check_preview_coverage(self, hwnd, rows, children):
        """Card previews are lower bounds for their own level only."""
        hints = self._record_hints.get(hwnd, ())
        photos = sum(k in ("图片", "image", "photo") for k in hints)
        videos = sum(k in ("视频", "video") for k in hints)
        nested = sum(k in ("聊天记录", "chat history") for k in hints)
        captured = [r["text"] for r in rows if "media_index" in r]
        if (captured.count("[图片]") < photos or sum(s.startswith("[视频]") for s in captured) < videos
                or len(children) < nested):
            self.set_incomplete("已读到末页，但图片、视频或内层记录少于原卡片预览，未导入不完整结果。")

    def _wait_record_focus(self, hwnd, rect=None, timeout=.8):
        self._check_record_identity(hwnd, rect)
        deadline = time.monotonic()+timeout
        while wg.GetForegroundWindow() != hwnd:
            if time.monotonic() >= deadline:
                raise CaptureInputError("聊天记录暂时离开前台且未恢复，未操作其他窗口。")
            time.sleep(.06)
            self._check_record_identity(hwnd, rect)

    def _return_from_record(self, parent, rect, sub):
        # A closed viewer can briefly own focus, or a reused one may stay
        # open. Only move focus between windows verified for this request.
        self._check_record_identity(parent, rect)
        end = time.monotonic()+.75
        while time.monotonic() < end:
            fg = wg.GetForegroundWindow()
            if fg == parent:
                return
            if fg == sub["hwnd"] and sub["reused"]:
                if (wp.GetWindowThreadProcessId(fg)[1] == sub["pid"]
                        and self._record_key(wg.GetWindowText(fg)) == sub["label"]):
                    force_foreground(parent)
                    break
            if fg and fg == self._main_hwnd and wp.GetWindowThreadProcessId(fg)[1] == sub["pid"]:
                time.sleep(.10)
                if wg.GetForegroundWindow() == fg:
                    force_foreground(parent)
                break
            time.sleep(.05)
        self._wait_record_focus(parent, rect, timeout=.45)

    def _read_record_text(self, hwnd, rect, frame, rows, offset, native, end):
        if hwnd not in self._record_windows:
            return
        # Never apply text copied from a different sender, a thumbnail, a
        # quote card, or a page that moved while a previous menu was open.
        for slot in _plain_record_slots(frame, rows, 74, end):
            anchor = slot["stamp"] + offset
            if any(abs(anchor - known[0]) < 9 for known in native):
                continue
            slot_key = (self._attachment_scope, round(anchor/10))
            roi = np.s_[slot["stamp"]-10:slot["end"], 73:-38]
            for index, (x, y) in enumerate(slot["points"]):
                if index:
                    time.sleep(.12 * index)
                self._wait_record_focus(hwnd, rect)
                live_rect, live = grab_window_painted(hwnd, retries=3, delay=.06)
                if (live_rect != rect or live is None or live.shape != frame.shape
                        or not np.array_equal(frame[roi], live[roi])):
                    if index < 2:
                        continue
                    raise CaptureInputError("复制文字前记录内容发生变化，未读取已移动的消息。")
                text = self.try_right_click_copy_text(hwnd, rect[0]+x, rect[1]+y)
                self._wait_record_focus(hwnd, rect)
                if not text:
                    continue
                native.append((anchor, slot["start"]+offset, slot["end"]+offset,
                               slot["y0"]+offset, slot["y1"]+offset, text.replace("\r\n", "\n")))
                self._uncopied_text.pop(slot_key, None)
                break
            else:
                self._uncopied_text[slot_key] = bool(slot["rows"])

    @staticmethod
    def _apply_record_text(rows, native):
        if not native:
            return rows
        result = [row for row in rows if "media_index" in row
                  or not any(start <= row["gy"] < end for _,start,end,_,_,_ in native)]
        for _, _, _, top, bottom, text in native:
            result.append(dict(text=text, x1=78, x2=98, cx=88, gy=(top+bottom)/2, gy2=bottom,
                               h=bottom-top, w=20, score=1.0))
        return result

    def capture_record_popup(self, popup_hwnd: int, depth: int = 1):
        self._wait_record_focus(popup_hwnd)
        rect, img0 = self.wait_popup_rendered(popup_hwnd, timeout=12.0)
        if img0 is None:
            self.set_incomplete("聊天记录窗口尚未显示可读取的正文，已停止本次采集。")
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
            down=False, max_bursts=24,
        )
        if img is None:
            self.set_incomplete("聊天记录窗口意外关闭。")
            return title_str, ""

        all_items = []
        nested_inserts = {}
        verified_titles = []
        seen_nested_keys = set()
        seen_media_keys = set()
        seen_img_ranges = []
        native_text = []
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
            self._wait_record_focus(popup_hwnd, rect)
            if depth == 1:
                self.report_progress(min(86, 46 + page * 6), f"正在视觉提取第 {page} 页聊天记录…")
            else:
                verified = sum(entry["kind"] == "file" for entry in self.captured_files)
                self.report_progress(self.max_pct, f"正在读取内层记录第 {page} 页，已核实 {verified} 个原件…")

            # The outgoing frame from the edge/seam check is the precise
            # source for this offset. settle_record_page rechecks it after OCR.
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
                # Include the last message header before the seam, even if its
                # attachment/status wraps onto this page. A small tail with no
                # new text is verified against the full viewport in settle_record_page.
                new_band_top = max(body_top, body_bottom - pending_dy - 48)
                for line in reversed(all_items):
                    local_y = line["gy"] - scroll_offset
                    if (line["x1"] >= pw * .52 and body_top <= local_y < new_band_top
                            and TIMESTAMP_RE.fullmatch(line["text"].strip())):
                        new_band_top = max(body_top, int(local_y - line["h"]))
                        break
                page_items = self.ocr_crop(img[new_band_top:body_bottom, 60:pw - 10], x0=60, y0=new_band_top)

            img, page_items = self.settle_record_page(
                popup_hwnd, rect, img, page_items,
                body_top if page == 1 else new_band_top, body_bottom)
            if self.result["incomplete"]:
                break
            page_items = self._recover_sender_labels(img, page_items, body_top, body_bottom, title_str)
            # Merge OCR items into global document coordinates, deduplicating overlap band
            # including horizontally shifted partial fragments on the same vertical line.
            for it in page_items:
                gy = it["cy"] + scroll_offset
                gy2 = it["y2"] + scroll_offset
                dup = False
                for ex in all_items[-80:]:
                    if "media_index" in ex or abs(ex["gy"] - gy) > 13.0:
                        continue
                    horiz_overlap = min(ex["x2"], it["x2"]) - max(ex["x1"], it["x1"])
                    close_left = abs(ex["x1"] - it["x1"]) <= 24.0
                    if not close_left and horiz_overlap < 18.0:
                        continue
                    if ex.get("sender_line") and it.get("sender_line"):
                        # Two renderings of the SAME clock row are one label,
                        # even if OCR decoded a color glyph as punctuation.
                        quality = lambda row: (bool(row.get("verified_label")), row.get("score", 0))
                        if quality(it) > quality(ex):
                            ex.update(text=it["text"], score=it.get("score",0),
                                      verified_label=it.get("verified_label",False))
                        dup = True
                        break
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
                 "cy": ex["gy"] - scroll_offset, "source_row": ex}
                for ex in all_items
                if (body_top - 10) <= (ex["gy"] - scroll_offset) <= (body_bottom + 10)
            ]
            previous_slots = len(seen_img_ranges)
            img_bubbles, has_new_img = self.handle_page_media_and_files(
                popup_hwnd, rect, img, visible_items, scroll_offset, seen_media_keys, seen_img_ranges
            )
            for media_index, ib in enumerate(img_bubbles, previous_slots):
                igy = ib["cy"] + scroll_offset
                marker = "[图片]"
                if ib.get("kind") == "video":
                    seconds = ib["seconds"]
                    marker = f"[视频]（时长 {seconds // 60}:{seconds % 60:02d}）"
                    # Do not duplicate the overlay as a stray line of chat or
                    # merge a short thumbnail's marker into the sender's name.
                    all_items[:] = [row for row in all_items
                                    if record_duration(ib, [{**row, "cy": row["gy"]-scroll_offset}]) != seconds]
                all_items.append({
                    "x1": ib["x1"], "y1": ib["y1"], "x2": ib["x2"], "y2": ib["y2"],
                    "cx": ib["cx"], "cy": ib["cy"], "w": ib["w"], "h": ib["h"],
                    "text": marker, "score": 1.0, "gy": igy, "gy2": ib["y2"] + scroll_offset,
                    "media_index": media_index,
                })
            if has_new_img and self.args.capture_screenshots:
                self.save_window_screenshot(img, f"wechat-record-{shot_ts}-d{depth}-p{page}.png")
            if not self.result["incomplete"]:
                self._read_record_text(popup_hwnd, rect, img, visible_items, scroll_offset, native_text, body_bottom)

            # Expand nested merged-record cards in place
            nested_cards = self.detect_nested_cards_in_page(visible_items, scroll_offset, body_top, body_bottom)
            for nc in nested_cards:
                if self.result["incomplete"]:
                    break
                if nc["key"] in seen_nested_keys:
                    continue
                if depth >= self.args.max_nested_depth or self.nested_opened >= self.args.max_nested_cards:
                    self.set_incomplete("嵌套聊天记录超过本次展开上限，请单独转发内层记录。")
                    break
                seen_nested_keys.add(nc["key"])
                sub_win = self.open_record_card(popup_hwnd, rect, img, nc, nested=True)
                if not sub_win:
                    break
                self.nested_opened += 1
                self.report_progress(min(88, 60 + self.nested_opened * 8), f"正在展开第 {self.nested_opened} 份内层记录…")
                parent_scope = self._attachment_scope
                self._attachment_scope = parent_scope + (nc["gy1"],)
                try:
                    sub_title, sub_body = self.capture_record_popup(sub_win["hwnd"], depth=depth + 1)
                    if sub_body:
                        if sub_win.get("match") == "reread" and self._record_key(sub_title) == sub_win["label"]:
                            verified_titles.append((nc["lines"][0]["source_row"], sub_title))
                        nested_inserts[nc["key"]] = (
                            nc["gy2"],
                            f"【嵌套记录：{sub_title or nc['title']}】\n{sub_body}\n【/嵌套记录】",
                        )
                    elif not self.result["incomplete"]:
                        self.set_incomplete("未读到嵌套记录正文。")
                finally:
                    self._attachment_scope = parent_scope
                    self.release_record(sub_win)
                    if not self.result["incomplete"]:
                        self._return_from_record(popup_hwnd, rect, sub_win)

            if self.result["incomplete"]:
                break

            # Capture a fresh reference frame right before scrolling so nested popups
            # or hover states cannot drift the before/after comparison.
            self._wait_record_focus(popup_hwnd, rect)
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
                send_wheel(pl + int(pw * 0.5), pt + int(ph * 0.5), -120, steps=4, step_delay=.012, owner=popup_hwnd)
                next_img = self._after_record_scroll(popup_hwnd, rect, body_box, before_scroll_img)
                if next_img is None or next_img.shape != before_scroll_img.shape:
                    self.set_incomplete("翻页后记录未完整显示，请重新读取。")
                    break
                next_body = next_img[body_top:body_bottom, body_left:body_right]
                dy_chk, sc_chk = self.compute_scroll_dy(prev_body, next_body)
                if dy_chk > 2 and sc_chk >= 0.86:
                    pending_dy = dy_chk
                    img = next_img
                    moved = True
                    break
                if dy_chk < 0 or sc_chk < 0.86:
                    # Overshot scroll? Step back gently once and re-verify seam
                    send_wheel(pl + int(pw * 0.5), pt + int(ph * 0.5), 120, steps=2, step_delay=0.03, owner=popup_hwnd)
                    time.sleep(0.24)
                    recovered_rect, next_img2 = grab_window_painted(popup_hwnd, body_box=body_box)
                    if next_img2 is not None and recovered_rect == rect:
                        dy2, sc2 = self.compute_scroll_dy(prev_body, next_img2[body_top:body_bottom, body_left:body_right])
                        if dy2 > 2 and sc2 >= 0.86:
                            pending_dy = dy2
                            img = next_img2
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
        if not self.result["incomplete"]:
            self._check_preview_coverage(popup_hwnd, all_items, nested_inserts)
        if self.result["incomplete"]:
            return title_str, ""

        # Keep the original OCR for matching overlapping views. Apply the
        # verified caption only when assembling the final transcript.
        for row, title in verified_titles:
            row["text"] = title
        all_items = self._record_transcript_rows(all_items, seen_img_ranges)
        all_items = self._apply_record_text(all_items, native_text)
        text = self.format_popup_rows(all_items, pw, nested_inserts)
        return title_str, text

    # ── Main Run Flow ────────────────────────────────────────────────────────
    def _legacy_record_files(self, originals):
        """The old host keeps ten receipt slots, but serves all batch files.
        Keep the first ten intact and let mobile validate the rest by index.
        """
        if not self.inbox_dir:
            raise ValueError("no inbox")
        folder = self.inbox_dir.resolve()
        index = []
        for entry in originals:
            path = Path(entry["path"])
            if (path.resolve().parent != folder or path.name != entry["name"] or not path.is_file()
                    or path.stat().st_size != entry["size"] or not entry["size"]):
                raise ValueError("unverified original")
            index.append({"name": path.name, "size": entry["size"]})
        with (folder / f"wechat-originals-{folder.name}.json").open("x", encoding="utf-8") as f:
            json.dump({"version": 2, "batch": folder.name, "files": index}, f, ensure_ascii=False)
        return originals[:10]

    def finalize_result(self, selection):
        # Attach clear warnings for expired files or pending downloads
        warns = [self.result["warning"]] if self.result["warning"] else []
        if self._uncopied_text:
            if not all(self._uncopied_text.values()):
                self.set_incomplete("记录中有文字未能复制或识别，已保留原草稿。")
                warns.append(self.result["warning"])
            else:
                warns.append(f"有 {len(self._uncopied_text)} 条文字暂用画面识别结果，请核对。")
        if self.expired_files:
            warns.append(f"以下附件在微信中已过期或被清理，无法下载：{'、'.join(self.expired_files)}。")
        still_pending = self.pending_downloads
        if still_pending:
            warns.append(f"未能核实以下附件的原件：{'、'.join(still_pending)}。请在电脑微信确认下载状态，或单独转发这些文件。")

        originals = [f for f in self.captured_files if f["kind"] == "file"]
        # Downloads, clipboard reads and child viewers finish out of order.
        # Preserve the position of each nested message in its parent.
        if self._attachment_order:
            originals.sort(key=lambda f: self._attachment_order.get(f.get("path"), (float("inf"),)))
        for entry in originals:
            try:
                revision = self._original_revisions.get(entry["path"])
                current = Path(entry["path"]).stat()
                if (not stat.S_ISREG(current.st_mode) or current.st_size <= 0 or current.st_size != entry["size"]
                        or (revision and _revision(current) != revision)):
                    raise ValueError("original changed")
            except (OSError, ValueError, KeyError, TypeError):
                self.set_incomplete("有原件在整理时被移走或改写，已保留原草稿。")
                warns.append(self.result["warning"])
                break
        shots = [f for f in self.captured_files if f["kind"] == "screenshot"]
        ordered_files = originals + shots
        if self.expired_files or still_pending:
            self.set_incomplete("原件未收齐，请核对后分批重试。")
        if os.environ.get("CANTOR_WECHAT_DIRECT_FILES") != "1" and len(ordered_files) > 10:
            # Keep optional screen captures from displacing any original.
            ordered_files = ordered_files[:10]
            if len(originals) > 10 and not self.result["incomplete"]:
                try:
                    ordered_files = self._legacy_record_files(originals)
                    warns.append(f"已收齐 {len(originals)} 个原件，若只看到前 10 个，请刷新手机页面并重新载入这条记录。")
                except (OSError, ValueError, KeyError, OverflowError):
                    self.set_incomplete("未能核实整批原件清单，未将部分附件当作完整批次。请检查电脑可用空间。")
                    warns.append(self.result["warning"])
        self.result["files"] = ordered_files
        self.result["warning"] = " ".join(w for w in warns if w).strip()
        if self.result["incomplete"]:
            self.result["ok"] = False
        elif ordered_files and not self.result["ok"] and selection != "record":
            self.result["ok"] = True
        if self.result["ok"] and self._new_glyph:
            self._save_verified_glyphs()
        return self.result

    @staticmethod
    def _whole_record_cards(items, pane_box, scale):
        """Pair titles and footers independently of surrounding OCR message groups.
        Adjacent forwards can touch. A preview may itself read [聊天记录].
        """
        rows = sorted(items, key=lambda r: (r["cy"], r["x1"]))
        for i in range(len(rows)-1, -1, -1):
            footer = rows[i]
            if (not MERGED_TITLE_RE.fullmatch(footer["text"].strip())
                    or footer["cy"] > pane_box[3] - 8*scale):
                continue
            preview = []
            for j in range(i-1, -1, -1):
                row = rows[j]
                dy = footer["cy"] - row["cy"]
                if dy > 140*scale or row["cy"] < pane_box[1]+9*scale:
                    break
                if abs(row["x1"]-footer["x1"]) > 18*scale:
                    continue
                label = row["text"].strip()
                if MERGED_TITLE_RE.fullmatch(label):
                    break
                if MERGED_TITLE_RE.search(label) and not re.search(r"[\[【:：]", label):
                    if preview and dy >= 34*scale:
                        lines = [row, *reversed(preview), footer]
                        yield dict(lines=lines, text="\n".join(r["text"] for r in lines),
                                   x1=min(r["x1"] for r in lines), x2=max(r["x2"] for r in lines),
                                   y1=row["y1"], y2=footer["y2"], click_x=int(row["cx"]),
                                   click_y=int(row["cy"]), is_merged=True, kind="merged")
                    break
                preview.append(row)

    def _seek_record(self, hwnd, rect, img, box, index):
        """Local diagnostic scans start at the newest message on every run.
        Match each overlap before counting. Use the absolute location of the
        footer, so repeated forwards count separately and clipped rows do not.
        """
        left, top, right, bottom = box
        x, y = rect[0]+(left+right)//2, rect[1]+(top+bottom)//2
        offset = 0
        anchors = []
        for page in range(1, self.args.max_pages+1):
            layout = self._require_transfer_frame(hwnd, rect, img, left)
            items = self.ocr_crop(img[top:bottom, left:right], x0=left, y0=top)
            for card in self._whole_record_cards(items, box, layout.scale):
                anchor = round(bottom - card["lines"][-1]["cy"] + offset)
                if any(abs(a-anchor) <= layout.px(14) for a in anchors):
                    continue
                if anchors and anchor < anchors[-1]:
                    raise CaptureInputError("合并记录顺序发生变化，未按旧序号打开。")
                anchors.append(anchor)
                if len(anchors) == index:
                    self.report_progress(41, f"已核对第 {index} 条合并记录的位置…",
                                         extra={"stage": "record_selected", "recordIndex": index,
                                                "recordOffset": anchor, "scanPage": page})
                    return img, card
            if page >= self.args.max_pages or self.elapsed() >= 500:
                break
            self.report_progress(35, f"正在查找第 {index} 条合并记录，已核对 {len(anchors)} 条…",
                                 extra={"stage": "record_scan", "scanPage": page})
            self._nav_guard(hwnd, rect)
            steps = max(1, min(5, int((bottom-top) / (140*layout.scale))))
            send_wheel(x, y, 120, steps=steps, step_delay=.018, owner=hwnd)
            current = self._after_record_scroll(hwnd, rect, box, img)
            if current is None:
                raise CaptureInputError("查找合并记录时微信画面未稳定。")
            dy, confidence = self.compute_scroll_dy(current[top:bottom, left:right], img[top:bottom, left:right])
            if dy < 0 or confidence < .90 or dy > .74*(bottom-top):
                raise CaptureInputError("无法核实合并记录翻页衔接，未打开不确定的卡片。")
            if dy <= 2:
                break
            offset += dy
            img = current
        raise CaptureInputError(f"已核对 {len(anchors)} 条完整合并记录，没有定位到第 {index} 条。")

    def run(self):
        prev_fg = wg.GetForegroundWindow()
        prev_cursor = wa.GetCursorPos()
        main_win = None
        opened_root_popup = None

        try:
            self.report_progress(26, "正在通过视觉模式定位「文件传输助手」…")
            main_win = find_main_wechat_window()
            if not main_win:
                self.result["warning"] = "未检测到运行中的电脑微信，请先登录微信桌面端。"
                return self.result

            main_h = main_win["hwnd"]
            self._main_hwnd = main_h
            self._ensure_renderer(main_win)
            ok, rect, img, pane_left = self.ensure_file_transfer_chat(main_h)
            if not ok or img is None:
                self.set_incomplete("未找到文件传输助手的会话标题，已保留原内容。")
                return self.result
            self._main_layout = self._require_transfer_frame(main_h, rect, img, pane_left)
            self.report_progress(34, "正在滚动并识别「文件传输助手」最新消息…", extra={"stage": "ready"})
            pane_box = self.detect_chat_pane_bounds(img, pane_left)
            px0, py0, px1, py1 = pane_box
            l, t, r, b = rect
            # Scroll right chat pane to bottom
            record_index = getattr(self.args, "record_index", 0)
            img = self.scroll_region_to_edge(
                main_h, rect, int((px0 + px1) / 2), int((py0 + py1) / 2),
                pane_box, down=True, max_bursts=48,
            )
            if img is None:
                self.set_incomplete("无法读取微信主窗口画面。")
                return self.result

            selection = self.args.selection
            kw = self.target_keyword
            chosen_card = None
            chosen_entries = []

            # Scan bottom screen (only scroll up when searching for an older merged record or explicit keyword)
            max_scans = 5 if (selection == "record" or kw) else 1
            if record_index:
                img, chosen_card = self._seek_record(main_h, rect, img, pane_box, record_index)
                chosen_entries = [chosen_card]
                max_scans = 0
            for scan_idx in range(max_scans):
                self._require_transfer_frame(main_h, rect, img, pane_left)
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
                    send_wheel(l + int((px0 + px1) / 2), t + int((py0 + py1) / 2), 360, steps=4, step_delay=0.03, owner=main_h)
                    time.sleep(0.22)
                    _, next_img = grab_window_painted(main_h, body_box=pane_box)
                    if next_img is None:
                        break
                    diff = float(np.mean(np.abs(next_img[py0:py1, px0:px1].astype(np.float32) - img[py0:py1, px0:px1].astype(np.float32))))
                    img = next_img
                    if diff < 0.08:
                        break

            if chosen_entries:
                # OCR can take several seconds. Never apply a historical
                # coordinate or a text fallback to a different chat.
                current = self._nav_frame(main_h, rect)
                if current is None:
                    raise CaptureInputError("微信窗口重新加载，未按旧画面抓取。")
                self._require_transfer_frame(main_h, rect, current, pane_left)
            if chosen_card is not None:
                if kw:
                    self.result["targetMatched"] = True
                self.report_progress(42, "检测到合并转发聊天记录，正在打开并逐页提取…")
                opened_root_popup = self.open_record_card(main_h, rect, img, chosen_card)
                if opened_root_popup:
                    self.record_expects_video = bool(re.search(r"[:：]\s*\[(视频|Video)\]", chosen_card["text"], re.I))
                    rec_title, rec_text = self.capture_record_popup(opened_root_popup["hwnd"], depth=1)
                    if self.record_expects_video and not any(
                            f["kind"] == "file" and Path(f["name"]).suffix.lower() in (".mp4", ".mov", ".m4v", ".mkv", ".webm")
                            for f in self.captured_files):
                        self.set_incomplete("这份合并记录有视频，未取得视频原件，未把封面当成视频。")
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
                    for entry_index, entry in enumerate(chosen_entries):
                        ekind = entry.get("kind")
                        previous_file = (entry_index > 0 and chosen_entries[entry_index-1].get("kind") == "file"
                                         and chosen_entries[entry_index-1].get("file_card"))
                        if ekind == "video":
                            if self.capture_transfer_video(main_h, rect, img, entry):
                                parts.append("[视频]")
                            else:
                                self.set_incomplete("未能核实这条视频的原文件。请在电脑微信确认下载完成后重试，未导入封面。")
                                break
                        elif ekind == "image":
                            has_selected_image = True
                            if not self.try_right_click_copy(main_h, int(l + entry["cx"]), int(t + entry["cy"]), prefix="wechat-transfer-img"):
                                self.set_incomplete("无法取得所选图片原件，请核对后重试。")
                                break
                            parts.append("[图片]")
                        elif ekind == "file" and entry.get("file_card"):
                            if not previous_file:
                                # Adjacent file cards share the same window and can download
                                # concurrently. Keep text, image and video actions in order.
                                cards = []
                                for row in chosen_entries[entry_index:]:
                                    if row.get("kind") != "file" or not row.get("file_card"):
                                        break
                                    cards.append(row["file_card"])
                                self.download_and_capture_file_cards_batch(main_h, rect, cards, pane_box)
                            if entry.get("text"):
                                parts.append("\n".join(filter(None, map(_file_card_text, entry["lines"]))))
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

            return self.finalize_result(selection)
        except CaptureInputError as exc:
            self.set_incomplete(str(exc))
            return self.result
        finally:
            if opened_root_popup:
                self.release_record(opened_root_popup, self.args.keep_record_window_open)
                # WM_CLOSE is asynchronous. Wait only for our own popup.
                if not (opened_root_popup["reused"] or self.args.keep_record_window_open):
                    for _ in range(20):
                        if wg.GetForegroundWindow() not in (0, opened_root_popup["hwnd"]):
                            break
                        time.sleep(.04)
            # A user switch takes precedence over cursor and focus restoration.
            if main_win and wg.GetForegroundWindow() == main_win["hwnd"]:
                try:
                    ctypes.windll.user32.SetCursorPos(prev_cursor[0], prev_cursor[1])
                    if prev_fg and prev_fg != main_win["hwnd"]:
                        force_foreground(prev_fg)
                except Exception:
                    pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--inbox-dir", default="")
    parser.add_argument("--selection", default="auto", choices=("auto", "latest", "record"))
    parser.add_argument("--record-index", type=int, default=0, help=argparse.SUPPRESS)
    parser.add_argument("--target-keyword", default="")
    parser.add_argument("--recent-count", type=int, default=6)
    parser.add_argument("--max-pages", type=int, default=40)
    parser.add_argument("--max-screenshots", type=int, default=8)
    parser.add_argument("--max-nested-depth", type=int, default=4)
    parser.add_argument("--max-nested-cards", type=int, default=3)
    parser.add_argument("--capture-screenshots", action="store_true")
    parser.add_argument("--keep-record-window-open", action="store_true")
    parser.add_argument("--await-host", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--manual-focus", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.record_index and (args.selection != "record" or not 1 <= args.record_index <= 20
                              or args.target_keyword or os.environ.get("CANTOR_WECHAT_TARGET_KEYWORD")):
        parser.error("Select an unfiltered merged record by position (1-20).")

    capturer = VisualWeChatCapturer(args)
    if args.await_host:
        # Initialization may overlap discovery, but the desktop, clipboard
        # and staging folder are off limits until the host chooses this path.
        if sys.stdin.readline(64).lstrip("\ufeff").strip() != "CAPTURE":
            return
        if capturer.inbox_dir:
            capturer.inbox_dir.mkdir(parents=True, exist_ok=True)
        capturer.start_time = time.monotonic()
    res = capturer.run()
    print(json.dumps(res, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
