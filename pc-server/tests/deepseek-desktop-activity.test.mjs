import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { zstdCompressSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createHarnessActivity, listDeepSeekNativeSessions, readDeepSeekNativeSession } from "../src/providers/deepseek-history.mjs";
import { GenericAcpProvider } from "../src/providers/generic-acp-provider.mjs";
import { createSessionState } from "../public/session-state.js";

const frame = (type, data, time = Date.now()) => zstdCompressSync(Buffer.from(JSON.stringify({ type, data, time }) + "\n"));
async function fixture(t) {
  const root = await mkdtemp(resolve(tmpdir(), "ac-harness-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = async (name) => {
    const folder = resolve(root, ".dsh", "sessions", "project", name);
    await mkdir(folder, { recursive: true });
    const path = resolve(folder, "session.v4.jsonl.zstd");
    await writeFile(path, zstdCompressSync(Buffer.from(JSON.stringify({
      type: "session", id: name, cwd: root, createdAt: Date.now(),
    }) + "\n")));
    return path;
  };
  return { root, file };
}

test("delegated Harness sessions cannot consume a homepage slot, and remain readable from their parent", async t => {
  const { root, file } = await fixture(t);
  for (const [id, metadata, age] of [
    ["main", {isSeeded:true, delegationDepth:0}, 25],
    ["helper", {isSeeded:true, delegationDepth:2, parentSession:"main"}, 5],
    ["second", {origin:"subagent"}, 1],
  ]) {
    const p = await file(id);
    await writeFile(p,zstdCompressSync(Buffer.from(JSON.stringify({type:"session",id,cwd:root,...metadata}) + "\n")));
    await appendFile(p,frame("turn/start",{turn:1}));
    await appendFile(p,frame("user/message",{turn:1,content:[{type:"text",text:"Example"}]}));
    const time = new Date(Date.now() - age*1000);
    await utimes(p,time,time);
  }
  const rows = await listDeepSeekNativeSessions({homeDir:root, limit:1});
  assert.deepEqual(rows.map(row=>row.rawId), ["main"]);
  assert.equal((await readDeepSeekNativeSession("helper",{homeDir:root})).threadSource,"subagent");
});

test("native start, partial frames, fresh progress, completion and a second turn are distinct", async (t) => {
  const { root, file } = await fixture(t);
  const read = createHarnessActivity({ homeDir: root, cacheMs: 0 });
  const journal = await file("first");
  const second = await file("second");
  await appendFile(second, frame("turn/start", { turn: 1 }));
  await appendFile(journal, frame("session/title", { title: "界面修改" }));
  assert.deepEqual([...(await read()).keys()], ["second"]);
  const start = frame("turn/start", { turn: 7 });
  await appendFile(journal, start.subarray(0, 12));
  assert.equal((await read()).has("first"), false);
  await appendFile(journal, start.subarray(12));
  const a = read();
  assert.equal(a, read(), "parallel reads share one scan");
  const opened = (await a).get("first");
  assert.equal(opened.turnId, "dsh-turn-7");
  await appendFile(journal, frame("tool/call", { turn: 7, name: "private tool" }));
  const advanced = (await read()).get("first");
  assert.notEqual(advanced.cursor, opened.cursor);
  assert.doesNotMatch(JSON.stringify(advanced), /private tool|界面修改/);
  const end = frame("turn/end", { turn: 7, reason: { kind: "completed" } });
  await appendFile(journal, end.subarray(0, 10));
  assert.equal((await read()).has("first"), true);
  await appendFile(journal, end.subarray(10));
  assert.equal((await read()).has("first"), false);
  await appendFile(journal, frame("turn/start", { turn: 8 }));
  assert.equal((await read()).get("first").turnId, "dsh-turn-8");
  await appendFile(journal, frame("turn/end", { turn: 8, reason: { kind: "error" } }));
  await appendFile(second, frame("turn/end", { turn: 1, reason: { kind: "cancelled" } }));
  assert.equal((await read()).size, 0);
});

test("stale or moved records never become live from file timestamps alone", async (t) => {
  const { root, file } = await fixture(t);
  const journal = await file("stale");
  let now = Date.now();
  const read = createHarnessActivity({ homeDir: root, now: () => now, cacheMs: 0 });
  await appendFile(journal, frame("turn/start", { turn: 1 }, now - 3600_000));
  await appendFile(journal, frame("session/title", { title: "renamed" }));
  assert.equal((await read()).size, 0);
  await appendFile(journal, frame("turn/start", { turn: 2 }, now));
  assert.equal((await read()).size, 1);
  now += 20 * 60_000;
  await utimes(journal, now / 1000, now / 1000);
  assert.equal((await read()).size, 0);
  await appendFile(journal, frame("step/start", { turn: 2 }, now));
  await utimes(journal, now / 1000, now / 1000);
  assert.equal((await read()).size, 1);
});

test("the provider exposes the same desktop state to cards and activity, without opening an ACP writer", async (t) => {
  const { root, file } = await fixture(t);
  const journal = await file("test");
  await appendFile(journal, frame("turn/start", { turn: 3 }));
  await appendFile(journal, frame("user/message", { turn: 3, content: [{ type: "text", text: "hello" }] }));
  const provider = new GenericAcpProvider({
    dataDir: root, env: { USERPROFILE: root, HOME: root },
    spec: { id: "deepseek", label: "Mock", binaryName: "dsh", envVar: "DSH_BIN" },
    resolveImpl: () => fileURLToPath(new URL("./helpers/mock-acp-cli.mjs", import.meta.url)),
    spawnImpl: () => assert.fail("never start an ACP writer to observe another process"),
  });
  t.after(() => provider.close());
  const [row] = await provider.listThreads();
  assert.equal(row.live, true);
  assert.equal(row.desktopLive, true);
  const details = await provider.readThread("default", "test");
  assert.equal(details.thread.live, true);
  assert.equal(details.thread.turns.at(-1).status, "inProgress");
  assert.equal(details.activity.status, "running");
  const status = await provider.getActivity("default", "test", { cursor: details.activityCursor });
  assert.equal(status.changed, false);
  assert.equal(status.desktopLive, true);
  await assert.rejects(provider.sendTurn({ rawId: "test", text: "draft" }), { code: "desktop_session_busy" });
  await appendFile(journal, frame("turn/end", { turn: 3 }));
  await new Promise((done) => setTimeout(done, 810));
  const idle = await provider.getActivity("default", "test", { cursor: status.cursor });
  assert.equal(idle.live, false);
  assert.equal(idle.changed, true);
  assert.equal((await provider.listThreads())[0].live, false);
});

test("a rolling upgrade reports desktop changes without taking over an existing remote turn or another instance", async () => {
  const id = "deepseek:default:demo";
  let time = 1000;
  const events = [];
  let reply = { instanceId: "test", active: [{ id, cursor: "dsh:1", turnId: "t1" }], ok: true };
  const observer = createSessionState({
    get: async () => ({ apps: [{ id: "cantor-session-state", enabledInstanceIds: ["test"] }] }),
    post: async () => reply,
    changed: ids => events.push([...ids]), now: () => time,
  });
  await observer.poll();
  const controlled = { id, live: true };
  observer.apply(controlled);
  assert.equal(controlled.desktopLive, undefined);
  const card = { id, live: false };
  observer.apply(card);
  assert.equal(card.desktopLive, true);
  assert.equal(observer.activity(id, { live: false }, "").live, true);
  reply.active[0].cursor = "dsh:2";
  time += 1200;
  await observer.poll();
  assert.deepEqual(events, [[id]]);
  reply = { instanceId: "another", active: [], ok: true };
  time += 10_000;
  await observer.poll();
  assert.equal(observer.activity(id, { live: false }, "").live, false);
});

test("desktop status transitions release observed rows and never clear a local live writer", async () => {
  let time = 2000;
  const id = "deepseek:default:external";
  let active = [{ id, turnId: "t", cursor: "x" }];
  const native = createSessionState({
    now: () => time, changed: () => {},
    get: async (path) => path === "api/apps" ? { desktopActivity: { instanceId: "one" } }
      : { ok: true, instanceId: "one", active },
  });
  const observed = { id, live: false };
  const own = { id, live: true };
  await native.poll();
  assert.equal(native.syncRow(observed), true);
  assert.equal(observed.desktopLive, true);
  assert.equal(native.syncRow(own), false);
  active = [];
  time += 1200;
  await native.poll();
  assert.equal(native.syncRow(observed), true);
  assert.equal(observed.live, false);
  assert.equal(native.syncRow(own), false);
  assert.equal(own.live, true);
});

test("a rolling workspace move requires an exact thread and the configured original Windows path", async () => {
  const id = "codex:work:moved";
  const from = "C:\\Example";
  const to = "C:\\Example\\Repo";
  const observer = createSessionState({
    get: async () => ({ apps: [{ id: "cantor-session-state", enabledInstanceIds: ["example"] }] }),
    post: async () => ({ ok: true, instanceId: "example", active: [], workspaces: [{ id, from, to }] }),
    changed: () => {},
  });
  await observer.poll();
  const rows = [
    { id, cwd: "\\\\?\\C:\\Example" }, { id, cwd: "c:/example/" },
    { id: id + "2", cwd: from }, { id, cwd: from + "2" },
    { id: "codex:another:moved", cwd: from },
  ];
  for (const row of rows) observer.apply(row);
  assert.deepEqual(rows.map((row) => row.cwd), [to, to, from, from + "2", from]);
});
