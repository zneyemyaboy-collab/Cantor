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

print("VISUAL_UNIT_PASS")
`;

test("WeChat visual capture strictly isolates latest/time-group messages and parses unlimited file cards", {
  skip: process.platform !== "win32",
}, () => {
  const result = spawnSync("python", ["-X", "utf8", "-c", pyScript], {
    windowsHide: true,
    env: { ...process.env, WX_VISUAL_SCRIPT: fileURLToPath(new URL("../../scripts/capture-wechat-visual.py", import.meta.url)) },
    encoding: "utf8",
    timeout: 25_000,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout || String(result.error));
  assert.equal(result.stdout.trim(), "VISUAL_UNIT_PASS");
});
