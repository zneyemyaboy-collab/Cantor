import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import vm from "node:vm";
import { createHistory } from "../public/mobile-sync.js";
import { normalizeCodexUserMessageItem } from "../src/codex-input-clean.mjs";
import { readLargeThreadPreview } from "../src/providers/codex-large-preview.mjs";

function extractTopLevelFunction(src, name) {
  const needle = `function ${name}(`;
  const start = src.indexOf(needle);
  assert.ok(start >= 0, `missing ${needle}`);
  let parenDepth = 0;
  let bodyStart = -1;
  for (let i = start + needle.length - 1; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "(") parenDepth += 1;
    else if (ch === ")") {
      parenDepth -= 1;
      if (parenDepth === 0) {
        bodyStart = src.indexOf("{", i);
        break;
      }
    }
  }
  assert.ok(bodyStart >= 0, `missing body for ${name}`);
  let depth = 0;
  for (let i = bodyStart; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated function ${name}`);
}

test("readLargeThreadPreview preserves oversized multi-image userMessage lines (> chunkBytes) while skipping huge tool outputs", async (t) => {
  const dir = await mkdtemp(resolve(os.tmpdir(), "ac-oversized-user-msg-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const rolloutPath = resolve(dir, "rollout-oversized-user.jsonl");
  // Simulate 4 inline base64 images (~1.1 MB total per line) while scanning with a 64 KB chunkBytes
  const imgA = `data:image/jpeg;base64,${"A".repeat(48 * 1024)}`;
  const imgB = `data:image/jpeg;base64,${"B".repeat(48 * 1024)}`;
  const imgC = `data:image/jpeg;base64,${"C".repeat(640 * 1024)}`;
  const imgD = `data:image/jpeg;base64,${"D".repeat(640 * 1024)}`;
  const promptText = "请查看我上传的附件。\n\n[附件文件] plan_v1.md (40 KB) -> C:\\uploads\\plan_v1.md";
  const giantToolOutput = "Z".repeat(160 * 1024);

  const lines = [
    JSON.stringify({ timestamp: "2026-12-12T06:16:21.000Z", type: "event_msg", payload: { type: "task_started", turn_id: "turn-0" } }),
    JSON.stringify({
      timestamp: "2026-12-12T06:16:23.482Z",
      type: "response_item",
      payload: {
        type: "message",
        id: "msg-user-resp",
        role: "user",
        content: [
          { type: "input_image", image_url: imgA },
          { type: "input_image", image_url: imgB },
          { type: "input_image", image_url: imgC },
          { type: "input_image", image_url: imgD },
          { type: "input_text", text: promptText },
        ],
      },
    }),
    JSON.stringify({
      timestamp: "2026-12-12T06:16:23.580Z",
      type: "event_msg",
      payload: {
        type: "item_completed",
        turn_id: "turn-0",
        item: {
          type: "UserMessage",
          id: "msg-user-evt",
          content: [
            { type: "image", url: imgA },
            { type: "image", url: imgB },
            { type: "image", url: imgC },
            { type: "image", url: imgD },
            { type: "text", text: promptText },
          ],
        },
      },
    }),
    JSON.stringify({
      timestamp: "2026-12-12T06:16:25.000Z",
      type: "response_item",
      payload: { type: "function_call_output", call_id: "call-big", output: giantToolOutput },
    }),
    JSON.stringify({
      timestamp: "2026-12-12T06:16:28.000Z",
      type: "event_msg",
      payload: { type: "agent_message", message: "我会先读完方案和提示词，再对照四张参考图。" },
    }),
    JSON.stringify({
      timestamp: "2026-12-12T06:16:30.000Z",
      type: "event_msg",
      payload: { type: "task_complete", turn_id: "turn-0" },
    }),
  ];
  await writeFile(rolloutPath, `${lines.join("\n")}\n`, "utf8");

  const preview = await readLargeThreadPreview(rolloutPath, { limit: 12, maxBytes: 64 * 1024 });
  assert.equal(preview.turns.length, 1);
  const items = preview.turns[0].items;
  assert.equal(items.length, 2, "response_item + item_completed UserMessage must deduplicate into one userMessage before agentMessage");
  assert.equal(items[0].type, "userMessage");
  assert.equal(items[1].type, "agentMessage");

  const imgParts = items[0].content.filter((p) => p.type === "image");
  assert.equal(imgParts.length, 4);
  assert.equal(imgParts.some((p) => p.missingFile), false, "images up to 2.2M chars must not degrade to missingFile");
  assert.equal(imgParts[2].url.length, imgC.length);
  assert.equal(imgParts[3].url.length, imgD.length);
  const textPart = items[0].content.find((p) => p.type === "text");
  assert.match(textPart?.text || "", /请查看我上传的附件/);
});

test("normalizeCodexUserMessageItem keeps inline images up to 2.2M chars and caps extreme payloads", () => {
  const okUrl = `data:image/jpeg;base64,${"Q".repeat(1_200_000)}`;
  const hugeUrl = `data:image/jpeg;base64,${"W".repeat(2_500_000)}`;
  const item = normalizeCodexUserMessageItem({
    type: "userMessage",
    id: "u-img",
    content: [
      { type: "input_image", image_url: okUrl },
      { type: "input_image", image_url: hugeUrl },
      { type: "input_text", text: "测试两张图" },
    ],
  });
  const imgs = item.content.filter((p) => p.type === "image");
  assert.equal(imgs.length, 2);
  assert.equal(imgs[0].url, okUrl);
  assert.equal(Boolean(imgs[0].missingFile), false);
  assert.equal(imgs[1].missingFile, true);
});

test("mobile.js renders non-steer pending user messages before their target turn and reconciles short/attachment prompts", async () => {
  const mobilePath = resolve(import.meta.dirname, "..", "public", "mobile.js");
  const src = await readFile(mobilePath, "utf8");

  let renderedParts = [];
  const stream = { innerHTML: "" };
  const sandbox = {
    chatHistory: createHistory(),
    Date,
    Math,
    Number,
    String,
    Array,
    Boolean,
    Map,
    Set,
    RegExp,
    pendingMsgSeq: 0,
    state: {
      activeThread: null,
      pendingUserMessages: new Map(),
      streamingText: "",
      streamingThought: "",
      lastRenderedStreamKey: "",
      lastRenderedStreamThreadId: "",
    },
    $: (id) => (id === "chatStream" ? stream : null),
    isThreadRunning: (t) => Boolean(t?.live),
    dedupeSyntheticTrailingTurns: (turns) => turns,
    collectTurnAgentVisualKeys: (items, _id, prepared) => {
      for (const item of items) {
        if (item.type === "agentMessage" && item.text?.trim()) prepared.set(item, { text: item.text });
      }
      return new Set();
    },
    collectUniqueTraceVisualMedia: () => [],
    renderClaudeTraceGroupHtml: (traces) => `<div class="trace-group">${traces.length}</div>`,
    renderClaudeStepRowHtml: (tr) => `<div class="step">${tr.id}</div>`,
    renderClaudeTraceMediaBlockHtml: () => "",
    renderUserMediaGridHtml: (media) => (media.length ? `<div class="u-media">${media.length}</div>` : ""),
    renderMediaCardsHtml: () => "",
    renderMarkdown: (txt) => `<p>${txt}</p>`,
    stripAgentInternalMarkup: (txt) => String(txt || ""),
    extractMediaFromText: () => [],
    buildPromotedMediaPathSet: () => new Set(),
    buildTraceItem: (item) => (item.type === "commandExecution" ? { id: item.id, status: "completed" } : null),
    extractUserMessageParts: (item) => {
      const texts = [];
      const media = [];
      for (const part of Array.isArray(item?.content) ? item.content : []) {
        if (part?.type === "text" && part.text) texts.push(part.text);
        else if (part?.type === "image" || part?.type === "localImage" || part?.type === "localFile") {
          media.push({ kind: "image", name: part.name || "f" });
        }
      }
      return { text: texts.join("\n").trim(), media };
    },
    escapeHtml: (s) => String(s || ""),
    reconcileStreamBlocks: (_stream, _tid, parts) => {
      renderedParts = [...parts];
    },
    stopMobiusLoaderLoop: () => {},
    renderLiveTurn: () => {},
    scrollChatToBottomIfAuto: () => {},
  };

  vm.createContext(sandbox);
  vm.runInContext(
    [
      extractTopLevelFunction(src, "normalizeMsgText"),
      extractTopLevelFunction(src, "countMatchingUserMessages"),
      extractTopLevelFunction(src, "addPendingUserMessage"),
      extractTopLevelFunction(src, "pendingTurnIndex"),
      extractTopLevelFunction(src, "matchesPendingUserItem"),
      extractTopLevelFunction(src, "reconcilePendingUserMessages"),
      'const MD_COPY_ICON_SVG = "", MD_CHECK_ICON_SVG = "";',
      extractTopLevelFunction(src, "summaryReplyIndex"),
      extractTopLevelFunction(src, "messageCopyButton"),
      extractTopLevelFunction(src, "userBubbleHtml"),
      "let recoveryView = null;",
      extractTopLevelFunction(src, "displayInput"),
      extractTopLevelFunction(src, "renderOptimisticBubbleHtml"),
      extractTopLevelFunction(src, "renderAgentReply"),
      extractTopLevelFunction(src, "renderChatStream"),
    ].join("\n\n"),
    sandbox,
  );

  // Case 1: New thread where turn 0 arrives with agentMessage BEFORE userMessage is persisted
  // -> optimistic user bubble MUST stay ABOVE agentMessage, never jump below it!
  const tid1 = "codex:default:new-thread-1";
  sandbox.addPendingUserMessage(tid1, "请查看我上传的附件。", [], {
    displayText: "",
    media: [{ kind: "image" }, { kind: "image" }, { kind: "image" }, { kind: "image" }, { kind: "file" }],
  });
  sandbox.state.activeThread = {
    id: tid1,
    live: true,
    turns: [
      {
        id: "t0",
        status: "inProgress",
        items: [
          { type: "agentMessage", id: "a0", text: "我会先读完方案和提示词。" },
          { type: "commandExecution", id: "c0" },
        ],
      },
    ],
  };
  sandbox.renderChatStream({ forceDom: true });
  assert.equal(renderedParts.length, 3);
  assert.match(renderedParts[0], /is-optimistic/, "pending user message for turn 0 must render BEFORE turn 0 agentMessage");
  assert.match(renderedParts[1], /我会先读完方案和提示词/);
  assert.match(renderedParts[2], /trace-group/);
  assert.doesNotMatch(renderedParts[1], /data-copy-message/, "no copy action for work in progress");
  assert.doesNotMatch(renderedParts[2], /data-copy-message/);

  // Once server turn 0 includes the real userMessage with attachments, optimistic bubble reconciles cleanly
  sandbox.state.activeThread.turns[0].items.unshift({
    type: "userMessage",
    id: "u0",
    content: [
      { type: "localImage", path: "a.jpg" },
      { type: "localFile", path: "plan.md" },
      { type: "text", text: "请查看我上传的附件。" },
    ],
  });
  sandbox.renderChatStream({ forceDom: true });
  assert.equal(renderedParts.some((h) => h.includes("is-optimistic")), false, "optimistic bubble should reconcile away once persisted");
  assert.match(renderedParts[0], /msg-user-wrap/);
  assert.doesNotMatch(renderedParts[0], /data-copy-message/, "do not copy hidden attachment prompts");
  assert.match(renderedParts[1], /我会先读完方案和提示词/);

  // Case 2: Short prompt (<6 chars) with injected memory/task suffix reconciles instead of lingering below model reply
  const tid2 = "codex:default:short-prompt";
  sandbox.addPendingUserMessage(tid2, "你好", [], { displayText: "你好" });
  sandbox.state.activeThread = {
    id: tid2,
    live: true,
    turns: [
      {
        id: "t0",
        status: "inProgress",
        items: [
          { type: "userMessage", id: "u0", content: [{ type: "text", text: "你好\n\n---\n[Memory Brief]" }] },
          { type: "agentMessage", id: "a0", text: "你好！请问需要什么帮助？" },
        ],
      },
    ],
  };
  sandbox.renderChatStream({ forceDom: true });
  assert.equal(renderedParts.some((h) => h.includes("is-optimistic")), false, "short prompt with injected suffix must reconcile");

  assert.match(renderedParts[0], /data-copy-message="user"/);
  assert.doesNotMatch(renderedParts[1], /data-copy-message/, "no copy action for work in progress");

  // Case 3: Steer message renders AFTER the active turn and does NOT falsely match turn 0's original userMessage
  const tid3 = "codex:default:steer-case";
  const activeTurns = [
    {
      id: "t0",
      status: "inProgress",
      items: [
        { type: "userMessage", id: "u0", content: [{ type: "text", text: "继续" }] },
        { type: "agentMessage", id: "a0", text: "正在执行第一步。" },
      ],
    },
  ];
  sandbox.addPendingUserMessage(tid3, "先别改配色", activeTurns, { displayText: "先别改配色", isSteer: true });
  sandbox.state.activeThread = { id: tid3, live: true, turns: activeTurns };
  sandbox.renderChatStream({ forceDom: true });
  assert.equal(renderedParts.length, 3);
  assert.match(renderedParts[0], /继续/);
  assert.match(renderedParts[1], /正在执行第一步/);
  assert.match(renderedParts[2], /is-optimistic[\s\S]*先别改配色/);

  // Case 4: Antigravity concurrent steer reuses synthetic agy-turn-* ID, then settles as agy-step-* turns.
  // Must neither duplicate the steered bubble nor pin an earlier steer below newer turns.
  const tid4 = "antigravity:desktop:steer-synthetic";
  const initialAgyTurns = [
    {
      id: "agy-step-6765",
      status: "completed",
      startedAt: 1000,
      items: [
        { type: "userMessage", id: "u-init", content: [{ type: "text", text: "拉安卓进度" }] },
        { type: "agentMessage", id: "a-init", text: "好的。" },
      ],
    },
    {
      id: "agy-turn-1797-abc",
      status: "inProgress",
      startedAt: 1010,
      items: [
        { type: "userMessage", id: "u-synth-0", content: [{ type: "text", text: "拉安卓进度" }] },
      ],
    },
  ];
  const steer1 = sandbox.addPendingUserMessage(tid4, "顺便帮我改名", initialAgyTurns, {
    displayText: "顺便帮我改名",
    isSteer: true,
  });
  steer1.turnId = "agy-turn-1797-abc";

  // 4a: Server mirrors steered prompt inside the reused synthetic turn -> must reconcile away (no duplicate)
  sandbox.state.activeThread = {
    id: tid4,
    live: true,
    turns: [
      initialAgyTurns[0],
      {
        id: "agy-turn-1797-abc",
        status: "inProgress",
        startedAt: 1015,
        items: [{ type: "userMessage", id: "u-synth-1", content: [{ type: "text", text: "顺便帮我改名" }] }],
      },
    ],
  };
  sandbox.renderChatStream({ forceDom: true });
  assert.equal(
    renderedParts.filter((h) => h.includes("顺便帮我改名")).length,
    1,
    "steered prompt mirrored in synthetic agy-turn must not render twice",
  );

  // 4b: Multiple back-to-back steers settle as independent agy-step-* turns while agy-turn-* carries the newest steer
  const steerA = sandbox.addPendingUserMessage(tid4, "改名为cantor", initialAgyTurns, {
    displayText: "改名为cantor",
    isSteer: true,
  });
  steerA.turnId = "agy-turn-1797-abc";
  sandbox.state.activeThread = {
    id: tid4,
    live: true,
    turns: [
      initialAgyTurns[0],
      {
        id: "agy-step-6770",
        status: "completed",
        startedAt: 1020,
        items: [{ type: "userMessage", id: "u-6770", content: [{ type: "text", text: "改名为cantor" }] }],
      },
      {
        id: "agy-step-6798",
        status: "completed",
        startedAt: 1040,
        items: [{ type: "userMessage", id: "u-6798", content: [{ type: "text", text: "修复重复气泡" }] }],
      },
      {
        id: "agy-turn-1797-abc",
        status: "inProgress",
        startedAt: 1060,
        items: [{ type: "userMessage", id: "u-synth-3", content: [{ type: "text", text: "检查顺序" }] }],
      },
    ],
  };
  sandbox.renderChatStream({ forceDom: true });
  const userOrder = renderedParts.filter((h) => h.includes("msg-user-wrap"));
  assert.equal(userOrder.length, 4, "settled steers must reconcile with zero stale trailing duplicates");
  assert.match(userOrder[1], /改名为cantor/);
  assert.match(userOrder[2], /修复重复气泡/);
  assert.match(userOrder[3], /检查顺序/);

  // The assistant has a single action at the end of a settled reply. The
  // clipboard contains the original Markdown, not progress notes or a DOM dump.
  const agent = (text, phase) => ({ type: "agentMessage", text, phase });
  const user = { type: "userMessage", content: [{ type: "text", text: "比较方案" }] };
  const command = { type: "commandExecution", id: "cmd" };
  const summary = "## 结论\n\n选 **第二种**。\n\n- 理由一\n- 理由二";
  const turns = [
    { status: "completed", items: [user, agent("检查中", "commentary"), command,
      agent("早期版本", "final_answer"), agent("校对中", "commentary"), agent(summary, "final_answer")] },
    { status: "completed", items: [user, agent("未标记的进度"), command, agent("无阶段的汇总")] },
    { status: "completed", items: [agent("只有进度", "commentary")] },
    { status: "failed", items: [agent("中断的片段")] },
    { status: "interrupted", items: [agent("尚未生成完成", "final_answer")] },
    { status: "completed", items: [agent("还在操作"), command] },
    { status: "inProgress", items: [agent("仍在输出", "final_answer")] },
  ];
  sandbox.state.activeThread = { id: "codex:default:copy", turns, live: true };
  sandbox.renderChatStream({ forceDom: true });
  const copied = () => renderedParts.filter((part) => /data-copy-message="\d+"/.test(part));
  assert.equal(copied().length, 2);
  assert.match(copied()[0], /理由二[\s\S]+data-copy-message="0"/);
  assert.match(copied()[1], /无阶段的汇总[\s\S]+data-copy-message="1"/);
  assert.deepEqual(Array.from(stream.__replyTexts), [summary, "无阶段的汇总"]);
  assert.equal(renderedParts.filter((part) => part.includes('data-copy-message="user"')).length, 2);
  sandbox.state.activeThread.live = false;
  turns.at(-1).status = "completed";
  turns.at(-1).items.push(agent("定稿", "final_answer"));
  sandbox.renderChatStream({ forceDom: true });
  assert.equal(copied().length, 3);
  assert.deepEqual(Array.from(stream.__replyTexts), [summary, "无阶段的汇总", "定稿"]);
});
