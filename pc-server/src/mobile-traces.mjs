import { createHash } from "node:crypto";

// Only defer a consecutive run of finished commands. Deliver text, failures,
// actionable requests, attachments and running steps in the first response.
function eligible(item) {
  return item?.type === "commandExecution" && item.id && !item.media?.length &&
    !item.error && !item.isError && !item.attachments?.length &&
    !item.questions?.length && !item.delivery && !item.approvalRequest &&
    (item.exitCode == null || item.exitCode === 0) && ["completed", "done", "success"].includes(item.status);
}

function keyFor(turnId, start, group) {
  return createHash("sha256").update(JSON.stringify([turnId, start, group.map(item => item.id)]))
    .digest("base64url").slice(0, 22);
}

export function lazyMobileItems(turn, compact) {
  const source = turn.items;
  const out = [];
  for (let start = 0; start < source.length;) {
    let end = start;
    if (turn.id) {
      while (end < source.length && eligible(source[end])) end++;
    }
    if (end - start < 3) {
      out.push(compact(source[start++]));
      continue;
    }
    const group = source.slice(start, end);
    out.push({ type: "mobileTrace", start, count: group.length, key: keyFor(turn.id, start, group) });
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
  const group = turn?.items?.slice(start, start + count) || [];
  const key = params.get("traceKey");
  if (group.length !== count || !group.every(eligible) || keyFor(turnId, start, group) !== key) {
    throw Object.assign(new Error("记录已变化，请刷新后再展开"), { status: 409, code: "trace_changed" });
  }
  const items = group.slice(offset, offset + 32).map(compact);
  return { threadId, turnId, key, count, offset, items };
}
