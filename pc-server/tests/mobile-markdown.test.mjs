import test from "node:test";
import { markdownFileTarget } from "../public/markdown-file-target.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { resolve } from "node:path";
import { icon } from "../public/mobile-dusk.js";

function loadMobileMarkdownHelpers(connectionBase = "") {
  const mobileJsPath = resolve(process.cwd(), "public", "mobile.js");
  const src = fs.readFileSync(mobileJsPath, "utf8");
  const constEnd = src.indexOf("const PERMISSION_OPTIONS");
  const start = src.indexOf("function escapeHtml(");
  const end = src.indexOf("function summarizeCommand(");
  assert.ok(constEnd > 0 && start >= 0 && end > start, "should locate markdown & attachment helpers in mobile.js");

  const headerSlice = src.slice(0, constEnd).replace(/^\s*import\s+[^;\n]+;?\s*$/gm, "");
  const snippet = [
    headerSlice,
    "const state = { fileProbeCache: new Map(), fileProbeInFlight: new Set(), filePreview: null };",
    src.slice(start, end),
    "globalThis.__exports = { renderAgentReply, rewriteCodexFiles, shortenLocalPathLabel, renderMarkdown, renderInlineMarkdown, formatBreakableCodeHtml, hasLongUnbrokenToken, splitMdTableCells, parseMdTableAlignments, extractMediaFromText, buildPromotedMediaPathSet, renderMediaCardsHtml, renderUserMediaGridHtml, extractUserMessageParts, getFileTypeMeta, parseDelimitedTableRows };",
  ].join("\n");

  const sandbox = { globalThis: {}, connectionBase, icon, markdownFileTarget };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(snippet, sandbox);
  return sandbox.__exports;
}

test("mobile renderMarkdown parses GFM tables, hrs, alerts, nested lists, file chips, and collapsible code blocks", () => {
  const { renderMarkdown, splitMdTableCells } = loadMobileMarkdownHelpers();

  const md = [
    "### 1. 线路概览",
    "",
    "- **主通道**：`cloudflared`",
    "  - 协议：`http2`",
    "",
    "---",
    "",
    "参见 [quick-tunnel.mjs](file:///C:/repo/quick-tunnel.mjs#L10-L20) 与 https://example.com/docs。",
    "",
    "| 项 | 值 |",
    "| :--- | ---: |",
    "| 协议 | `http2` |",
    "",
    "| 方案 | 费用 | 稳定性 & 体验 | 前置条件 |",
    "| :--- | :--- | :--- | :--- |",
    "| **方案 A** | 约 ¥10/年 | **最推荐**。电脑重启、宽带重拨、断网恢复后地址永远不变，复用本机 `cloudflared`。 | 有 1 个托管在 Cloudflare 的域名 |",
    "| **方案 B** | 完全免费 | 永久 `ts.net` 域名，无需手机安装客户端，内置一键开启。 | 登录 Tailscale 账号 |",
    "",
    "> [!TIP]",
    "> 优先选方案 A 或 B。",
    "",
    "- [x] 表格渲染",
    "- [ ] 手机刷新验证",
    "",
    "```js",
    ...Array.from({ length: 20 }, (_, i) => `const n${i + 1} = ${i + 1};`),
    "```",
  ].join("\n");

  const html = renderMarkdown(md, { isStreaming: false });

  assert.ok(html.includes("<h3>1. 线路概览</h3>"), "heading rendered");
  assert.ok(html.includes('<hr class="md-hr" />'), "horizontal rule rendered");
  assert.ok(!html.includes("<p>---</p>"), "no raw hr text");
  assert.ok(!html.includes("| :--- |"), "no raw table separator");
  assert.ok(html.includes('class="md-file-chip is-clickable"'), "local file link rendered as clickable file chip");
  assert.ok(html.includes('data-file-preview-path="C:/repo/quick-tunnel.mjs"'), "file chip carries preview path");
  assert.ok(html.includes('data-file-preview-line="10"'), "file chip carries line anchor");
  assert.ok(html.includes('href="https://example.com/docs"'), "bare https link auto-linked");
  assert.ok(html.includes('<div class="md-table-card">'), "2-col table stays compact table view");
  assert.ok(html.includes('<div class="md-table-card is-wide is-card-view">'), "4-col comparison table defaults to card view");
  assert.ok(html.includes('data-label="稳定性 &amp; 体验"'), "card view labels populated");
  assert.ok(html.includes("<ul><li><strong>主通道</strong>") && html.includes("<ul><li>协议："), "nested list preserved");
  assert.ok(html.includes('<div class="md-alert is-tip">'), "GitHub alert rendered");
  assert.ok(html.includes('class="md-task-list"'), "task list rendered");
  assert.ok(html.includes("is-collapsible is-collapsed"), "long code block auto-collapsed");

  assert.deepEqual(
    Array.from(splitMdTableCells("| `a | b` | c \\| d |")),
    ["`a | b`", "c | d"],
  );
});

test("mobile renderMarkdown handles streaming fences, internal citation tags, identifiers, and XSS safely", () => {
  const { renderMarkdown } = loadMobileMarkdownHelpers();

  const streamingCode = renderMarkdown("输出中：\n```py\nprint(1)\n", { isStreaming: true });
  assert.ok(streamingCode.includes('<div class="code-block"'), "unclosed streaming fence rendered");
  assert.ok(!streamingCode.includes("is-collapsed"), "streaming code block not collapsed prematurely");
  assert.ok(!streamingCode.includes("```"), "no raw backticks");

  const streamingCite = renderMarkdown("结果正常<oai-mem-citation><rollout_ids>abc", { isStreaming: true });
  assert.ok(!streamingCite.includes("oai-mem-citation"), "incomplete oai tag stripped");

  const xss = renderMarkdown("<img src=x onerror=alert(1)> [click](javascript:alert(1))");
  assert.ok(!xss.includes("<img"), "html escaped");
  assert.ok(!xss.includes("javascript:"), "javascript scheme blocked");

  const ident = renderMarkdown("字段 my_var_name 不斜体，_强调_ 才斜体，~~删除线~~ 生效。");
  assert.ok(ident.includes("my_var_name"), "snake_case preserved");
  assert.ok(ident.includes("<em>强调</em>"), "italic works");
  assert.ok(ident.includes("<del>删除线</del>"), "strikethrough works");
});

test("mobile extracts and renders all-format attachments (PPTX, PDF, DOCX, ZIP, MP3, HTML, user uploads) cleanly", () => {
  const {
    extractMediaFromText,
    renderMediaCardsHtml,
    renderUserMediaGridHtml,
    extractUserMessageParts,
    parseDelimitedTableRows,
  } = loadMobileMarkdownHelpers();

  const tid = "antigravity:desktop:test-thread";
  const agentReply = [
    "终版交付文件如下：",
    "- [小学英语教学设计_v5.pptx](file:///C:/Users/demo/Desktop/%E5%B0%8F%E5%AD%A6%E8%8B%B1%E8%AF%AD%E6%95%99%E5%AD%A6%E8%AE%BE%E8%AE%A1_v5.pptx)",
    "- [质检报告.pdf](file:///C:/Users/demo/Desktop/质检报告.pdf)",
    "- [语音旁白.mp3](file:///C:/Users/demo/Desktop/语音旁白.mp3)",
    "- 压缩包路径：`C:\\Users\\demo\\Desktop\\素材 交付包.zip`",
    "- 可双击 `V8发动机试验台.html` 交互查看，也改了 [mobile.js](file:///C:/repo/mobile.js#L10-L20) 与目录 C:\\Users\\demo\\Desktop\\目录 里的说明，以及 example.com。",
  ].join("\n");

  const items = extractMediaFromText(agentReply, tid);
  const names = items.map((it) => it.name);

  assert.ok(names.includes("小学英语教学设计_v5.pptx"), "extracts pptx link");
  assert.ok(names.includes("质检报告.pdf"), "extracts pdf link");
  assert.ok(names.includes("语音旁白.mp3"), "extracts mp3 audio");
  assert.ok(names.includes("素材 交付包.zip"), "extracts backticked path with spaces");
  assert.ok(names.includes("V8发动机试验台.html"), "extracts backticked deliverable html");
  assert.ok(!names.includes("mobile.js"), "skips #L line-anchored code link from bottom cards");
  assert.ok(!names.some((n) => n.includes("example.com")), "does not over-match bare dir across prose into domain");

  const html = renderMediaCardsHtml(items);
  assert.ok(html.includes('<audio class="media-audio"'), "renders inline audio player");
  assert.ok(html.includes('class="file-card"'), "renders all-format attachment cards");
  assert.equal((html.match(/class="doc-glyph /g) || []).length, 4, "one sheet for each file, excluding the audio player");
  assert.ok(html.includes("PPTX") && html.includes("PDF") && html.includes("ZIP") && html.includes("HTML"), "renders format badges");
  assert.ok(html.includes("data-file-preview-path=") && html.includes("data-dl-url="), "provides both preview and download actions");

  const userItem = {
    type: "userMessage",
    text: "帮我审阅这个方案\n\n[附件文件] 方案终版.docx (2.4 MB) -> C:\\Users\\demo\\uploads\\方案终版.docx",
  };
  const parsedUser = extractUserMessageParts(userItem, tid);
  assert.equal(parsedUser.text, "帮我审阅这个方案", "strips raw upload path line from user bubble text");
  assert.equal(parsedUser.media.length, 1, "extracts uploaded file as user media tile");
  assert.equal(parsedUser.media[0].name, "方案终版.docx");
  assert.equal(parsedUser.media[0].sizeLabel, "2.4 MB");
  const userGridHtml = renderUserMediaGridHtml(parsedUser.media);
  assert.ok(userGridHtml.includes('class="user-file-tile"') && userGridHtml.includes("DOCX"), "renders user attachment tile");

  const csvRows = parseDelimitedTableRows('名称,价格,说明\n"A,1",12,"带""引号"""\nB,25,普通');
  assert.equal(csvRows.length, 3);
  assert.deepEqual(Array.from(csvRows[1]), ["A,1", "12", '带"引号"']);
});

test("mobile file cards distinguish formats by both color and artwork, including in-place replies", () => {
  const { extractMediaFromText, renderMediaCardsHtml, renderAgentReply } = loadMobileMarkdownHelpers();
  const formats = [
    ["docx", "blue"], ["PDF", "red"], ["pptx", "orange"], ["xls", "green"],
    ["csv", "green"], ["zip", "amber"], ["html", "orange"], ["xyz", "slate"],
  ];
  const marks = new Set();
  for (const [ext, tone] of formats) {
    const path = "C:/workspace/示例文件." + ext;
    const text = ':codex-file-citation{path="' + path + '" purpose="output"}';
    const items = extractMediaFromText(text, "codex:test:files");
    const html = renderMediaCardsHtml(items);
    const glyph = html.match(/<span class="doc-glyph tone-(\w+)" aria-hidden="true">\s*(<svg[\s\S]*?<\/svg>)/);
    assert.equal(glyph?.[1], tone, ext);
    marks.add(glyph[2]);
    assert.ok(renderAgentReply(text, items).md.includes(glyph[0]), "in-place " + ext);
    assert.ok(html.includes('data-file-preview-path="' + path + '"'));
    assert.ok(html.includes('data-dl-name="示例文件.' + ext + '"'));
  }
  assert.equal(marks.size, formats.length, "each file family has a distinct mark even when colors match");
});

test("mobile handles unencoded spaces, CJK punctuation, underscores, parentheses, and folder links in Markdown file URLs", () => {
  const { renderMarkdown, extractMediaFromText, renderMediaCardsHtml } = loadMobileMarkdownHelpers();
  const tid = "antigravity:desktop:ppt-thread";
  const reply = [
    "无水印可编辑的 PPT 原件已为你准备好：",
    "",
    "- **20 页无水印终版 PPTX（26.24 MB）**：[《Wonderful Nature in Shandong：探秘黄河三角洲》20页完整示范课件_无水印终版.pptx](file:///C:/Users/demo/Desktop/ppt作品集/2026-12_探秘黄河三角洲_小学英语单元教学/内部底稿_无水印/《Wonderful Nature in Shandong：探秘黄河三角洲》20页完整示范课件_无水印终版.pptx)",
    "- **所在目录（可直接打开文件夹取件）**：[打开文件夹](file:///C:/Users/demo/Desktop/ppt作品集/2026-12_探秘黄河三角洲_小学英语单元教学/内部底稿_无水印)",
    "",
    "同目录内一并存放的其他无水印原件：",
    "- 单元整体教学设计 Word 原稿（0.68 MB）：[《Wonderful Nature in Shandong：探秘黄河三角洲》单元整体教学设计_底稿.docx](file:///C:/Users/demo/Desktop/ppt作品集/2026-12_探秘黄河三角洲_小学英语单元教学/内部底稿_无水印/《Wonderful Nature in Shandong：探秘黄河三角洲》单元整体教学设计_底稿.docx)",
    "- 单元整体教学设计无水印 PDF（1.33 MB）：[《Wonderful Nature in Shandong：探秘黄河三角洲》单元整体教学设计_底稿.pdf](file:///C:/Users/demo/Desktop/ppt作品集/2026-12_探秘黄河三角洲_小学英语单元教学/内部底稿_无水印/《Wonderful Nature in Shandong：探秘黄河三角洲》单元整体教学设计_底稿.pdf)",
    "- 含括号文件名：[演示稿 (终版 v2).pptx](file:///C:/Users/demo/My Projects/演示稿 (终版 v2).pptx) 与非链接文本 [注](暂不推荐)。",
  ].join("\n");

  const items = extractMediaFromText(reply, tid);
  const names = items.map((it) => it.name);
  assert.ok(names.includes("《Wonderful Nature in Shandong：探秘黄河三角洲》20页完整示范课件_无水印终版.pptx"), "extracts pptx with unencoded spaces");
  assert.ok(names.includes("《Wonderful Nature in Shandong：探秘黄河三角洲》单元整体教学设计_底稿.docx"), "extracts docx with unencoded spaces");
  assert.ok(names.includes("《Wonderful Nature in Shandong：探秘黄河三角洲》单元整体教学设计_底稿.pdf"), "extracts pdf with unencoded spaces");
  assert.ok(names.includes("演示稿 (终版 v2).pptx"), "extracts pptx with spaces and parentheses");
  assert.equal(items.length, 4, "does not create bogus card for directory or prose bracket");

  const cardsHtml = renderMediaCardsHtml(items);
  assert.ok(cardsHtml.includes("PPTX") && cardsHtml.includes("DOCX") && cardsHtml.includes("PDF"), "renders all attachment cards");

  const mdHtml = renderMarkdown(reply, { isStreaming: false });
  assert.ok(!mdHtml.includes(".pptx](") && !mdHtml.includes(".docx](") && !mdHtml.includes(".pdf]("), "no broken raw markdown file link syntax");
  assert.ok(!mdHtml.includes("file:///"), "no raw file URI leaked into rendered text");
  assert.ok(!mdHtml.includes("<em>"), "underscores in filenames do not trigger stray italics");
  assert.ok(mdHtml.includes('class="md-file-chip is-clickable is-dir"'), "folder link renders as clickable folder chip instead of dangling blank");
  assert.ok(mdHtml.includes("内部底稿_无水印"), "folder chip displays folder name");
  assert.ok(mdHtml.includes("[注](暂不推荐)"), "non-link prose brackets stay untouched");
});

test("mobile does not auto-promote source code files to bottom cards and deduplicates standalone file-link bullets", () => {
  const { renderMarkdown, extractMediaFromText, buildPromotedMediaPathSet } = loadMobileMarkdownHelpers();
  const tid = "antigravity:desktop:dedup-test";

  // 1. 源码/配置/项目网页文件引用不自动弹出底部附件卡；仅独立交付物或显式下载链接才弹出
  const devReply = [
    "已完成修复，涉及以下文件：",
    "- [mobile.js](file:///C:/repo/pc-server/public/mobile.js)",
    "- [mobile.css](file:///C:/repo/pc-server/public/mobile.css)",
    "- [mobile.html](file:///C:/repo/pc-server/public/mobile.html)",
    "- [provider-hub.mjs](file:///C:/repo/pc-server/src/provider-hub.mjs)",
    "- [package.json](file:///C:/repo/pc-server/package.json)",
    "- [README.md](file:///C:/repo/README.md)",
    "- 也支持反引号路径 `pc-server/public/mobile.js` 不误弹出卡片。",
  ].join("\n");
  const devCards = extractMediaFromText(devReply, tid);
  assert.equal(devCards.length, 0, "source/config/repo-doc citations must not spawn unsolicited bottom attachment cards");

  // 2. 独立交付物（PPTX/DOCX/PDF/独立HTML）照常弹出附件卡，同时隐藏正文引用块/列表里的纯重复链接行
  const deliverReply = [
    "> - 电脑本地原件目录：[打开目录](file:///C:/Users/demo/Desktop/ppt作品集/内部底稿_无水印)",
    ">   - [《Wonderful Nature in Shandong：探秘黄河三角洲》20页完整示范课件_无水印终版.pptx](file:///C:/Users/demo/Desktop/ppt作品集/内部底稿_无水印/《Wonderful Nature in Shandong：探秘黄河三角洲》20页完整示范课件_无水印终版.pptx)",
    ">   - [《Wonderful Nature in Shandong：探秘黄河三角洲》单元整体教学设计_底稿.docx](file:///C:/Users/demo/Desktop/ppt作品集/内部底稿_无水印/《Wonderful Nature in Shandong：探秘黄河三角洲》单元整体教学设计_底稿.docx)",
    ">   - [《Wonderful Nature in Shandong：探秘黄河三角洲》单元整体教学设计_底稿.pdf](file:///C:/Users/demo/Desktop/ppt作品集/内部底稿_无水印/《Wonderful Nature in Shandong：探秘黄河三角洲》单元整体教学设计_底稿.pdf)",
    "",
    "此外可打开 `V8发动机试验台.html` 或点击 [下载配置.json](file:///C:/Users/demo/Desktop/config.json)。",
  ].join("\n");

  const cards = extractMediaFromText(deliverReply, tid);
  const names = cards.map((it) => it.name);
  assert.equal(cards.length, 5, "extracts pptx, docx, pdf, standalone html deliverable, and explicit download link");
  assert.ok(names.includes("V8发动机试验台.html"), "keeps standalone interactive html deliverable card");
  assert.ok(names.includes("config.json"), "allows explicit download-labeled non-office file");

  const promotedPaths = buildPromotedMediaPathSet(cards);
  const mdHtml = renderMarkdown(deliverReply, { isStreaming: false, promotedPaths });
  assert.ok(mdHtml.includes("内部底稿_无水印"), "keeps clickable folder chip in blockquote");
  assert.ok(!mdHtml.includes("20页完整示范课件_无水印终版.pptx"), "hides redundant standalone pptx link bullet already shown as bottom card");
  assert.ok(!mdHtml.includes("单元整体教学设计_底稿.docx"), "hides redundant standalone docx link bullet");
  assert.ok(!mdHtml.includes("单元整体教学设计_底稿.pdf"), "hides redundant standalone pdf link bullet");
  assert.ok(mdHtml.includes("is-card-ref"), "styles inline promoted file references subtly instead of heavy duplicate boxes");
});

test("mobile typography injects semantic <wbr> soft breaks for inline code, URLs, prose compounds, and true-inline file chips", () => {
  const { renderMarkdown, formatBreakableCodeHtml, hasLongUnbrokenToken } = loadMobileMarkdownHelpers();

  // 1. 行内代码按语义分隔符软断行，避免前一行出现大块空白
  assert.equal(formatBreakableCodeHtml("[📄 ...pptx/.docx/.pdf]"), "[📄 ...pptx/<wbr>.docx/<wbr>.pdf]");
  assert.equal(formatBreakableCodeHtml("origin/main"), "origin/<wbr>main");
  assert.equal(formatBreakableCodeHtml("litter.catbox.moe"), "litter<wbr>.catbox<wbr>.moe");
  assert.equal(formatBreakableCodeHtml("shouldAutoPromoteFileCard"), "should<wbr>Auto<wbr>Promote<wbr>File<wbr>Card");
  assert.equal(formatBreakableCodeHtml("v5.2 / 26.24 MB"), "v5.2 /<wbr> 26.24 MB");
  assert.equal(formatBreakableCodeHtml("内部底稿_无水印"), "内部底稿_无水印");
  assert.ok(formatBreakableCodeHtml("YellowRiverDelta_TeachingDesign_17p.docx").includes("<wbr>.docx"), "breaks cleanly before .docx");

  // 2. 仅超长无分隔符串启用 break-all，短哈希与短链接 ID 不硬截断
  assert.equal(hasLongUnbrokenToken("7b09b13", 14), false);
  assert.equal(hasLongUnbrokenToken("https://gofile.io/d/pK9GcmZR", 16), false);
  assert.equal(hasLongUnbrokenToken("abcdef0123456789", 14), true);

  // 3. 文件引用采用真正行内 span[role=button]，正文斜杠复合词支持软断行，链接 href 保持原样
  const md = [
    "支持 PPTX/DOCX/PDF 与 Android/HarmonyOS，已改 [mobile.js](file:///C:/repo/pc-server/public/mobile.js#L10)，",
    "提交 `origin/main` `7b09b13` `abcdef0123456789`，地址 https://gofile.io/d/pK9GcmZR。",
  ].join("");
  const html = renderMarkdown(md, { isStreaming: false });
  assert.ok(html.includes("PPTX/<wbr>DOCX/<wbr>PDF"), "prose slash compound gets soft breaks");
  assert.ok(html.includes("Android/<wbr>HarmonyOS"), "prose Latin slash compound gets soft breaks");
  assert.ok(html.includes('<span role="button" tabindex="0" class="md-file-chip is-clickable"'), "file chip renders as true inline span");
  assert.ok(!html.includes('<button type="button" class="md-file-chip'), "no unbreakable inline-flex button file chip");
  assert.ok(html.includes("<code>origin/<wbr>main</code>"), "short slash code breaks cleanly without is-breakable");
  assert.ok(html.includes("<code>7b09b13</code>"), "short commit hash stays intact");
  assert.ok(html.includes('<code class="is-breakable">abcdef0123456789</code>'), "long opaque token gets is-breakable");
  assert.ok(html.includes('href="https://gofile.io/d/pK9GcmZR"'), "URL href remains untouched");
  assert.ok(html.includes(">https://<wbr>gofile<wbr>.io/<wbr>d/<wbr>pK9GcmZR</a>"), "URL visible text gets semantic soft breaks");
  assert.ok(!html.includes('class="md-link is-breakable"'), "short URL slug does not force mid-token break");
});

test("mobile CSS avoids text-wrap balance/pretty on CJK headings, paragraphs, list items, and user bubbles", () => {
  const css = fs.readFileSync(resolve(process.cwd(), "public", "mobile.css"), "utf8");
  assert.doesNotMatch(css, /text-wrap:\s*balance\b/, "headings must not use text-wrap: balance (breaks Chinese titles at ~50% width)");
  assert.doesNotMatch(css, /text-wrap:\s*pretty\b/, "paragraphs/lists/bubbles must not use text-wrap: pretty (pulls CJK chars early to avoid short last lines)");
});

test("mobile skips incidental binary names, ambiguous previews and fenced examples but keeps deliberate links", () => {
  const { extractMediaFromText } = loadMobileMarkdownHelpers();
  const tid = "codex:fixture:one";
  const input = [
    "工具为 `C:\\tools\\setup.exe`，检查 `helper.msi` 和 C:\\work\\bin\\android.apk",
    "旧项目 `preview.png`、`01.jpg`、`图1.png` 和 `output.pdf` 只在正文出现。",
    "```text", "C:\\tools\\example\\guide.pdf", "```",
    "[下载调试包](file:///C:/release/trial.apk)",
    "[项目预览](file:///C:/release/preview.png)",
    "[完整文档](file:///C:/release/guide.pdf)",
  ].join("\n");
  const files = Array.from(extractMediaFromText(input, tid), f => f.name);
  assert.deepEqual(files, ["trial.apk", "preview.png", "guide.pdf"]);
});

test("Codex output directives preserve complete paths in direct and relay downloads", () => {
  for (const prefix of ["", "/i/example"]) {
    const { extractMediaFromText } = loadMobileMarkdownHelpers(prefix);
    const names = ["9.3 示例（第1课时）_讲义.docx", "9.3 示例（第1课时）_讲义.pdf"];
    const paths = names.map(name => "C:/workspace/中文 (test)/" + name);
    const text = paths.map(path => ':codex-file-citation{path="' + path + '" purpose="output"}').join("\n\n");
    const files = extractMediaFromText(text, "codex:demo:session");
    assert.deepEqual(Array.from(files, f => f.name), names);
    files.forEach((file, i) => {
      const url = new URL(file.downloadUrl, "https://example.org");
      assert.equal(url.pathname, prefix + "/api/thread/file");
      assert.equal(url.searchParams.get("path"), paths[i]);
      assert.equal(url.searchParams.get("threadId"), "codex:demo:session");
      assert.equal(url.searchParams.get("download"), "1");
    });
  }
});

test("standalone outputs stay under the heading, survive streaming and copy as names", () => {
  const { extractMediaFromText, renderAgentReply, rewriteCodexFiles, shortenLocalPathLabel } = loadMobileMarkdownHelpers();
  const file = "9.3 示例（第1课时）_练习";
  const a = ':codex-file-citation{path="C:/sample/' + file + '.docx" purpose="output"}';
  const b = ':codex-file-citation{purpose="output" path="C:/sample/' + file + '.pdf"}';
  const body = ["### 精修成品", a, b, a, "### 本次精修内容", "[下载](<C:/sample/" + file + ".docx>)"].join("\n\n");
  for (const live of [true, false]) {
    const media = extractMediaFromText(body, "t");
    const { md, rest } = renderAgentReply(body, media, live);
    assert.equal(rest.length, 0);
    assert.equal((md.match(/class="file-card"/g) || []).length, 2);
    assert.ok(md.indexOf("精修成品") < md.indexOf(file + ".docx") && md.indexOf(file + ".pdf") < md.indexOf("本次精修内容"));
    assert.doesNotMatch(md, /:codex-file|purpose=|md-file-chip/);
  }
  const copied = rewriteCodexFiles(body.split("### 本次")[0], shortenLocalPathLabel);
  assert.doesNotMatch(copied, /codex-file|purpose=|C:\//);
  assert.ok(copied.includes(file + ".docx") && copied.includes(file + ".pdf"));
  for (let i = 2; i < a.length; i++) {
    const partial = "进度\n" + a.slice(0, i);
    const media = extractMediaFromText(partial, "t");
    assert.equal(media.length, 0);
    assert.doesNotMatch(renderAgentReply(partial, media, true).md, /:co|path=|sample|file-card/);
  }
});

test("file citations allow inline references and preserve literal code without creating cards", () => {
  const { extractMediaFromText, renderAgentReply, renderMarkdown } = loadMobileMarkdownHelpers();
  const ref = ':codex-file-citation{path="C:\\dir\\示例 1.pdf" purpose="source"}';
  assert.equal(extractMediaFromText(ref, "t").length, 0);
  assert.ok(renderMarkdown("参见 " + ref + "。").includes('data-file-preview-path="C:\\dir\\示例 1.pdf"'));
  const out = ref.replace("source", "output");
  for (const code of ["`" + out + "`", "```txt\n" + out + "\n```", "~~~\n" + out + "\n~~~"]) {
    assert.equal(extractMediaFromText(code, "t").length, 0);
    assert.match(renderMarkdown(code).replaceAll("<wbr>", ""), /codex-file-citation/);
  }
  for (const path of ["https://example.org/x.png", "javascript:one.pdf", "C:/secret/auth.json", "C:/dir/.env", "C:/dir/a<img>.pdf"]) {
    const body = ':codex-file-citation{path="' + path + '" purpose="output"}';
    const media = extractMediaFromText(body, "t");
    assert.equal(media.length, 0);
    assert.doesNotMatch(renderAgentReply(body, media).md, /file-card|codex-file-citation|data-file-preview-path|<img/);
  }
});

test("mobile parses bracket and dollar math before markdown, preserving prices and literal code", () => {
  const { renderMarkdown } = loadMobileMarkdownHelpers();
  const input = [
    "### 轨迹", "公式如下", "\\[", "z(t)=z_0+v_zt-\\frac{1}{2}gt^2", "\\]",
    "\\[x(t)=x_0+v_xt\\]", "$$y(t)=y_0+v_yt$$", "$$", "a < b", "$$",
    "比较 \\(a_i+b_i\\) 和 $x^2$，价格 $10 或 $20。", "`\\(x\\)`",
    "```tex", "\\[example\\]", "```",
  ].join("\n");
  const html = renderMarkdown(input);
  assert.equal((html.match(/data-math="block"/g) || []).length, 4);
  assert.equal((html.match(/data-math="inline"/g) || []).length, 2);
  assert.ok(html.includes("a &lt; b") && html.includes("$10 或 $20"));
  assert.ok(html.replaceAll("<wbr>", "").includes("<code>\\(x\\)</code>") && html.replaceAll("<wbr>", "").includes("\\[example\\]"));
  assert.ok(!html.includes("<em>i") && !html.includes("<p>\\[</p>"));
  assert.match(renderMarkdown("\\[\nx_0+", {isStreaming:true}), /data-math-pending/);
  assert.ok(renderMarkdown("\\[\nx_0+\n\n### 下文").includes("<h3>下文</h3>"));
});

test("mobile only turns complete Mermaid fences into diagrams and leaves code copyable", () => {
  const { renderMarkdown } = loadMobileMarkdownHelpers();
  const raw = "```mermaid\nflowchart TD\n  A[开始] -->|继续| B[完成]\n```";
  for (const isStreaming of [true, false]) {
    const html = renderMarkdown(raw, {isStreaming});
    assert.match(html,/data-mermaid-block/);
    assert.match(html,/data-copy-code/);
    assert.match(html,/data-mermaid-stage/);
    assert.match(html,/A\[开始\] --&gt;\|继续\| B\[完成\]/);
  }
  assert.doesNotMatch(renderMarkdown(raw.slice(0,-4), {isStreaming:true}), /data-mermaid-block|A\[开始\]/);
  assert.doesNotMatch(renderMarkdown("```js\nconst x=1;\n```"),/data-mermaid-block/);
  assert.doesNotMatch(renderMarkdown("```mermaid\nA[<img src=x>]\n```"),/<img/);
});

test("encoded local video and file links keep one canonical path from preview to download", () => {
  const { extractMediaFromText, buildPromotedMediaPathSet, renderMarkdown } = loadMobileMarkdownHelpers("/i/example");
  const names = ["4K 版本.mp4","手机竖屏.mp4","原版.html","源文件.zip","预览图片.jpg"];
  const text = names.map((name, i) => (i === 4 ? "!" : "") + "[交付](C:/样本/演示%20·%20" + encodeURIComponent(name) + ")").join("\n");
  const items = extractMediaFromText(text, "codex:demo:out");
  assert.equal(items.length,5);
  for (const [i, item] of items.entries()) {
    const path = "C:/样本/演示 · " + names[i];
    assert.equal(item.filePath, path);
    for (const link of [item.previewUrl, item.downloadUrl]) {
      const url = new URL(link, "https://example.test");
      assert.ok(url.pathname.startsWith("/i/example/api/thread/"));
      assert.equal(url.searchParams.get("path"),path);
    }
  }
  assert.doesNotMatch(renderMarkdown(text,{promotedPaths:buildPromotedMediaPathSet(items)}),/md-file-chip/);
  assert.equal(markdownFileTarget("./a%2520b.pdf"),"./a%20b.pdf");
  assert.equal(markdownFileTarget("C:/100% 完成%20A.zip"),"C:/100% 完成 A.zip");
  assert.equal(markdownFileTarget("https://example.test/p%20a?q=1"),"https://example.test/p%20a?q=1");
  assert.equal(markdownFileTarget("./test%2Fone.txt"),"./test%2Fone.txt");
  assert.equal(markdownFileTarget("./%2e%2e/one.txt"),"./%2e%2e/one.txt");
});
