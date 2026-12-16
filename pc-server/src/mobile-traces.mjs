import { createHash } from "node:crypto";

const DEFER_DONE_STATUSES = new Set(["completed", "done", "success"]);
const NON_DEFERRABLE_TOOL_RE = /^(?:(?:functions\.)?update_(?:steps|plan)|todowrite|todo_write|task_plan|plan|ask_question|request_user_input|ask_user_question|view_image|image_view|generate_image|image_generation|imagegen|image-generator)$/i;
const READ_TOOL_RE = /^(?:read|read_file|view_file|view_file_outline|view_code_item|open_file)$/i;
const EDIT_TOOL_RE = /^(?:edit|edit_file|write_to_file|write_file|replace_file_content|multi_replace_file_content|apply_patch|apply_edits)$/i;
const SEARCH_TOOL_RE = /batch_search$|^(?:grep_search|find_by_name|search_web|search|web_search|search_files|list_dir)$|quick_outline$|read_slices$/i;
const BASH_TOOL_RE = /^(?:bash|shell|exec_command|run_command|execute_command|shell_command|run_terminal_command)$|run_checks$/i;
const INLINE_VISUAL_HINT_RE = /!\[|(?:\.(?:png|jpe?g|webp|gif|bmp|avif|mp4|m4v|webm|mov|mkv|avi))(?:\b|[)"'\s]|$)/i;

function hasVisualResultContent(item) {
  const parts = item?.result && typeof item.result === "object" ? item.result.content : null;
  if (!Array.isArray(parts)) return false;
  return parts.some((part) => (
    part && typeof part === "object"
    && (part.type === "localImage" || part.type === "image" || part.type === "video")
    && Boolean(part.path || part.url)
  ));
}

function extractReasoningText(item) {
  const blocks = [];
  if (Array.isArray(item?.summary)) blocks.push(...item.summary);
  else if (typeof item?.summary === "string") blocks.push(item.summary);
  if (Array.isArray(item?.content)) blocks.push(...item.content);
  else if (typeof item?.content === "string") blocks.push(item.content);
  if (typeof item?.text === "string") blocks.push(item.text);
  const parts = [];
  for (const part of blocks) {
    const text = typeof part === "string" ? part : String(part?.text || "");
    if (text.trim()) parts.push(text.trim());
  }
  return parts.join("\n");
}

function classifyDeferredKind(item) {
  const type = String(item?.type || "");
  if (type === "commandExecution") return "bash";
  if (type === "fileChange" || type === "patch") return "edit";
  if (type === "reasoning") return "thinking";
  if (type === "mcpToolCall" || type === "toolCall" || type === "toolUse") {
    const rawTool = String(item.tool || item.name || item.toolName || "").trim();
    if (READ_TOOL_RE.test(rawTool)) return "read";
    if (EDIT_TOOL_RE.test(rawTool)) return "edit";
    if (SEARCH_TOOL_RE.test(rawTool)) return "search";
    if (BASH_TOOL_RE.test(rawTool)) return "bash";
    return "tool";
  }
  return "";
}

// Defer consecutive runs of finished, non-interactive trace steps (commands,
// edits, regular tool calls and plain reasoning) across all providers. Always
// keep text, media/visuals, plans, questions, failures and running steps inline.
function eligible(item, { turnInProgress = false, isLast = false } = {}) {
  if (!item || typeof item !== "object" || !item.id) return false;
  if (item.media?.length || item.attachments?.length || item.questions?.length
      || item.delivery || item.approvalRequest || item.error || item.isError) {
    return false;
  }
  if (hasVisualResultContent(item)) return false;
  const type = String(item.type || "");
  if (type === "commandExecution") {
    return (item.exitCode == null || item.exitCode === 0)
      && DEFER_DONE_STATUSES.has(String(item.status || "").toLowerCase());
  }
  if (type === "fileChange" || type === "patch") {
    return DEFER_DONE_STATUSES.has(String(item.status || "").toLowerCase());
  }
  if (type === "mcpToolCall" || type === "toolCall" || type === "toolUse") {
    const rawTool = String(item.tool || item.name || item.toolName || "").trim();
    if (!rawTool || NON_DEFERRABLE_TOOL_RE.test(rawTool)) return false;
    return DEFER_DONE_STATUSES.has(String(item.status || "").toLowerCase());
  }
  if (type === "reasoning") {
    if (turnInProgress && isLast) return false;
    const rawStatus = String(item.status || "").toLowerCase();
    if (rawStatus && !DEFER_DONE_STATUSES.has(rawStatus)) return false;
    const text = extractReasoningText(item);
    return Boolean(text) && !INLINE_VISUAL_HINT_RE.test(text);
  }
  return false;
}

function summarizeCounts(group) {
  const counts = {};
  for (const item of group) {
    const kind = classifyDeferredKind(item);
    if (!kind) continue;
    counts[kind] = (counts[kind] || 0) + 1;
  }
  return counts;
}

function keyFor(turnId, start, group) {
  return createHash("sha256").update(JSON.stringify([turnId, start, group.map(item => item.id)]))
    .digest("base64url").slice(0, 22);
}

export function lazyMobileItems(turn, compact) {
  const source = turn.items;
  const turnInProgress = String(turn?.status || "").toLowerCase() === "inprogress";
  const out = [];
  for (let start = 0; start < source.length;) {
    let end = start;
    if (turn.id) {
      while (end < source.length && eligible(source[end], { turnInProgress, isLast: end === source.length - 1 })) {
        end++;
      }
    }
    if (end - start < 3) {
      out.push(compact(source[start++]));
      continue;
    }
    const group = source.slice(start, end);
    out.push({
      type: "mobileTrace",
      start,
      count: group.length,
      key: keyFor(turn.id, start, group),
      counts: summarizeCounts(group),
    });
    start = end;
  }
  return out;
}

export function mobileTracePage(result, params, compact) {
  const start = Number(params.get("start"));
  const count = Number(params.get("count"));
  const offset = Number(params.get("offset") || 0);
  if (!params.has("start") || ![start, count, offset].every(Number.isSafeInteger) ||
      start < 0 || count < 3 || offset < 0 || offset >= count) {
    throw Object.assign(new Error("无效的执行记录范围"), { status: 400, code: "invalid_trace_range" });
  }
  const { threadId, turnId, turn } = result;
  const source = Array.isArray(turn?.items) ? turn.items : [];
  const turnInProgress = String(turn?.status || "").toLowerCase() === "inprogress";
  const group = source.slice(start, start + count);
  const key = params.get("traceKey");
  if (group.length !== count
      || !group.every((item, idx) => eligible(item, { turnInProgress, isLast: start + idx === source.length - 1 }))
      || keyFor(turnId, start, group) !== key) {
    throw Object.assign(new Error("记录已变化，请刷新后再展开"), { status: 409, code: "trace_changed" });
  }
  const items = group.slice(offset, offset + 32).map(compact);
  return { threadId, turnId, key, count, offset, items };
}
