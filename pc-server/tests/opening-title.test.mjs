import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createAgentControlServer } from "../src/server.mjs";
import { createThreadMetaStore } from "../src/thread-meta-store.mjs";
import { makeTitle } from "../public/opening-title.js";
import { validateAgentBaseTitle } from "../src/thread-title-policy.mjs";
const pairs = [
  ["麻烦你，我有个小问题。帮我检查一下登录后页面白屏的问题。", "登录白屏排查"],
  ["时间上很着急。请把这段旅行笔记整理成图册序言", "图册序言整理"],
  ["我需要一个全局设置，所有会话按提示词给会话取一个简短的名字", "会话自动命名"],
  ["请重新设计整个应用的前端，界面和交互动画都要升级", "界面与动效改版"],
  ["请先看需求。帮我设计两版新年海报", "新年海报设计"],
  ["先简单沟通一下。重新设计相册的界面和动效", "界面与动效改版"],
  ["帮我优化一下状态切换的动画", "状态切换优化"],
  ["<environment_context>secret</environment_context> 请排查 Wi-Fi 重连失败的原因", "WiFi重连失败排查"],
  ["这是一条背景说明。请把这段法语翻译成中文", "法语转中文翻译"],
  ["你好，我有个问题。请修复客户端上传图片时崩溃的问题。", "客户端上传图片崩溃修复"],
  ["请把周一的会议整理成纪要", "周一会议纪要整理"],
  ["/goal 帮我制作一份关于湿地保护的PPT", "湿地保护PPT制作"],
  ["怎么提高三相逆变器的功率因数？", "三相逆变器功率因数优化"],
  ["请帮我给《夏日海岸》做一份教学设计", "夏日海岸教学设计"],
];
for (const [text, title] of pairs)
  test("主题短名 " + title, () => {
    assert.equal(makeTitle(text), title);
    assert.equal(validateAgentBaseTitle(title).ok, true);
  });
test("控制语、附件与密钥不会泄露到标题", () => {
  for (const s of [
    "你好",
    "继续",
    "继续 [SAMPLE_MARKER]",
    "   ",
    "<environment_context>hidden</environment_context>",
  ])
    assert.equal(makeTitle(s), "");
  assert.equal(makeTitle("", { images: true }), "图片解读");
  const s = makeTitle("请检查项目配置，token=PrivateExample123 ，https://example.com/demo ，foo@example.com");
  assert.doesNotMatch(s, /PrivateExample|example|https/i);
  assert.ok(validateAgentBaseTitle(s).ok);
});
test("只有带新建标记的会话会等待首条有效指令，重开后保持手动标题", async (t) => {
  const dir = await mkdtemp(resolve(tmpdir(), "cantor-name-store-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
  const filePath = resolve(dir, "thread-meta.json"),
    store = createThreadMetaStore({ filePath });
  await store.load();
  const id = "codex:demo:1",
    foreign = "codex:demo:2";
  const prefs = { model: "demo" };
  await store.setThreadPrefs(foreign, prefs);
  await store.setThreadPrefs(foreign, {}, { created: false, title: "不能覆盖历史" });
  assert.equal(store.get(foreign)?.customName, undefined);
  await store.setThreadPrefs(id, prefs, { created: true, title: "" });
  assert.equal(store.get(id).awaitingTitle, true);
  await store.setThreadPrefs(id, {}, { created: false, title: "标题测试" });
  assert.equal(store.get(id).customName, "标题测试");
  assert.equal(store.get(id).awaitingTitle, undefined);
  await store.setThreadPrefs(id, {}, { created: false, title: "后续任务" });
  assert.equal(store.get(id).customName, "标题测试");
  await store.applyThreadTitleMutation(id, { source: "user", name: "固定标题" });
  await store.setThreadPrefs(id, {}, { created: true, title: "并发请求" });
  const reopened = createThreadMetaStore({ filePath });
  await reopened.load();
  assert.equal(reopened.get(id).customName, "固定标题");
});
test("在随机本地端口通过模拟模型验证用户入口、手动锁与关闭开关", { timeout: 42000 }, async (t) => {
  const root = await mkdtemp(resolve(tmpdir(), "cantor-name-api-"));
  const home = (p) => resolve(root, p),
    mock = (p) => fileURLToPath(new URL("./helpers/mock-" + p + "-cli.mjs", import.meta.url));
  for (const folder of ["codex", "claude/projects", "agy", "data"]) await mkdir(home(folder), { recursive: true });
  const env = {
    ...process.env,
    HOME: root,
    USERPROFILE: root,
    CODEX_HOME: home("codex"),
    CLAUDE_CONFIG_DIR: home("claude"),
    AGENT_CONTROL_DISABLE_AUTOMATIONS: "1",
    CODEX_BIN: mock("codex"),
    CLAUDE_BIN: mock("claude"),
    AGY_BIN: mock("agy"),
    AGENT_CONTROL_CODEX_HOMES: JSON.stringify([{ id: "default", home: home("codex") }]),
    AGENT_CONTROL_CLAUDE_CONFIG_DIRS: JSON.stringify([{ id: "default", home: home("claude") }]),
    AGENT_CONTROL_AGY_APP_DATA_DIRS: JSON.stringify([{ id: "cli", home: home("agy"), profileType: "cli" }]),
    AGENT_CONTROL_GROK_HOMES: "[]",
    AGENT_CONTROL_ZCODE_HOME: home("zcode"),
  };
  const srv = await createAgentControlServer({
    port: 0,
    disableRelay: true,
    disableTunnel: true,
    disableUpdateCheck: true,
    dataDir: home("data"),
    env,
  });
  t.after(async () => {
    await srv.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  });
  await srv.start();
  async function req(path, body) {
    const r = await fetch(
      new URL(path, srv.url),
      body ? { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {},
    );
    const data = await r.json();
    assert.equal(r.status, 200, JSON.stringify(data).slice(0, 230));
    return data;
  }
  const open = (text, provider = "codex") =>
    req("/api/thread/new", {
      text,
      cwd: root,
      provider,
      profileId: provider === "antigravity" ? "cli" : "default",
    });
  assert.equal((await req("/api/settings")).settings.agentAutoTitle, true);
  for (const p of ["codex", "claude", "antigravity"]) {
    const r = await open(pairs[0][0], p);
    const id = r.thread.id;
    assert.equal(r.thread.title, pairs[0][1], p);
    assert.equal(r.thread.name, pairs[0][1], p);
    const get = async () => (await req("/api/thread?id=" + encodeURIComponent(id))).thread;
    assert.equal((await get()).title, pairs[0][1], p);
    assert.equal(
      (await req("/api/threads?provider=" + p)).threads.find((z) => z.id === id)?.title,
      pairs[0][1],
      p,
    );
    await req("/api/thread/name", { threadId: id, source: "user", name: "手工标记" });
    await req("/api/thread/name", { threadId: id, source: "agent", name: "自动重写" });
    assert.equal((await get()).title, "手工标记", p);
  }
  const idle = (await open("")).thread;
  await req("/api/turn", { threadId: idle.id, text: pairs[4][0] });
  assert.equal((await req("/api/thread?id=" + encodeURIComponent(idle.id))).thread.title, pairs[4][1]);
  await req("/api/settings", { agentAutoTitle: false });
  const disabled = await open(pairs[1][0]);
  assert.equal(disabled.thread.customName || "", "");
  const db = JSON.parse(await readFile(home("data/thread-meta.json"), "utf8"));
  assert.equal(db.threads[disabled.thread.id].customName, undefined);
  assert.doesNotMatch(JSON.stringify(db.threads[idle.id]), /先看需求/);
});

import { GenericAcpProvider } from "../src/providers/generic-acp-provider.mjs";
import { ProviderHub } from "../src/provider-hub.mjs";
test("DeepSeek Harness 模拟 ACP 的创建、列表、详情、事件与后续消息统一使用首轮短名", async (t) => {
  const root = await mkdtemp(resolve(tmpdir(), "cantor-name-deep-")),
    dataDir = resolve(root, "data");
  await mkdir(dataDir, { recursive: true });
  const mock = fileURLToPath(new URL("./helpers/mock-acp-cli.mjs", import.meta.url));
  const env = {
    HOME: root,
    USERPROFILE: root,
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    DSH_BIN: mock,
    AGENT_CONTROL_DISABLE_SEARCH_INDEX: "1",
    AGENT_CONTROL_AUTO_INSTALL_CLI: "0",
  };
  const spec = {
    id: "deepseek",
    label: "Mock",
    binaryName: "dsh",
    envVar: "DSH_BIN",
    acpArgs: ["--profile", "acp"],
  };
  const provider = new GenericAcpProvider({ spec, dataDir, env, resolveImpl: () => mock });
  const hub = new ProviderHub({
    env,
    dataDir,
    providers: [provider],
    enableQueueDrain: false,
    enableSearchIndex: false,
    autoMaintainClis: false,
  });
  t.after(async () => {
    await hub.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 45 });
  });
  await hub.init();
  const renames = [];
  const sub = hub.subscribe((name, e) => {
    if (name === "thread_renamed") renames.push(e);
  });
  t.after(() => sub());
  const { thread } = await hub.startThread({
    provider: "deepseek",
    profileId: "default",
    cwd: root,
    text: pairs[1][0],
    memoryBrief: false,
  });
  assert.equal(thread.title, pairs[1][1]);
  assert.equal(hub.getCachedThreadTitle(thread.id), pairs[1][1]);
  assert.ok(renames.some((e) => e.threadId === thread.id && e.name === thread.title));
  for (let i = 0; i < 100; i++) {
    if (!(await hub.readThread(thread.id)).thread.live) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  const result = await hub.sendTurn({ threadId: thread.id, text: "再写一份技术总结" });
  assert.equal(result.thread.title, pairs[1][1]);
  const list = await hub.listThreads({ provider: "deepseek" });
  assert.equal(list.threads.find((z) => z.id === thread.id).title, pairs[1][1]);
  assert.equal((await hub.readThread(thread.id)).thread.title, pairs[1][1]);
});
