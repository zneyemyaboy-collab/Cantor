import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { ProviderHub } from "../src/provider-hub.mjs";
import { createThreadMetaStore, threadMetaPath } from "../src/thread-meta-store.mjs";

test("a local relocation binds one existing Codex conversation across reads, stale clients, rename and reload", async (t) => {
  const dir = await mkdtemp(resolve(tmpdir(), "ac-thread-workspace-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const moved = resolve(dir, "project");
  await mkdir(moved);
  const filePath = threadMetaPath(dir);
  const binding = resolve(dir, "thread-workspaces.json");
  const rows = ["one", "two", "three", "four", "five"].map((rawId) => ({
    id: "codex:demo:" + rawId, rawId, provider: "codex", profileId: "demo", cwd: dir,
    updatedAt: Math.floor(Date.now() / 1000), turns: [],
  }));
  const threadId = rows[0].id;
  const threads = Object.fromEntries(rows.map(({ id }) => [id, { cwd: dir }]));
  await writeFile(filePath, JSON.stringify({ version: 1, threads }));
  await writeFile(binding, JSON.stringify({ version: 1, threads: {
    [threadId]: { from: dir, to: moved },
    [rows[1].id]: { from: moved, to: moved },
    [rows[2].id]: { from: dir, to: resolve(dir, "missing") },
    [rows[3].id]: { from: dir, to: filePath },
    [rows[4].id]: { from: dir, to: "." },
  } }));
  const sent = [];
  const provider = {
    id: "codex",
    async listProfiles() { return [{ id: "demo", provider: "codex", installed: true }]; },
    async listThreads() { return rows; },
    async readThread(_profileId, rawId) { return { thread: rows.find((r) => r.rawId === rawId) }; },
    async sendTurn({ cwd, rawId }) {
      sent.push(cwd);
      return { thread: rows.find((r) => r.rawId === rawId), turn: { id: "test", status: "completed" } };
    },
  };
  const hub = new ProviderHub({ dataDir: dir, providers: [provider], enableQueueDrain: false, enableSearchIndex: false });
  try {
    await hub.init();
    const list = await hub.listThreads({ provider: "codex" });
    assert.equal(list.threads.length, rows.length);
    for (const thread of list.threads) assert.equal(thread.cwd, thread.id === threadId ? moved : dir);
    assert.equal((await hub.readThread(threadId)).thread.cwd, moved);
    await hub.renameThread(threadId, "用户标题");
    const reply = await hub.sendTurn({ threadId, cwd: dir, text: "mock" });
    assert.equal(reply.thread.cwd, moved);
    await hub.sendTurn({ threadId: rows[1].id, cwd: dir, text: "mock" });
    assert.deepEqual(sent, [moved, dir]);
  } finally { await hub.close(); }
  const store = createThreadMetaStore({ filePath });
  await store.load();
  assert.equal(store.get(threadId).cwd, moved);
  assert.equal(store.get(threadId).customName, "用户标题");
  assert.equal(JSON.parse(await readFile(filePath, "utf8")).threads[threadId].cwd, dir);
  await writeFile(binding, "{invalid");
  const restored = createThreadMetaStore({ filePath });
  await restored.load();
  assert.equal(restored.get(threadId).cwd, dir);
  assert.equal(restored.get(threadId).customName, "用户标题");
});

test("mobile archive checks current execution, queue and pending prompts before moving a thread", async (t) => {
  const dataDir = await mkdtemp(resolve(tmpdir(), "ac-conversation-flags-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const id = "deepseek:default:sample";
  let live = true;
  const archived = [];
  const provider = {
    id: "deepseek",
    async listProfiles() { return [{ id: "default", provider: "deepseek", installed: true }]; },
    async listThreads() { return [{ id, provider: "deepseek", updatedAt: 1 }]; },
    async getActivity() { return { live, nativeQueuedTurns: [] }; },
    async archiveThread(_profile, raw) { archived.push(raw); },
  };
  const hub = new ProviderHub({ dataDir, providers: [provider], enableQueueDrain: false, enableSearchIndex: false });
  t.after(() => hub.close());
  await hub.init();
  const archive = () => hub.archiveThread(id, true, { onlyIfIdle: true });
  await assert.rejects(archive(), { status: 409 });
  live = false;
  const original = hub.getActivity.bind(hub);
  hub.getActivity = async () => ({ live: false, queuedTurns: [{ id: "queued" }] });
  await assert.rejects(archive(), { status: 409 });
  hub.getActivity = original;
  const pending = hub.pendingRequestsForThread.bind(hub);
  hub.pendingRequestsForThread = () => [{ id: "wait-for-answer" }];
  await assert.rejects(archive(), { status: 409 });
  assert.deepEqual(archived, []);
  hub.pendingRequestsForThread = pending;
  await archive();
  assert.deepEqual(archived, ["sample"]);
  assert.equal((await hub.listThreads()).threads.length, 0);
  assert.equal((await hub.listThreads({ archived: "1" })).threads[0].id, id);
  await hub.archiveThread(id, false);
  assert.equal((await hub.listThreads()).threads[0].id, id);
});

test("the list limit keeps desktop activity and old pins visible without fetching additional history", async (t) => {
  const dataDir = await mkdtemp(resolve(tmpdir(), "ac-mobile-list-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const providers = ["codex", "deepseek"].map((provider) => ({
    id: provider,
    async listProfiles() { return [{ id: "default", provider, installed: true }]; },
    async listThreads() {
      return [1, 2, 3, 4].map((n) => ({
        id: provider + ":default:" + n, rawId: String(n), provider,
        live: provider === "deepseek" && n === 1, updatedAt: n * 10,
      }));
    },
  }));
  const hub = new ProviderHub({ dataDir, providers, enableQueueDrain: false, enableSearchIndex: false });
  t.after(() => hub.close());
  await hub.init();
  await hub.pinThread("codex:default:1", true);
  const result = await hub.listThreads({ limit: 4 });
  assert.equal(result.threads.length, 4);
  assert.equal(result.threads.filter((row) => row.provider === "codex").length, 2);
  assert.equal(result.threads.some((row) => row.pinned), true);
  assert.equal(result.threads.some((row) => row.live), true);
});
