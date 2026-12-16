import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexPlanSteps, readRolloutActivitySnapshot } from "../src/providers/codex-thread-activity.mjs";
import { readLargeThreadPreview } from "../src/providers/codex-large-preview.mjs";
import { lazyMobileItems } from "../src/mobile-traces.mjs";
import { deferCleanup } from "./helpers/cleanup.mjs";

const items = [
  { step: "Read input", status: "completed" },
  { step: "Update draft", status: "inProgress" },
  { step: "Verify", status: "pending" },
];
const event = (type, turn_id, data = {}) => ({ type: "event_msg", payload: {type, turn_id, ...data} });
const message = (role, text) => ({ type: "response_item", payload: {
  type: "message", role, content:[{type:role === "user" ? "input_text" : "output_text", text}],
} });
const tool = (name, args) => ({ type:"response_item", payload: {
  type:"function_call", name, arguments: JSON.stringify(args), call_id:"call",
} });

async function snapshots(t, records) {
  const dir = await mkdtemp(join(tmpdir(), "cantor-plan-"));
  deferCleanup(t, () => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "sample.jsonl");
  await writeFile(file, records.map(row => JSON.stringify(row)).join("\n") + "\n");
  const { activity } = await readRolloutActivitySnapshot(file);
  const { turns } = await readLargeThreadPreview(file, { limit: 10 });
  return { activity, turns };
}

test("Codex activity and long preview retain the last explicit plan without reordering a steer", async t => {
  for (const source of [tool("update_plan", {plan:items}), tool("functions.update_plan", {plan:items}),
    {type:"response_item",payload:{type:"custom_tool_call",name:"update_steps",input:JSON.stringify({steps:items})}},
    event("plan_update","a",{entries:items})]) {
    const { turns, activity } = await snapshots(t, [
      event("task_started","a"), message("user","Start"),
      event("plan_update","a",{plan:[{step:"superseded"}]}), source, message("assistant","Earlier update"),
      message("user","One more check"), message("assistant","Follow-up"),
    ]);
    assert.deepEqual(turns[0].plan, items);
    assert.deepEqual(activity.plan.plan, items);
    assert.deepEqual(turns[0].items.map(x => x.type), ["userMessage","agentMessage","userMessage","agentMessage"]);
  }
});

test("a prior task, including a delayed update, cannot fill the next task's checklist", async t => {
  const { turns, activity } = await snapshots(t, [
    event("task_started","a"), message("user","First"), tool("update_plan",{plan:items}), event("task_complete","a"),
    event("task_started","b"), message("user","Next"), event("plan_update","a",{plan:items}),
  ]);
  assert.deepEqual(turns[0].plan, items);
  assert.equal(turns[1].plan, undefined);
  assert.equal(activity.plan, undefined);
  assert.equal(activity.turnId, "b");
});

test("the long transcript survives rollouts whose last activity window contains no plan", async t => {
  const { turns, activity } = await snapshots(t, [
    event("task_started","long"), message("user","Start"), tool("functions.update_plan",{plan:items}),
    { type:"response_item", payload:{type:"function_call_output",call_id:"other",output:"a".repeat(300000)}},
    message("assistant","Still working"),
  ]);
  assert.equal(activity.plan, undefined);
  assert.deepEqual(turns[0].plan, items);
});

test("ordinary prose and unrelated calls never become steps or expose extra arguments", () => {
  assert.equal(codexPlanSteps(tool("print_plan",{plan:items}).payload), null);
  assert.equal(codexPlanSteps({type:"plan_update",plan:"1. Think\n2. Do"}), null);
  assert.equal(codexPlanSteps({type:"function_call",name:"update_plan",arguments:"{"}), null);
  assert.deepEqual(codexPlanSteps(tool("update_plan",{plan:items,other:"hidden"}).payload), items);
  assert.deepEqual(codexPlanSteps({type:"plan_update",entries:[]}), []);
  const call = {id:"p", type:"mcpToolCall",tool:"functions.update_plan",arguments:{plan:items},status:"completed"};
  const folded = lazyMobileItems({id:"t",items:[call] }, item => item);
  assert.deepEqual(folded, [call]);
});
