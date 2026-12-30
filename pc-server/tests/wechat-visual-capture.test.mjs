import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const pyScript = String.raw`
import importlib.util, os, tempfile, unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("cwv", os.environ["WX_VISUAL_SCRIPT"])
cwv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cwv)

def item(x1, y1, x2, y2, text):
    return {
        "x1": float(x1), "y1": float(y1), "x2": float(x2), "y2": float(y2),
        "cx": (x1 + x2) / 2.0, "cy": (y1 + y2) / 2.0,
        "w": float(x2 - x1), "h": float(y2 - y1),
        "text": text, "score": 0.99,
    }

class FakeCap:
    extract_transfer_blocks = cwv.VisualWeChatCapturer.extract_transfer_blocks
    detect_file_cards_in_page = cwv.VisualWeChatCapturer.detect_file_cards_in_page
    _detect_popup_image_bubbles = cwv.VisualWeChatCapturer._detect_popup_image_bubbles
    detect_visual_image_bubbles = cwv.VisualWeChatCapturer.detect_visual_image_bubbles

cap = FakeCap()
pane = (303, 82, 1372, 650)

# 1. Time-grouped timeline must NEVER leak older merged card or older images when latest message is plain text
ocr_items = [
    item(825, 186, 862, 204, "19:38"),
    item(1069, 236, 1172, 256, "群聊的聊天记录"),
    item(1069, 260, 1293, 293, "章鱼小丸子：这两个PPT里面的素材都可以取用"),
    item(1068, 333, 1122, 350, "聊天记录"),
    item(826, 379, 860, 393, "20:22"),
    item(1235, 422, 1298, 443, "发现石油"),
]
blocks = cap.extract_transfer_blocks(ocr_items, pane)
assert len(blocks) == 2
assert blocks[0]["is_merged"] is True and blocks[0]["group_id"] == 1
assert blocks[1]["is_merged"] is False and blocks[1]["group_id"] == 2 and blocks[1]["text"] == "发现石油"

# Inject an older standalone image bubble above 19:38 (group 0)
timeline = [
    {"kind": "image", "is_merged": False, "group_id": 0, "y1": 90, "y2": 170, "text": ""},
    *blocks,
]
latest = cwv.VisualWeChatCapturer.select_transfer_entries(timeline, "latest")
assert len(latest) == 1 and latest[0]["text"] == "发现石油", latest
auto = cwv.VisualWeChatCapturer.select_transfer_entries(timeline, "auto")
assert len(auto) == 1 and auto[0]["text"] == "发现石油", auto
rec = cwv.VisualWeChatCapturer.select_transfer_entries(timeline, "record")
assert len(rec) == 1 and rec[0]["is_merged"] is True, rec

# 2. When latest message IS a merged record after 20:37, latest/auto/record ALL pick ONLY that 20:37 merged card
ocr_items_2 = [
    *ocr_items,
    item(826, 476, 860, 490, "20:37"),
    item(1068, 524, 1173, 544, "群聊的聊天记录"),
    item(1068, 548, 1293, 582, "章鱼小丸子：最新合并转发"),
    item(1069, 620, 1123, 638, "聊天记录"),
]
blocks_2 = cap.extract_transfer_blocks(ocr_items_2, pane)
for mode in ("latest", "auto", "record"):
    picked = cwv.VisualWeChatCapturer.select_transfer_entries(blocks_2, mode)
    assert len(picked) == 1 and picked[0]["is_merged"] is True and "最新合并转发" in picked[0]["text"], (mode, picked)

# 3. Same-group multiple plain messages: latest takes strictly 1, auto takes only that same time group
same_group = [
    {"kind": "text", "is_merged": False, "group_id": 1, "y1": 200, "y2": 220, "text": "旧消息"},
    {"kind": "text", "is_merged": False, "group_id": 2, "y1": 400, "y2": 420, "text": "新消息1"},
    {"kind": "image", "is_merged": False, "group_id": 2, "y1": 440, "y2": 560, "text": ""},
]
assert [e["kind"] for e in cwv.VisualWeChatCapturer.select_transfer_entries(same_group, "latest")] == ["image"]
assert [e["kind"] for e in cwv.VisualWeChatCapturer.select_transfer_entries(same_group, "auto")] == ["text", "image"]

# 4. File card detection: spaces, large files, quoted line rejection, bottom clipping
page_items = [
    item(88, 141, 180, 164, "答辩ppt.pptx"),
    item(89, 166, 180, 183, "178.3M未下载"),
    item(88, 220, 290, 242, "电气24-2BF 廖柳昇 实验.docx"),
    item(89, 246, 185, 264, "42.5KB 未下载"),
    item(88, 300, 240, 320, "|静静：答辩ppt.pptx"),
    item(88, 330, 260, 350, "静静：[文件]素材.pptx"),
    item(88, 660, 170, 682, "底部裁切.pdf"),
]
fcs = cap.detect_file_cards_in_page(page_items, body_bottom=700)
names = [f["name"] for f in fcs]
assert names == ["答辩ppt.pptx", "电气24-2BF 廖柳昇 实验.docx", "底部裁切.pdf"], names
assert fcs[0]["not_downloaded"] is True and abs(fcs[0]["size_mb"] - 178.3) < 0.01
assert fcs[1]["not_downloaded"] is True and abs(fcs[1]["size_mb"] - (42.5 / 1024.0)) < 0.001
assert fcs[2]["clipped_bottom"] is True

# 5. Size parsing, filename matching & fast fingerprint
assert abs(cwv.parse_size_mb("1.5GB") - 1536.0) < 0.01
assert abs(cwv.parse_size_mb("512B") - (512.0 / (1024.0 * 1024.0))) < 1e-6
assert cwv._file_name_matches("答辩ppt (1).pptx", "答辩ppt.pptx") is True
assert cwv._size_matches(186996995, 178.3) is True
assert cwv._size_matches(50 * 1024 * 1024, 178.3) is False

with tempfile.TemporaryDirectory() as td:
    fp = Path(td) / "big.bin"
    with fp.open("wb") as f:
        f.truncate(40 * 1024 * 1024)
    sig = cwv.compute_fast_file_fingerprint(fp, fp.stat().st_size)
    assert sig.startswith("sampled:41943040:"), sig

# 6. Slot-isolated popup image detection: must detect text-heavy white-bg chat screenshots
#    right below a merged-record card AND pale placeholders, while never false-firing on
#    avatars, merged cards, file cards, or plain text messages.
import cv2, numpy as np
canvas = np.full((728, 576, 3), 250, dtype=np.uint8)
# Left avatars at x=34..69 (must be excluded cleanly)
for ay in (204, 421, 490):
    cv2.rectangle(canvas, (34, ay), (69, ay + 35), (80, 90, 100), -1)
# Horizontal message dividers at y=84, 189, 406, 475
for dy in (84, 189, 406, 475):
    cv2.line(canvas, (80, dy), (544, dy), (240, 240, 240), 1)
# Slot 0 (y=85..188): merged record card (gray box)
cv2.rectangle(canvas, (80, 86), (326, 178), (242, 242, 242), -1)
# Slot 1 (y=190..405): white-bg chat screenshot with 4 text bubbles & 1px gray border
cv2.rectangle(canvas, (80, 227), (239, 390), (252, 247, 248), -1)
cv2.rectangle(canvas, (80, 227), (239, 390), (236, 233, 234), 1)
for by in (244, 282, 320, 358):
    cv2.rectangle(canvas, (88, by), (228, by + 22), (232, 232, 232), -1)
# Slot 2 (y=407..474): plain text only (no border)
cv2.rectangle(canvas, (80, 443), (124, 460), (40, 40, 40), -1)
# Slot 3 (y=476..710): second white-bg screenshot with 1px border
cv2.rectangle(canvas, (80, 513), (326, 643), (252, 247, 248), -1)
cv2.rectangle(canvas, (80, 513), (326, 643), (236, 233, 234), 1)
cv2.rectangle(canvas, (250, 520), (318, 540), (240, 210, 180), -1)
cv2.rectangle(canvas, (88, 560), (220, 610), (232, 232, 232), -1)

popup_ocr = [
    item(91, 90, 283, 110, "Chat History for Group Chat"),
    item(92, 112, 274, 133, "静静：[文件]答辩ppt.pptx"),
    item(91, 155, 144, 172, "聊天记录"),
    item(80, 204, 260, 221, "PPT用心做"),
    item(412, 204, 543, 221, "2026年12月12日01:46"),
    item(91, 248, 238, 264, "主要是不是很想要那种套模板的"),
    item(91, 285, 217, 302, "但这些的就是很普通不咋样"),
    item(91, 323, 218, 339, "就是让人眼前一亮那种感觉"),
    item(91, 360, 177, 377, "想要那种很独特的"),
    item(80, 421, 142, 438, "章鱼小丸子"),
    item(412, 421, 542, 437, "2026年12月12日01:47"),
    item(78, 441, 125, 462, "蓝色系"),
    item(79, 490, 260, 507, "PPT用心做"),
    item(412, 490, 542, 507, "2026年12月12日01:57"),
]
detected = cap.detect_visual_image_bubbles(canvas, (60, 74, 556, 714), popup_ocr, is_transfer_pane=False)
assert len(detected) == 2, detected
assert 224 <= detected[0]["y1"] <= 230 and 387 <= detected[0]["y2"] <= 394, detected[0]
assert 510 <= detected[1]["y1"] <= 516 and 640 <= detected[1]["y2"] <= 647, detected[1]

# Pale 100x100 loading placeholder must also be detected
canvas2 = np.full((728, 576, 3), 250, dtype=np.uint8)
cv2.rectangle(canvas2, (80, 160), (180, 260), (248, 248, 248), -1)
cv2.rectangle(canvas2, (80, 160), (180, 260), (235, 235, 235), 1)
cv2.rectangle(canvas2, (120, 200), (140, 220), (220, 220, 220), -1)
ocr2 = [item(80, 120, 140, 138, "用户A"), item(412, 120, 542, 138, "2026年12月12日01:46")]
det2 = cap.detect_visual_image_bubbles(canvas2, (60, 74, 556, 714), ocr2, is_transfer_pane=False)
assert len(det2) == 1 and 95 <= det2[0]["w"] <= 106 and 95 <= det2[0]["h"] <= 106, det2

# Cross-page vertical range deduplication (even when top edge is clipped after scroll)
seen_ranges = [(491.0, 665.0, 311.0)]
assert cwv.VisualWeChatCapturer._is_seen_image_range(590.0, 665.0, 311.0, seen_ranges) is True
assert cwv.VisualWeChatCapturer._is_seen_image_range(818.0, 992.0, 311.0, seen_ranges) is False

# A duration OCR fragment must not turn a transfer video into plain text.
from unittest.mock import patch
tile = np.full((158, 308, 3), 64, dtype=np.uint8)
white = (255, 255, 255)
bubble = dict(x1=0, y1=0, x2=308, y2=158, w=308, h=158, cx=154, cy=79)
timer = lambda img: [{"text": "0：13"}]
assert cwv.video_badge(tile, bubble, timer) is None
cv2.circle(tile, (154,70), 22, white, 2, cv2.LINE_AA)
arrow = tile.copy()
cv2.rectangle(arrow, (153,59), (154,70), white, -1)
cv2.fillConvexPoly(arrow, np.array([(147,70),(161,70),(154,78)]), white)
badge = cwv.video_badge(arrow, bubble, timer)
assert badge and badge["download"] and badge["seconds"] == 13, badge
assert not cwv.video_badge(arrow, bubble, lambda _: [])["download"]
cv2.fillConvexPoly(tile, np.array([(148,62),(148,78),(162,70)]), white)
cap.ocr_crop = timer
cap.detect_visual_image_bubbles = lambda *args, **kw: [bubble.copy()]
timeline = cwv.VisualWeChatCapturer.extract_transfer_timeline(cap, tile, [item(263,110,298,130,"0:")], (0,0,308,158))
assert len(timeline) == 1 and timeline[0]["kind"] == "video" and not timeline[0]["download"], timeline
with patch.object(cwv, "video_snapshot", return_value={}), patch.object(cwv, "send_click", side_effect=AssertionError):
    assert not cwv.VisualWeChatCapturer.capture_transfer_video(cap, 0, (0,0,308,158), tile, timeline[0])
files = {Path("wanted.mp4"): (99,1,1,1,1), Path("newer.mp4"): (56,1,2,1,2)}
with patch.object(cwv, "matches_video", side_effect=lambda p,*args: p.name == "wanted.mp4"):
    assert cwv.selected_video(tile, 13, files) == Path("wanted.mp4")
with patch.object(cwv, "matches_video", return_value=True):
    assert cwv.selected_video(tile, 13, files) is None

# Simulate a click followed by a partial write and two stable observations.
entry = {**bubble, **badge}
rect = (10,20,318,178)
with tempfile.TemporaryDirectory() as root:
    p = Path(root)/"requested.mp4"
    p.write_bytes(b"demo")
    meta = (4,p.stat().st_mtime_ns,1,1,1)
    snaps = [{},{p:(2,1,1,1,1)},{p:meta},{p:meta}]
    cap.add_captured_file = lambda path, **kw: path == p
    with patch.object(cwv, "video_snapshot", side_effect=snaps), patch.object(cwv, "send_click") as click, \
         patch.object(cwv, "grab_window", return_value=(rect,arrow)), patch.object(cwv, "wg") as wg, \
         patch.object(cwv.time, "sleep"), patch.object(cwv, "matches_video", return_value=True) as match:
        wg.GetForegroundWindow.return_value = wg.GetAncestor.return_value = 5
        assert cwv.VisualWeChatCapturer.capture_transfer_video(cap, 5, rect, arrow, entry)
        click.assert_called_once_with(rect[0]+entry["click_x"],rect[1]+entry["click_y"],owner=5)
        assert match.call_count == 1
    with patch.object(cwv, "video_snapshot", return_value={}), patch.object(cwv, "send_click") as click, \
         patch.object(cwv, "grab_window", return_value=(rect,tile)), patch.object(cwv, "wg") as wg:
        wg.GetForegroundWindow.return_value = wg.GetAncestor.return_value = 5
        assert not cwv.VisualWeChatCapturer.capture_transfer_video(cap, 5, rect, arrow, entry)
        click.assert_not_called()
print("VISUAL_UNIT_PASS")
`;

test("WeChat visual capture strictly isolates latest/time-group messages and parses unlimited file cards", {
  skip: process.platform !== "win32",
}, () => {
  const result = spawnSync("python", ["-X", "utf8", "-c", pyScript], {
    windowsHide: true,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", WX_VISUAL_SCRIPT: fileURLToPath(new URL("../../scripts/capture-wechat-visual.py", import.meta.url)) },
    encoding: "utf8",
    timeout: 25_000,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout || String(result.error));
  assert.equal(result.stdout.trim(), "VISUAL_UNIT_PASS");
});

test("WeChat capture verifies attachment identity, lazy images, scrolling and incomplete batches offline", {
  skip: process.platform !== "win32",
}, () => {
  const script = fileURLToPath(new URL("../../scripts/test-wechat-capture.py", import.meta.url));
  const result = spawnSync("python", ["-B", "-X", "utf8", script], {
    windowsHide: true, encoding: "utf8", timeout: 60000,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout || String(result.error));
});
