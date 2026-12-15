import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { effortChoices, effortTone, speedChoices, preferenceChange, matchesThread, icon } from "../public/mobile-dusk.js";
import { balanceTime } from "../public/mobile-balance.js";

const options = { supportedReasoningEfforts: [
  { reasoningEffort: "low" }, "medium", { value: "high" }, { id: "persistent" }, "medium", null, {}, " "
], defaultReasoningEffort: "medium" };

test("effort choices follow the advertised order, deduplicate and use the model default", () => {
  const list = ["low", "medium", "high", "persistent"];
  assert.deepEqual(effortChoices(options, "persistent"), { levels: list, current: "persistent", base: "medium" });
  assert.equal(effortChoices(options, "off").current, "medium");
  assert.deepEqual(effortChoices({}, "high"), { levels: [], current: "", base: "" });
  assert.equal(effortChoices({ supportedReasoningEfforts: ["high"] }).current, "high");
});

test("model, permission and effort updates never accidentally reset a supported effort", () => {
  const live = { reasoningEffort: "persistent" };
  assert.deepEqual(preferenceChange("perm", "workspace", live), { permissionMode: "workspace", effort: "persistent" });
  assert.deepEqual(preferenceChange("model", "new", live, options), { model: "new", effort: "persistent" });
  assert.deepEqual(preferenceChange("model", "new", { reasoningEffort: "unknown" }, options),
    { model: "new", effort: "medium" });
  assert.deepEqual(preferenceChange("model", "fixed", live, {}), { model: "fixed", effort: "" });
  assert.deepEqual(preferenceChange("effort", "high", live, options), { effort: "high" });
  assert.equal(preferenceChange("effort", "off", live, options), null);
  assert.equal(preferenceChange("unknown", "value", live, options), null);
});

test("search combines words across display fields without reading message bodies", () => {
  const row = { name: "设计封面", cwd: "C:/workspace/画册", provider: "codex", preview: "清晨", turns: [{ text: "内部段落" }] };
  assert.ok(matchesThread(row, "  CoDeX   画册 清晨  "));
  assert.ok(matchesThread(row, " "));
  assert.ok(!matchesThread(row, "画册 晚霞"));
  assert.ok(!matchesThread(row, "内部段落"));
});

test("balance timestamps from seconds and milliseconds show the same local time", () => {
  const ms = Date.UTC(2025, 5, 1, 10, 10, 0);
  assert.equal(balanceTime(ms / 1000, ms), balanceTime(ms, ms));
  assert.equal(balanceTime(Infinity), "同步时间未知");
  assert.equal(balanceTime(-1), "同步时间未知");
});

test("every static mobile control icon resolves to an actual glyph", async () => {
  const html = await readFile(new URL("../public/mobile.html", import.meta.url), "utf8");
  const names = new Set([...html.matchAll(/data-icon="([^"]+)"/g)].map(m => m[1]));
  assert.ok(names.size > 25);
  for (const name of names) assert.match(icon(name), /<(?:circle|rect|path|line|polyline)\b/, name);
});

async function clicked(scope, urls, id) {
  const handlers = {};
  const results = [];
  let pending;
  const worker = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
  runInNewContext(worker, { URL, registration: { scope }, addEventListener: (name, fn) => { handlers[name] = fn; },
    clients: {
      matchAll: async () => urls.map(url => ({
        url, postMessage: msg => results.push([url, msg.threadId]), focus: () => results.push(url),
      })),
      openWindow: url => results.push(url),
    },
  });
  handlers.notificationclick({
    notification: { data: { threadId: id } },
    waitUntil: promise => { pending = promise; },
  });
  await pending;
  return results;
}

test("notification clicks never activate a different instance, similar path or origin", async () => {
  const origin = "https://example.com";
  const scope = origin + "/i/line-1/";
  const target = scope + "m?test";
  const other = [origin + "/m", origin + "/i/line-2/m", scope + "mobile", "https://other.example.com/i/line-1/m"];
  const id = "thread/甲?title=a&b#1";
  assert.deepEqual(await clicked(scope, [...other, target], id), [[target, id], target]);
  const [newWindow] = await clicked(scope, other, id);
  assert.equal(new URL(newWindow).pathname, "/i/line-1/m");
  assert.equal(new URL(newWindow).searchParams.get("thread"), id);
  assert.deepEqual(await clicked(origin + "/", [target], ""), [origin + "/m"]);
});

test("model speeds reflect catalog capabilities without inventing rates or inheriting unavailable tiers", () => {
  assert.equal(effortTone("persistent"), "persistent");
  assert.equal(speedChoices(null).supported, false);
  const catalog = { serviceTiers: [
    { id: "priority", description: "2x speed, increased usage" }, { id: "priority" },
    { id: "ultrafast" }, { id: "unknown" },
  ] };
  const speed = speedChoices(catalog, "priority");
  assert.equal(speed.current.badge, "2×");
  assert.deepEqual(speed.choices.map(c => c.id), ["default", "priority", "ultrafast"]);
  assert.equal(speedChoices(catalog, "ultrafast").current.badge, "极速");
  assert.equal(speedChoices({ serviceTiers: [] }, "priority").current.id, "default");
  assert.equal(speedChoices({ ...catalog, defaultServiceTier: "priority" }).current.id, "priority");
  assert.equal(speedChoices({ ...catalog, defaultServiceTier: "priority" }, "default").current.id, "default");
});
