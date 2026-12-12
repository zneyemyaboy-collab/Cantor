import test from "node:test";
import assert from "node:assert/strict";
import { lazyMobileItems, mobileTracePage } from "../src/mobile-traces.mjs";
import { AntigravityAcpClient } from "../src/providers/antigravity-acp-client.mjs";

test("lazyMobileItems defers mixed Antigravity reasoning/tool/command/edit runs while keeping media, plans, questions and failures inline", () => {
  const turn = {
    id: "agy-turn-1",
    status: "completed",
    items: [
      { type: "userMessage", id: "u-1", content: [{ type: "text", text: "检查项目" }] },
      { type: "reasoning", id: "r-1", content: ["先搜索关键代码路径"] },
      { type: "mcpToolCall", id: "t-1", tool: "read_file", status: "completed", arguments: { Path: "a.mjs" } },
      { type: "mcpToolCall", id: "t-2", tool: "mcp_agy-fast_fast_batch_search", status: "completed", arguments: {} },
      { type: "fileChange", id: "f-1", status: "completed", changes: [{ path: "a.mjs", kind: "modify", diff: "+ok" }] },
      { type: "commandExecution", id: "c-1", status: "completed", command: "node -v", exitCode: 0 },
      { type: "mcpToolCall", id: "t-3", tool: "custom_audit_tool", status: "completed", arguments: {} },
      // Must NOT be deferred: plan tool
      { type: "mcpToolCall", id: "plan-1", tool: "update_steps", status: "completed", arguments: { steps: [] } },
      // Must NOT be deferred: media attached
      { type: "mcpToolCall", id: "img-1", tool: "run_script", status: "completed", media: [{ path: "C:/tmp/a.png", kind: "image" }] },
      // Must NOT be deferred: reasoning referencing an image path
      { type: "reasoning", id: "r-img", content: ["截图已保存到 C:/tmp/out.png"] },
      // Must NOT be deferred: empty reasoning (would return null in buildTraceItem)
      { type: "reasoning", id: "r-empty", content: ["   "] },
      // Must NOT be deferred: ask_question
      { type: "mcpToolCall", id: "ask-1", tool: "ask_question", status: "completed", questions: [{ question: "继续?" }] },
      // Must NOT be deferred: failed tool
      { type: "mcpToolCall", id: "fail-1", tool: "read_file", status: "failed", error: "ENOENT" },
      // Must NOT be deferred: final agent answer
      { type: "agentMessage", id: "a-1", text: "排查完成。" },
    ],
  };

  const out = lazyMobileItems(turn, (item) => item);
  assert.equal(out[0].id, "u-1");
  assert.equal(out[1].type, "mobileTrace");
  assert.equal(out[1].start, 1);
  assert.equal(out[1].count, 6);
  assert.deepEqual(out[1].counts, {
    thinking: 1,
    read: 1,
    search: 1,
    edit: 1,
    bash: 1,
    tool: 1,
  });

  // All non-deferrable items remain inline in order
  const remainingIds = out.slice(2).map((x) => x.id);
  assert.deepEqual(remainingIds, ["plan-1", "img-1", "r-img", "r-empty", "ask-1", "fail-1", "a-1"]);

  // Paging returns exact underlying items and validates key/range
  const params = new URLSearchParams({
    start: String(out[1].start),
    count: String(out[1].count),
    traceKey: out[1].key,
    offset: "0",
  });
  const page = mobileTracePage({ threadId: "antigravity:desktop:s1", turnId: turn.id, turn }, params, (item) => item);
  assert.equal(page.items.length, 6);
  assert.deepEqual(page.items.map((x) => x.id), ["r-1", "t-1", "t-2", "f-1", "c-1", "t-3"]);

  const badParams = new URLSearchParams({ start: "1", count: "6", traceKey: "wrong", offset: "0" });
  assert.throws(
    () => mobileTracePage({ threadId: "antigravity:desktop:s1", turnId: turn.id, turn }, badParams, (item) => item),
    (err) => err?.status === 409,
  );
});

test("lazyMobileItems keeps trailing reasoning inline while turn is inProgress", () => {
  const turn = {
    id: "agy-turn-live",
    status: "inProgress",
    items: [
      { type: "reasoning", id: "r-1", content: ["第一步分析"] },
      { type: "mcpToolCall", id: "t-1", tool: "read_file", status: "completed" },
      { type: "mcpToolCall", id: "t-2", tool: "read_file", status: "completed" },
      { type: "reasoning", id: "r-live", content: ["正在分析最后一步…"] },
    ],
  };
  const out = lazyMobileItems(turn, (item) => item);
  assert.equal(out.length, 2);
  assert.equal(out[0].type, "mobileTrace");
  assert.equal(out[0].count, 3);
  assert.equal(out[1].id, "r-live");
});

test("AntigravityAcpClient coalesces concurrent ensureSessionLoaded and caches unchanged configureSession RPCs", async () => {
  const client = new AntigravityAcpClient({ executable: "fake-agy" });
  const calls = [];
  client.request = async (method, params) => {
    calls.push({ method, params });
    if (method === "session/load") {
      await new Promise((r) => setTimeout(r, 15));
      return { loaded: true };
    }
    return { ok: true };
  };

  assert.equal(client.isSessionLoaded("s-1"), false);
  await Promise.all([
    client.ensureSessionLoaded("s-1", { cwd: "C:/work" }),
    client.ensureSessionLoaded("s-1", { cwd: "C:/work" }),
  ]);
  assert.equal(client.isSessionLoaded("s-1"), true);
  assert.equal(calls.filter((c) => c.method === "session/load").length, 1);

  // First configureSession sends mode + model + effort
  await client.configureSession("s-1", { model: "gemini-3-pro", effort: "high", permissionMode: "full" });
  assert.equal(calls.filter((c) => c.method === "session/set_mode").length, 1);
  assert.equal(calls.filter((c) => c.method === "session/set_config_option").length, 2);

  // Identical second configureSession sends 0 RPCs
  const beforeSecond = calls.length;
  await client.configureSession("s-1", { model: "gemini-3-pro", effort: "high", permissionMode: "full" });
  assert.equal(calls.length, beforeSecond);

  // Changing only effort sends only 1 RPC (thought_level)
  await client.configureSession("s-1", { model: "gemini-3-pro", effort: "medium", permissionMode: "full" });
  assert.equal(calls.length, beforeSecond + 1);
  assert.equal(calls.at(-1).params.configId, "thought_level");
  assert.equal(calls.at(-1).params.value, "medium");

  // abortSessionPrompt invalidates both loaded state and config cache
  client.abortSessionPrompt("s-1");
  assert.equal(client.isSessionLoaded("s-1"), false);
  await client.configureSession("s-1", { model: "gemini-3-pro", effort: "medium", permissionMode: "full" });
  assert.equal(calls.filter((c) => c.method === "session/set_mode").length, 2);
});
