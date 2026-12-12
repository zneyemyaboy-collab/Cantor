import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AntigravityProvider } from "../src/providers/antigravity-provider.mjs";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "acp-isolation-"));
  const profiles = ["desktop", "work"].map(id => ({ id, home: join(root, id), profileType: "desktop" }));
  await Promise.all(profiles.map(p => mkdir(p.home)));
  const events = [];
  const provider = new AntigravityProvider({ env: {
    ...process.env, HOME: root, USERPROFILE: root,
    AGY_BIN: fileURLToPath(new URL("./helpers/mock-agy-cli.mjs", import.meta.url)),
    AGENT_CONTROL_AGY_APP_DATA_DIRS: JSON.stringify(profiles),
  }, onEvent: e => events.push(e) });
  t.after(async () => {
    await provider.close();
    await rm(root, { recursive: true, force: true, maxRetries: 6 });
  });
  return { root, provider, events };
}

test("Antigravity activity, input and cancellation are scoped to the selected profile even with equal session IDs", async t => {
  const { root, provider } = await fixture(t);
  const first = await provider.startThread({ profileId: "desktop", cwd: root });
  const second = await provider.startThread({ profileId: "work", cwd: root });
  const rawId = first.thread.rawId;
  assert.equal(second.thread.rawId, rawId);
  const args = { profileId: "desktop", rawId, cwd: root, text: "[SLOW]" };
  const pending = await provider.sendTurn(args);
  assert.equal((await provider.getActivity("desktop", rawId)).live, true);
  assert.equal((await provider.getActivity("work", rawId)).live, false);
  await assert.rejects(provider.sendTurn({ ...args, steer: true, allowInterruptOnSteerFallback: false }), { code: "thread_busy" });
  await provider.sendTurn({ ...args, profileId: "work" });
  await provider.interrupt({ rawId, profileId: "work" });
  assert.equal((await provider.getActivity("work", rawId)).live, false);
  assert.equal((await provider.getActivity("desktop", rawId)).live, true);
  const stopped = await provider.interrupt({ rawId, profileId: "desktop" });
  assert.equal(stopped.turnId, pending.turn.id);
});

test("concurrent ACP session preparation admits one operation and preserves the first prompt", async t => {
  const { root, provider, events } = await fixture(t);
  const { thread } = await provider.startThread({ profileId: "desktop", cwd: root });
  const args = { profileId: "desktop", rawId: thread.rawId, cwd: root, text: "[SLOW]" };
  const results = await Promise.allSettled(Array.from({ length: 5 }, () => provider.sendTurn(args)));
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(results.filter(r => r.reason?.code === "thread_busy").length, 4);
  assert.equal(events.filter(e => e.type === "turn_started").length, 1);
  await provider.interrupt({ rawId: thread.rawId, profileId: "desktop" });
});
