import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import { mkdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { formatCompositeThreadId } from "../composite-id.mjs";
import { defaultDataDir } from "../instance-identity.mjs";
import { isBypassPermissionMode, normalizePermissionMode } from "../permissions.mjs";
import {
  isSubpathOrEqual,
  killProcessTreeCrossPlatform,
  prepareCrossPlatformSpawn,
  resolveExecutableCrossPlatform,
  resolveUserHome,
} from "../platform.mjs";
import { cleanPreviewText, displayThreadTitle } from "../thread-display.mjs";
import {
  AntigravityAcpClient,
  createAcpPermissionResponse,
  normalizeAcpPermissionRequest,
} from "./antigravity-acp-client.mjs";
import {
  createHarnessActivity,
  findDeepSeekNativeSessionContext,
  listDeepSeekNativeSessions,
  readDeepSeekNativeSession,
} from "./deepseek-history.mjs";
import { resolveAcpCliExecutable } from "./generic-acp-catalog.mjs";

function deepSeekSteerUnavailable() {
  return Object.assign(new Error("当前 DeepSeek 连接无法实时引导，可加入队列"), {
    status: 409, code: "deepseek_steer_unavailable",
  });
}

function staleDeepSeekTurn() {
  return Object.assign(new Error("DeepSeek 任务已切换，请核对后再追加"), {
    status: 409, code: "turn_changed",
  });
}

function unconfirmedDeepSeekSteer() {
  return Object.assign(new Error("无法确认 DeepSeek 是否已收到引导，请先核对会话"), {
    status: 504, code: "delivery_uncertain", uncertain: true,
  });
}

function promptBlocks(label, text, images) {
  const prompt = [{ type: "text", text: String(text) }];
  for (const image of images) {
    const url = typeof image === "string" ? image : image.dataUrl || image.url || "";
    const match = url.match(/^data:([^;]+);base64,([\s\S]+)$/);
    if (!match) {
      throw Object.assign(new Error(`${label} 图片需要上传为内嵌图片`), { status: 400 });
    }
    prompt.push({ type: "image", mimeType: match[1], data: match[2] });
  }
  return prompt;
}

function userMessage(id, text, images) {
  return {
    id, type: "userMessage",
    content: [
      { type: "text", text },
      ...images.map((image) => ({ type: "image", url: typeof image === "string" ? image : image.dataUrl || image.url })),
    ],
  };
}

export function hasNonEmptyToolInput(val) {
  if (val === null || val === undefined) return false;
  if (typeof val === "string") return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === "object") return Object.keys(val).length > 0;
  return true;
}

export function extractAcpToolInput(update) {
  if (!update || typeof update !== "object") return null;
  for (const candidate of [update.rawInput, update.arguments, update.input]) {
    if (hasNonEmptyToolInput(candidate)) return candidate;
  }
  if (Array.isArray(update.locations)) {
    const loc = update.locations.find((entry) => entry && typeof entry.path === "string" && entry.path.trim());
    if (loc) return { path: loc.path.trim() };
  }
  return null;
}

export function summarizeAcpToolPhase(toolName, args, locations = null) {
  const cleanName = String(toolName || "").replace(/\s+/g, " ").trim();
  if (!cleanName) return "";
  if (/[·:]\s*\S/.test(cleanName)) return cleanName;
  let obj = args;
  if (typeof obj === "string" && obj.trim().startsWith("{")) {
    try { obj = JSON.parse(obj); } catch {}
  }
  let target = "";
  if (obj && typeof obj === "object" && !Array.isArray(obj)) {
    const raw = obj.CommandLine || obj.command || obj.cmd || obj.script
      || obj.Path || obj.path || obj.filePath || obj.file_path || obj.TargetFile
      || obj.url || obj.uri || obj.href
      || obj.query || obj.Query || obj.pattern || obj.toolSummary || "";
    if (typeof raw === "string" && raw.trim()) target = raw.trim();
  }
  if (!target && Array.isArray(locations)) {
    const loc = locations.find((entry) => entry && typeof entry.path === "string" && entry.path.trim());
    if (loc) target = loc.path.trim();
  }
  if (!target) return cleanName;
  const singleLine = target.replace(/\s+/g, " ").trim();
  const clipped = singleLine.length > 64 ? `${singleLine.slice(0, 64)}…` : singleLine;
  return `${cleanName} · ${clipped}`;
}

function isSessionLoadUnsupportedError(error) {
  if (!error) return false;
  if (Number(error.code) === -32601) return true;
  const msg = String(error.message || "");
  return /method not found|not implemented|unsupported|load.?session|session\/load/i.test(msg);
}

function buildResumeContextPrompt(thread, latestText) {
  const turns = Array.isArray(thread?.turns) ? thread.turns : [];
  if (!turns.length) return String(latestText || "");
  const snippets = [];
  for (const turn of turns.slice(-4)) {
    const items = Array.isArray(turn?.items) ? turn.items : [];
    const userMsg = items.find((i) => i?.type === "userMessage");
    const userText = Array.isArray(userMsg?.content)
      ? userMsg.content.filter((c) => c?.type === "text" && c.text).map((c) => c.text).join("\n")
      : String(userMsg?.text || "");
    const agentText = items
      .filter((i) => i?.type === "agentMessage" && i.text)
      .map((i) => i.text)
      .join("\n");
    if (userText.trim()) snippets.push(`用户：${userText.trim().slice(0, 400)}`);
    if (agentText.trim()) snippets.push(`助手：${agentText.trim().slice(0, 600)}`);
  }
  if (!snippets.length) return String(latestText || "");
  return `以下是同一会话之前的上下文摘要，请衔接继续处理当前请求：\n\n${snippets.join("\n")}\n\n---\n当前请求：\n${String(latestText || "")}`;
}

export class GenericAcpClient extends AntigravityAcpClient {
  #terminals = new Map();
  #env;
  #authorize;
  #spawn;
  #agentName;

  constructor({
    executable,
    args = ["--acp"],
    cwd,
    env = process.env,
    agentName = "ACP Agent",
    clientCapabilities = { fs: { readTextFile: true, writeTextFile: true }, terminal: true },
    authorize = async () => false,
    spawnImpl = spawn,
  } = {}) {
    super({
      executable,
      env,
      spawnImpl,
      agentName,
      launch: { args: [...args], cwd, env },
      clientCapabilities,
    });
    this.#env = env;
    this.#authorize = authorize;
    this.#spawn = spawnImpl;
    this.#agentName = agentName;
  }

  async #checkPath(targetPath, thread) {
    if (!isAbsolute(targetPath || "")) {
      throw new Error(`${this.#agentName} 文件或工作目录必须是绝对路径`);
    }
    if (isBypassPermissionMode(thread.permissionMode)) return;
    const root = await realpath(thread.cwd);
    const resolvedTarget = await realpath(targetPath).catch(async (error) => {
      if (error.code !== "ENOENT") throw error;
      return resolve(await realpath(dirname(targetPath)), targetPath.slice(dirname(targetPath).length + 1));
    });
    if (!isSubpathOrEqual(root, resolvedTarget)) {
      throw new Error(`${this.#agentName} 请求超出当前项目目录，请调整权限后重试`);
    }
  }

  async handleClientRequest(msg, thread, expectedSessionId = "") {
    const p = msg.params || {};
    const validSessionId = expectedSessionId || thread?.rawId || "";
    try {
      if (!thread || (p.sessionId && validSessionId && p.sessionId !== validSessionId && p.sessionId !== thread.rawId)) {
        throw new Error(`${this.#agentName} 会话不匹配`);
      }
      let result;
      if (msg.method === "fs/read_text_file" || msg.method === "fs/write_text_file") {
        await this.#checkPath(p.path, thread);
        if (msg.method === "fs/read_text_file") {
          const text = await readFile(p.path, "utf8");
          const start = Math.max(0, (Number(p.line) || 1) - 1);
          result = {
            content: p.line || p.limit
              ? text.split(/(?<=\n)/).slice(start, p.limit == null ? undefined : start + Number(p.limit)).join("")
              : text,
          };
        } else {
          if (["safe", "plan"].includes(thread.permissionMode)) {
            throw new Error(`当前 ${this.#agentName} 权限模式不允许写文件`);
          }
          await writeFile(p.path, String(p.content ?? ""), "utf8");
          result = {};
        }
      } else if (msg.method === "terminal/create") {
        const cwd = p.cwd || thread.cwd;
        await this.#checkPath(cwd, thread);
        if (thread.permissionMode === "plan") {
          throw new Error(`${this.#agentName} 规划模式不允许执行终端命令`);
        }
        if (!isBypassPermissionMode(thread.permissionMode) && !(await this.#authorize(msg, thread))) {
          throw new Error(`用户拒绝执行 ${this.#agentName} 命令`);
        }
        const commandEnv = { ...this.#env };
        for (const entry of p.env || []) commandEnv[entry.name] = entry.value;
        const launch = prepareCrossPlatformSpawn(p.command, p.args || [], {
          cwd,
          env: commandEnv,
          stdio: ["ignore", "pipe", "pipe"],
        });
        const proc = this.#spawn(launch.command, launch.args, launch.options);
        const terminalId = randomUUID();
        const term = { proc, output: "", truncated: false, exitStatus: null };
        const publish = () => this.emit("terminalOutput", {
          terminalId,
          command: [p.command, ...(p.args || [])].join(" "),
          output: term.output,
          exitStatus: term.exitStatus,
        });
        const limit = Math.max(1, Math.min(Number(p.outputByteLimit) || 64 * 1024, 1024 * 1024));
        const append = (chunk) => {
          term.output += chunk;
          while (Buffer.byteLength(term.output) > limit) {
            const excess = Buffer.byteLength(term.output) - limit;
            const bytes = Buffer.from(term.output);
            let start = excess;
            while (start < bytes.length && (bytes[start] & 0xc0) === 0x80) start += 1;
            term.output = bytes.subarray(start).toString("utf8");
            term.truncated = true;
          }
          publish();
        };
        proc.stdout.setEncoding("utf8").on("data", append);
        proc.stderr.setEncoding("utf8").on("data", append);
        term.done = new Promise((done) => {
          proc.once("close", (exitCode, signal) => {
            term.exitStatus = { exitCode, signal };
            publish();
            done(term.exitStatus);
          });
          proc.once("error", () => {
            term.exitStatus = { exitCode: 1, signal: null };
            done(term.exitStatus);
          });
        });
        await new Promise((done, fail) => {
          proc.once("spawn", done);
          proc.once("error", fail);
        });
        this.#terminals.set(terminalId, term);
        publish();
        result = { terminalId };
      } else if (msg.method.startsWith("terminal/")) {
        const term = this.#terminals.get(p.terminalId);
        if (!term) throw new Error(`${this.#agentName} 终端不存在或已释放`);
        if (msg.method === "terminal/output") {
          result = {
            output: term.output,
            truncated: term.truncated,
            ...(term.exitStatus ? { exitStatus: term.exitStatus } : {}),
          };
        } else if (msg.method === "terminal/wait_for_exit") {
          result = await term.done;
        } else if (["terminal/kill", "terminal/release"].includes(msg.method)) {
          if (!term.exitStatus) killProcessTreeCrossPlatform(term.proc);
          if (msg.method === "terminal/release") this.#terminals.delete(p.terminalId);
          result = {};
        }
      }
      if (result === undefined) {
        this.respondError(msg.id, -32601, `不支持的 ${this.#agentName} 客户端方法：${msg.method}`);
        return;
      }
      this.respond(msg.id, result);
    } catch (error) {
      this.respondError(msg.id, -32000, error.message);
    }
  }

  async close() {
    for (const term of this.#terminals.values()) {
      if (!term.exitStatus) killProcessTreeCrossPlatform(term.proc);
    }
    this.#terminals.clear();
    await super.close();
  }

  async cancel(sessionId) {
    for (const term of this.#terminals.values()) {
      if (!term.exitStatus) killProcessTreeCrossPlatform(term.proc);
    }
    await super.cancel(sessionId);
  }
}

export class GenericAcpProvider {
  id;
  label;
  short;
  spec;
  isGenericAcp = true;
  get supportsNativeSteer() { return this.id === "deepseek"; }
  threadsFile;

  #env;
  #dataDir;
  #resolveImpl;
  #spawnImpl;
  #loaded;
  #writes = Promise.resolve();
  #threads = new Map();
  #clients = new Map();
  #runtimeSessionIds = new Map();
  #active = new Map();
  #harnessActivity;
  #opening = new Set();
  #closed = false;
  #operations = new Map();
  #discoveredModels = [];
  #cachedProfile = null;
  #cachedProfileAt = 0;
  #onEvent;
  #onServerRequest;

  constructor({
    spec,
    env = process.env,
    dataDir = defaultDataDir(env),
    onEvent = () => {},
    onServerRequest = () => {},
    resolveImpl = resolveExecutableCrossPlatform,
    spawnImpl = spawn,
  } = {}) {
    if (!spec?.id) {
      throw new Error("GenericAcpProvider requires a valid spec.id");
    }
    this.spec = { ...spec };
    this.id = spec.id;
    if (spec.id === "deepseek" && !spec.customConfigured) this.#harnessActivity = createHarnessActivity({ env });
    this.label = spec.label || spec.id;
    this.short = spec.short || this.label;
    this.#env = env;
    this.#dataDir = dataDir;
    this.#resolveImpl = resolveImpl;
    this.#spawnImpl = spawnImpl;
    this.threadsFile = resolve(dataDir, `acp-threads-${this.id}.json`);
    this.setCallbacks({ onEvent, onServerRequest });
  }

  setCallbacks({ onEvent, onServerRequest } = {}) {
    if (onEvent) this.#onEvent = onEvent;
    if (onServerRequest) this.#onServerRequest = onServerRequest;
  }

  updateSpec(nextSpec = {}) {
    this.spec = { ...this.spec, ...nextSpec, id: this.id };
    this.label = this.spec.label || this.id;
    this.short = this.spec.short || this.label;
    this.#cachedProfile = null;
    this.#cachedProfileAt = 0;
  }

  #childEnv() {
    if (!this.spec?.env || !Object.keys(this.spec.env).length) return this.#env;
    return { ...this.#env, ...this.spec.env };
  }

  #profile(profileId = "default", { forceRefresh = false } = {}) {
    if (profileId !== "default") {
      throw Object.assign(new Error(`未知的 ${this.label} 实例`), { status: 404 });
    }
    if (!forceRefresh && this.#cachedProfile && (Date.now() - this.#cachedProfileAt) < 15_000) {
      return { ...this.#cachedProfile };
    }
    const executable = resolveAcpCliExecutable(this.spec, {
      env: this.#env,
      resolveImpl: this.#resolveImpl,
    }) || "";
    const installed = Boolean(executable);
    const profile = {
      id: "default",
      provider: this.id,
      label: this.label,
      home: this.#dataDir,
      executable,
      installed,
      online: installed,
      autoDiscovered: Boolean(this.spec.autoDiscovered),
      customConfigured: Boolean(this.spec.customConfigured),
      protocol: "acp",
      account: { label: installed ? "本机 CLI 自动接入" : "未安装" },
    };
    this.#cachedProfile = profile;
    this.#cachedProfileAt = Date.now();
    return { ...profile };
  }

  async refreshProfiles() {
    return [this.#profile("default", { forceRefresh: true })];
  }

  async listProfiles() {
    return [this.#profile("default")];
  }

  async listModels(profileId = "default") {
    this.#profile(profileId);
    let source = [];
    if (this.#discoveredModels.length) {
      source = this.#discoveredModels;
    } else if (Array.isArray(this.spec.models) && this.spec.models.length) {
      source = this.spec.models;
    } else {
      source = [{
        id: "default",
        model: "default",
        displayName: "默认模型 (Auto)",
        provider: this.id,
        isDefault: true,
        defaultReasoningEffort: "",
        supportedReasoningEfforts: [],
      }];
    }
    return source.map((item) => ({ ...item, provider: this.id, profileId }));
  }

  #captureDiscoveredModels(sessionPayload) {
    if (!sessionPayload || typeof sessionPayload !== "object") return;
    let defaultEffort = "";
    let supportedEfforts = [];
    if (Array.isArray(sessionPayload.configOptions)) {
      const effortOpt = sessionPayload.configOptions.find(
        (opt) => opt?.category === "thought_level"
          || opt?.id === "reasoning_effort"
          || opt?.id === "thought_level",
      );
      if (Array.isArray(effortOpt?.options)) {
        defaultEffort = String(effortOpt.currentValue || "").trim();
        supportedEfforts = effortOpt.options
          .map((o) => String(o?.value || o?.id || "").trim())
          .filter(Boolean);
      }
    }

    const candidates = [];
    const avail = sessionPayload.models?.availableModels;
    if (Array.isArray(avail) && avail.length) {
      const currentId = String(sessionPayload.models?.currentModelId || "").trim();
      for (const m of avail) {
        const id = String(m?.modelId || m?.id || "").trim();
        if (!id) continue;
        candidates.push({
          id,
          model: id,
          displayName: String(m?.name || m?.displayName || id),
          provider: this.id,
          isDefault: currentId ? id === currentId : candidates.length === 0,
          defaultReasoningEffort: defaultEffort,
          supportedReasoningEfforts: [...supportedEfforts],
        });
      }
    } else if (Array.isArray(sessionPayload.configOptions)) {
      const modelOpt = sessionPayload.configOptions.find(
        (opt) => opt?.id === "model" || opt?.category === "model",
      );
      if (Array.isArray(modelOpt?.options)) {
        const currentVal = String(modelOpt.currentValue || "").trim();
        const flatOptions = [];
        for (const entry of modelOpt.options) {
          if (Array.isArray(entry?.options)) {
            const groupId = String(entry.group || "").trim();
            const groupLabel = String(entry.name || groupId).trim();
            for (const sub of entry.options) {
              flatOptions.push({ ...sub, _groupId: groupId, _groupLabel: groupLabel });
            }
          } else if (entry && typeof entry === "object") {
            flatOptions.push(entry);
          }
        }
        const seenNames = new Map();
        for (const opt of flatOptions) {
          const baseName = String(opt?.name || opt?.label || opt?.value || "").trim();
          if (baseName) seenNames.set(baseName, (seenNames.get(baseName) || 0) + 1);
        }
        for (const opt of flatOptions) {
          const id = String(opt?.value || opt?.id || "").trim();
          if (!id) continue;
          const baseName = String(opt?.name || opt?.label || id).trim();
          const duplicate = (seenNames.get(baseName) || 0) > 1;
          const suffix = duplicate && opt._groupId
            ? (opt._groupId.includes("account") ? " (账号)" : (opt._groupLabel ? ` (${opt._groupLabel})` : ""))
            : "";
          candidates.push({
            id,
            model: id,
            displayName: `${baseName}${suffix}`,
            provider: this.id,
            isDefault: currentVal ? id === currentVal : candidates.length === 0,
            defaultReasoningEffort: defaultEffort,
            supportedReasoningEfforts: [...supportedEfforts],
          });
        }
      }
    }
    if (candidates.length) {
      this.#discoveredModels = candidates;
    }
  }

  async #load() {
    if (!this.#loaded) {
      this.#loaded = (async () => {
        const raw = await readFile(this.threadsFile, "utf8").catch((error) => {
          if (error.code !== "ENOENT") throw error;
          return "";
        });
        if (!raw) return;
        const parsed = JSON.parse(raw);
        for (const thread of parsed?.threads || []) {
          if (thread?.rawId) this.#threads.set(thread.rawId, thread);
        }
      })();
    }
    await this.#loaded;
  }

  #save() {
    const json = JSON.stringify({ version: 1, threads: [...this.#threads.values()] });
    this.#writes = this.#writes.catch(() => {}).then(async () => {
      await mkdir(dirname(this.threadsFile), { recursive: true, mode: 0o700 });
      await writeFile(`${this.threadsFile}.tmp`, json, { mode: 0o600 });
      await rename(`${this.threadsFile}.tmp`, this.threadsFile);
    });
    return this.#writes;
  }

  async desktopActivity() {
    if (!this.#harnessActivity) return new Map();
    const observed = await this.#harnessActivity();
    return new Map([...observed].filter(([id]) => !this.#active.has(id)));
  }

  #summary(thread, includeTurns = false, desktop = null) {
    const { turns, requiresFreshSession, ...summary } = thread;
    return {
      ...summary,
      id: formatCompositeThreadId(this.id, "default", thread.rawId),
      provider: this.id,
      providerLabel: this.label,
      profileId: "default",
      profileLabel: this.label,
      title: displayThreadTitle(thread),
      live: this.#active.has(thread.rawId) || Boolean(desktop),
      ...(desktop && !this.#active.has(thread.rawId) ? { desktopLive: true } : {}),
      ...(["failed", "interrupted", "cancelled"].includes(turns?.at(-1)?.status)
        ? { lastTurnStatus: turns.at(-1).status } : {}),
      ...(includeTurns ? { turns } : {}),
    };
  }

  #emit(type, rawId, payload) {
    this.#onEvent({
      type,
      provider: this.id,
      profileId: "default",
      rawId,
      threadId: formatCompositeThreadId(this.id, "default", rawId),
      ...payload,
    });
  }

  #runtimeSessionIdFor(rawId) {
    return this.#runtimeSessionIds.get(rawId) || rawId;
  }

  #deepSeekBridge() {
    if (this.id !== "deepseek" || this.spec.customConfigured || this.spec.binaryName !== "dsh"
        || String(this.#env.DSH_BIN || "").trim()) return "";
    // Resolve a locally installed, account-scoped entry only. Never look
    // for executable bridges in the current project or a session directory.
    const folder = join(this.#dataDir, "deepseek-steer");
    const entry = join(folder, "bridge.mjs");
    try {
      return lstatSync(folder).isDirectory() && lstatSync(entry).isFile() ? entry : "";
    } catch { return ""; }
  }

  async #client(thread) {
    if (this.#closed) throw Object.assign(new Error("会话服务已关闭"), { status: 409 });
    const bridge = this.#deepSeekBridge();
    const settings = JSON.stringify([thread.model, thread.reasoningEffort, thread.permissionMode, bridge]);
    const previous = this.#clients.get(thread.rawId);
    if (previous?.settings === settings && previous.client.isConnected) return previous.client;
    if (previous) {
      this.#clients.delete(thread.rawId);
      this.#runtimeSessionIds.delete(thread.rawId);
      await previous.client.close().catch(() => {});
    }

    const profile = this.#profile();
    if (!profile.installed) {
      throw Object.assign(
        new Error(`未安装 ${this.label} CLI${this.spec.manualHint ? `，${this.spec.manualHint}` : ""}`),
        { status: 503, code: "cli_not_installed" },
      );
    }

    let launchExecutable = profile.executable;
    let launchArgs = Array.isArray(this.spec.acpArgs) ? [...this.spec.acpArgs] : ["--acp"];
    const launchEnv = { ...this.#childEnv() };
    if (bridge) {
      launchExecutable = process.execPath;
      launchArgs = [bridge, "--profile", "acp"];
      if (process.versions.electron) launchEnv.ELECTRON_RUN_AS_NODE = "1";
    } else if (this.id === "deepseek" && process.platform === "win32" && /(?:^|[\\/])dsh\.cmd$/i.test(launchExecutable)) {
      const appRoot = resolve(dirname(launchExecutable), "..", "..", "..", "..");
      const directExe = join(appRoot, "DeepSeek Harness.exe");
      const cliJs = join(appRoot, "resources", "app.asar", "dsh", "node_modules", "@deepseek-ai", "dsh-desktop-host", "lib", "cli.js");
      if (existsSync(directExe) && existsSync(cliJs)) {
        launchExecutable = directExe;
        launchArgs = ["--expose-internals", cliJs, ...launchArgs];
        launchEnv.ELECTRON_RUN_AS_NODE = "1";
      }
    }
    const client = new GenericAcpClient({
      executable: launchExecutable,
      args: launchArgs,
      cwd: thread.cwd,
      env: launchEnv,
      agentName: this.label,
      spawnImpl: this.#spawnImpl,
      authorize: (msg) => new Promise((done) => {
        const id = `operation-${randomUUID()}`;
        if (this.#clients.get(thread.rawId)?.client !== client) return done(false);
        this.#operations.set(id, { done, rawId: thread.rawId, client });
        this.#onServerRequest({
          id,
          rawId: id,
          provider: this.id,
          profileId: "default",
          method: "client/operation",
          kind: "acpPermission",
          threadId: formatCompositeThreadId(this.id, "default", thread.rawId),
          title: `${this.label} 请求运行命令`,
          command: JSON.stringify({
            command: msg.params.command,
            args: msg.params.args || [],
            env: msg.params.env || [],
            cwd: msg.params.cwd || thread.cwd,
          }),
          options: [
            { optionId: "allow", name: "允许一次", kind: "allow_once" },
            { optionId: "deny", name: "拒绝", kind: "reject_once" },
          ],
          availableDecisions: ["accept", "decline"],
        });
      }),
    });

    const isCurrent = () => !this.#closed && this.#clients.get(thread.rawId)?.client === client;
    client.on("sessionUpdate", (params) => { if (isCurrent()) this.#update(thread, params); });
    client.on("terminalOutput", ({ terminalId, command, output, exitStatus }) => {
      const active = this.#active.get(thread.rawId);
      if (!active?.promptSent || !isCurrent()) return;
      const id = `terminal-${terminalId}`;
      let item = active.turn.items.find((entry) => entry.id === id);
      if (!item) {
        item = { id, type: "commandExecution", command };
        active.turn.items.push(item);
      }
      item.aggregatedOutput = output;
      item.status = exitStatus ? (exitStatus.exitCode === 0 ? "completed" : "failed") : "inProgress";
      if (exitStatus) {
        item.exitCode = exitStatus.exitCode;
        this.#emit("item_completed", thread.rawId, { turnId: active.turn.id, item });
      }
    });
    client.on("serverRequest", (msg) => {
      if (!isCurrent()) return;
      const runtimeSid = this.#runtimeSessionIdFor(thread.rawId);
      if (msg.method === "session/request_permission") {
        const request = {
          ...normalizeAcpPermissionRequest(msg),
          provider: this.id,
          profileId: "default",
          title: msg.params?.toolCall?.title || `${this.label} 请求授权`,
          threadId: formatCompositeThreadId(this.id, "default", thread.rawId),
          sessionId: thread.rawId,
          runtimeSessionId: runtimeSid,
        };
        if (thread.permissionMode === "plan") {
          client.respond(msg.id, createAcpPermissionResponse(request, { decision: "decline" }));
        } else if (isBypassPermissionMode(thread.permissionMode)) {
          client.respond(msg.id, createAcpPermissionResponse(request, { decision: "acceptForSession" }));
        } else {
          this.#onServerRequest(request);
        }
      } else {
        void client.handleClientRequest(msg, thread, runtimeSid).catch(() => {});
      }
    });

    client.once("exit", () => {
      const current = this.#clients.get(thread.rawId);
      if (current?.client === client) {
        this.#clients.delete(thread.rawId);
        this.#runtimeSessionIds.delete(thread.rawId);
      }
      for (const [opId, op] of [...this.#operations.entries()]) {
        if (op?.client === client) {
          this.#operations.delete(opId);
          try { op.done(false); } catch {}
        }
      }
    });

    this.#clients.set(thread.rawId, { client, settings });
    return client;
  }

  #update(thread, params) {
    const incomingSid = String(params?.sessionId || "").trim();
    const expectedRuntimeSid = this.#runtimeSessionIdFor(thread.rawId);
    if (incomingSid && incomingSid !== thread.rawId && incomingSid !== expectedRuntimeSid) return;
    const active = this.#active.get(thread.rawId);
    if (!active?.promptSent) return;
    const update = params?.update || {};
    const type = update.sessionUpdate;
    active.seq += 1;

    if (type === "agent_message_chunk" || type === "agent_thought_chunk") {
      const thought = type === "agent_thought_chunk";
      const text = update.content?.text || "";
      active.phase = thought ? `${this.label} 思考中…` : `${this.label} 回复中…`;
      const id = `${active.turn.id}:${thought ? "thought" : "agent"}:${active.segment}`;
      let item = active.turn.items.find((entry) => entry.id === id);
      if (!item) {
        item = { id, type: thought ? "reasoning" : "agentMessage", text: "" };
        active.turn.items.push(item);
      }
      item.text += text;
      if (thought) active.thought += text;
      else active.text += text;
      this.#emit("stream_delta", thread.rawId, {
        turnId: active.turn.id,
        itemId: id,
        kind: thought ? "reasoning" : "text",
        delta: text,
      });
    } else if (type === "tool_call" || type === "tool_call_update") {
      if (type === "tool_call") {
        active.segment += 1;
        active.text = "";
        active.thought = "";
      }
      const id = String(update.toolCallId || update.id);
      let item = active.turn.items.find((entry) => entry.id === id);
      if (!item) {
        item = {
          id,
          type: "mcpToolCall",
          tool: update.title || update.kind || `${this.label} 工具`,
          server: this.id,
        };
        active.turn.items.push(item);
      } else if (update.title && (
        !item.tool
        || item.tool === `${this.label} 工具`
        || (String(update.title).length > String(item.tool).length && String(update.title).toLowerCase().includes(String(item.tool).toLowerCase()))
      )) {
        item.tool = update.title;
      }
      const incomingInput = extractAcpToolInput(update);
      if (incomingInput && !hasNonEmptyToolInput(item.arguments)) {
        item.arguments = incomingInput;
      }
      if (update.status) {
        item.status = update.status;
      } else if (type === "tool_call" && !item.status) {
        item.status = "in_progress";
      }
      if (update.content) item.result = { content: update.content };
      const stLower = String(update.status || "").toLowerCase();
      let emittedUpdate = update;
      if (/^(?:completed|done|success|failed|error|cancelled|canceled)$/.test(stLower)) {
        const stillRunning = [...active.turn.items].reverse().find((entry) =>
          entry.type === "mcpToolCall" && /^(?:in_?progress|running|pending)$/i.test(String(entry.status || "")),
        );
        active.phase = stillRunning
          ? (summarizeAcpToolPhase(stillRunning.tool, stillRunning.arguments) || stillRunning.tool)
          : `${this.label} 思考中…`;
      } else {
        const enrichedTitle = summarizeAcpToolPhase(update.title || item.tool, item.arguments, update.locations);
        active.phase = enrichedTitle || active.phase;
        if (enrichedTitle && enrichedTitle !== update.title) {
          emittedUpdate = { ...update, title: enrichedTitle };
        }
      }
      this.#emit("acp_tool_update", thread.rawId, { turnId: active.turn.id, update: emittedUpdate });
    } else if (type === "plan") {
      active.planEntries = Array.isArray(update.entries) ? update.entries : [];
      active.seq += 1;
      this.#emit("acp_plan_update", thread.rawId, { turnId: active.turn.id, entries: active.planEntries });
    }
  }

  async #configureSessionModel(client, sessionId, model, effort = "", strict = false) {
    const cleanModel = String(model || "").trim();
    if (cleanModel && cleanModel !== "default" && cleanModel !== "auto") {
      const ok = await client.request("session/set_config_option", {
        sessionId,
        configId: "model",
        value: cleanModel,
        _meta: null,
      }).then(() => true).catch(() => false);
      if (!ok) {
        await client.request("session/set_model", {
          sessionId,
          modelId: cleanModel,
        }).catch(() => { if (strict) throw new Error("执行端未接受指定模型"); });
      }
    }
    const cleanEffort = String(effort || "").trim().toLowerCase();
    if (cleanEffort) {
      const okEffort = await client.request("session/set_config_option", {
        sessionId,
        configId: "reasoning_effort",
        value: cleanEffort,
        _meta: null,
      }).then(() => true).catch(() => false);
      if (!okEffort) {
        await client.request("session/set_config_option", {
          sessionId,
          configId: "thought_level",
          value: cleanEffort,
          _meta: null,
        }).catch(() => { if (strict) throw new Error("执行端未接受思考强度"); });
      }
    }
  }

  async resolveThreadContext(profileId = "default", rawId = "") {
    this.#profile(profileId);
    await this.#load();
    const local = this.#threads.get(rawId);
    if (local?.cwd) return { cwd: local.cwd };
    if (this.id === "deepseek") {
      return findDeepSeekNativeSessionContext(rawId, { env: this.#env });
    }
    return null;
  }

  async setPermissionMode(profileId = "default", rawId = "", permissionMode = "workspace") {
    this.#profile(profileId);
    await this.#load();
    let thread = this.#threads.get(rawId);
    if (!thread && this.id === "deepseek") {
      const nativeThread = await readDeepSeekNativeSession(rawId, { env: this.#env }).catch(() => null);
      if (nativeThread) {
        thread = nativeThread;
        this.#threads.set(rawId, thread);
      }
    }
    if (thread) {
      thread.permissionMode = normalizePermissionMode(permissionMode);
      await this.#save();
    }
    return { ok: true };
  }

  async listThreads(profileId = "default", { limit = 300 } = {}) {
    this.#profile(profileId);
    await this.#load();
    const merged = new Map(this.#threads.entries());
    if (this.id === "deepseek") {
      const nativeList = await listDeepSeekNativeSessions({ env: this.#env, limit }).catch(() => []);
      for (const nt of nativeList) {
        const existing = merged.get(nt.rawId);
        if (!existing || Number(nt.updatedAt || 0) >= Number(existing.updatedAt || 0)) {
          merged.set(nt.rawId, existing
            ? {
                ...nt,
                model: existing.model || nt.model,
                reasoningEffort: existing.reasoningEffort || nt.reasoningEffort,
                permissionMode: existing.permissionMode || nt.permissionMode,
              }
            : nt);
        }
      }
    }
    const desktop = await this.desktopActivity();
    return [...merged.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit)
      .map((thread) => this.#summary(thread, false, desktop.get(thread.rawId)));
  }

  async readThread(profileId, rawId) {
    this.#profile(profileId);
    await this.#load();
    let thread = this.#threads.get(rawId);
    if (this.id === "deepseek" && !this.#active.has(rawId)) {
      const nativeThread = await readDeepSeekNativeSession(rawId, { env: this.#env }).catch(() => null);
      if (nativeThread && (!thread || Number(nativeThread.updatedAt || 0) >= Number(thread.updatedAt || 0))) {
        thread = thread
          ? {
              ...nativeThread,
              model: thread.model || nativeThread.model,
              reasoningEffort: thread.reasoningEffort || nativeThread.reasoningEffort,
              permissionMode: thread.permissionMode || nativeThread.permissionMode,
            }
          : nativeThread;
      }
    }
    if (!thread) throw Object.assign(new Error(`找不到 ${this.label} 会话`), { status: 404 });
    const activity = await this.getActivity(profileId, rawId);
    const summary = this.#summary(thread, true, activity.desktopLive);
    if (activity.desktopLive && summary.turns) {
      summary.turns = summary.turns.map((turn) => turn.id === activity.activity.turnId
        ? { ...turn, status: "inProgress", completedAt: null } : turn);
    }
    return {
      thread: summary,
      nextCursor: null,
      activity: activity.activity,
      activityCursor: activity.cursor,
      streaming: activity.streaming,
    };
  }

  async getActivity(profileId, rawId, { cursor = null } = {}) {
    this.#profile(profileId);
    const desktop = this.#harnessActivity && !this.#active.has(rawId)
      ? (await this.#harnessActivity()).get(rawId) : null;
    const active = this.#active.get(rawId);
    if (!active && desktop) {
      return {
        live: true, desktopLive: true, cursor: desktop.cursor, changed: cursor !== desktop.cursor,
        activity: { status: "running", phase: "DeepSeek Harness 桌面端执行中", turnId: desktop.turnId,
          startedAt: desktop.startedAt, updatedAt: desktop.updatedAt },
        streaming: null, nativeQueuedTurns: [],
      };
    }
    const next = active ? `${active.turn.id}:${active.seq}` : "idle";
    return {
      live: Boolean(active),
      cursor: next,
      changed: cursor !== next,
      activity: active
        ? {
            turnId: active.turn.id,
            status: "running",
            phase: active.phase,
            updatedAt: Math.floor(Date.now() / 1000),
            ...(Array.isArray(active.planEntries) && active.planEntries.length ? { plan: { entries: active.planEntries } } : {}),
          }
        : null,
      streaming: active ? { turnId: active.turn.id, text: active.text, thought: active.thought } : null,
      nativeQueuedTurns: [],
    };
  }

  async startThread({
    profileId = "default",
    cwd = resolveUserHome(this.#env),
    text = "",
    images = [],
    model = "",
    effort = "",
    permissionMode = "workspace",
    teamMode = false,
  } = {}) {
    this.#profile(profileId);
    await this.#load();
    const now = Math.floor(Date.now() / 1000);
    const defaultModel = this.spec.defaultModel || this.spec.models?.[0]?.id || "default";
    const thread = {
      rawId: `draft-${randomUUID()}`,
      cwd: resolve(cwd),
      model: model || defaultModel,
      reasoningEffort: effort || "",
      permissionMode: normalizePermissionMode(permissionMode),
      createdAt: now,
      updatedAt: now,
      preview: cleanPreviewText(text),
      firstUserText: text,
      turns: [],
    };
    const client = await this.#client(thread);
    this.#opening.add(client);
    try {
      const created = await client.newSession({ cwd: thread.cwd });
      this.#captureDiscoveredModels(created);
      if (!created?.sessionId) throw new Error(`${this.label} 未返回会话 ID`);
      const draft = thread.rawId;
      // Some ACP processes number sessions from 1 on every launch. Preserve
      // the first history and keep the new runtime ID local to this client.
      if (this.#threads.has(created.sessionId) || this.#clients.has(created.sessionId)) {
        thread.rawId = "local-" + randomUUID();
        thread.requiresFreshSession = true;
      } else {
        thread.rawId = created.sessionId;
      }
      this.#clients.set(thread.rawId, this.#clients.get(draft));
      this.#clients.delete(draft);
      this.#runtimeSessionIds.set(thread.rawId, created.sessionId);
      await this.#configureSessionModel(client, created.sessionId, thread.model, thread.reasoningEffort, teamMode);
      this.#threads.set(thread.rawId, thread);
      await this.#save();
      const sent = (text.trim() || images.length)
        ? await this.sendTurn({ profileId, rawId: thread.rawId, text, images, teamMode })
        : { turn: null };
      return { thread: this.#summary(thread), turn: sent.turn, ...(teamMode ? {teamSettingsConfirmed:true} : {}) };
    } catch (error) {
      await client.close().catch(() => {});
      this.#clients.delete(thread.rawId);
      this.#runtimeSessionIds.delete(thread.rawId);
      throw error;
    } finally {
      this.#opening.delete(client);
    }
  }

  // The regular ACP prompt remains open. Only the opt-in Harness extension
  // may steer the live engine, on its existing process and runtime session.
  async #steerDeepSeek(rawId, expectedTurnId, text, images) {
    const active = this.#active.get(rawId);
    if (!active || active.interrupted || active.turn.status !== "inProgress"
        || (expectedTurnId && expectedTurnId !== active.turn.id)) throw staleDeepSeekTurn();
    const { client, sessionId } = active.steerTarget || {};
    if (!active.promptSent || !client || !client.isConnected || this.#closed
        || this.#clients.get(rawId)?.client !== client
        || this.#runtimeSessionIdFor(rawId) !== sessionId) throw deepSeekSteerUnavailable();

    const turnId = active.turn.id;
    const requestId = randomUUID();
    const prompt = promptBlocks(this.label, text, images);
    const position = active.turn.items.length;
    let ack;
    try {
      ack = await client.request("_cantor/steer", { sessionId, turnId, requestId, prompt }, 12_000);
    } catch (error) {
      if (error?.code === -32601) throw deepSeekSteerUnavailable();
      if (error?.code === -32602) {
        if (error.message === "cantor_steer_stale") throw staleDeepSeekTurn();
        if (error.message === "cantor_steer_unavailable") throw deepSeekSteerUnavailable();
        if (error.message === "cantor_steer_invalid") {
          throw Object.assign(new Error("DeepSeek 无法接受这条引导，请检查内容和附件"), {
            status: 400, code: "deepseek_steer_invalid",
          });
        }
      }
      throw unconfirmedDeepSeekSteer();
    }
    if (ack?.steered !== true || ack.sessionId !== sessionId || ack.turnId !== turnId
        || ack.requestId !== requestId) throw unconfirmedDeepSeekSteer();

    // Receipt belongs to the original turn even if a terminal update raced
    // its delivery. Do not restore the running state or restart the prompt.
    const item = userMessage(requestId, text, images);
    active.turn.items.splice(position, 0, item);
    active.segment++;
    active.seq++;
    const thread = this.#threads.get(rawId);
    if (thread?.turns?.at(-1) === active.turn) {
      thread.updatedAt = Math.floor(Date.now() / 1000);
      thread.preview = cleanPreviewText(text);
    }
    if (this.#active.get(rawId) === active && active.turn.status === "inProgress") {
      this.#emit("item_completed", rawId, { turnId, item });
    }
    // A local write failure cannot undo the accepted input or warrant a retry.
    const persisted = await this.#save().then(() => true, () => false);
    return {
      steered: true, ...(persisted ? {} : { historySyncFailed: true }),
      turn: { id: turnId, status: active.turn.status, startedAt: active.turn.startedAt },
    };
  }

  async sendTurn({
    profileId = "default",
    rawId,
    text = "",
    images = [],
    model = "",
    effort = "",
    permissionMode = "",
    steer = false,
    expectedTurnId = "",
    teamMode = false,
  } = {}) {
    this.#profile(profileId);
    await this.#load();
    if (this.#harnessActivity && !this.#active.has(rawId) && (await this.#harnessActivity()).has(rawId)) {
      throw Object.assign(new Error("DeepSeek Harness 桌面端正在运行，请等待完成"), {
        status: 409, code: "desktop_session_busy",
      });
    }
    if (steer && this.id === "deepseek") return this.#steerDeepSeek(rawId, expectedTurnId, text, images);
    if (this.#active.has(rawId)) {
      throw Object.assign(new Error(`${this.label} 会话正在运行，请加入排队`), { status: 409, code: "thread_busy" });
    }
    let thread = this.#threads.get(rawId);
    if (!thread && this.id === "deepseek") {
      const nativeThread = await readDeepSeekNativeSession(rawId, { env: this.#env }).catch(() => null);
      if (nativeThread) {
        thread = this.#threads.get(rawId) || nativeThread;
        this.#threads.set(rawId, thread);
      }
    }
    if (this.#active.has(rawId)) {
      throw Object.assign(new Error(`${this.label} 会话正在运行，请加入排队`), { status: 409, code: "thread_busy" });
    }
    if (!thread) throw Object.assign(new Error(`找不到 ${this.label} 会话`), { status: 404 });

    thread.model = model || thread.model;
    thread.reasoningEffort = effort || thread.reasoningEffort;
    thread.permissionMode = normalizePermissionMode(permissionMode || thread.permissionMode);

    const turn = {
      id: `${this.id}-turn-${randomUUID()}`,
      status: "inProgress",
      startedAt: Math.floor(Date.now() / 1000),
      model: thread.model,
      effort: thread.reasoningEffort,
      items: [userMessage(randomUUID(), text, images)],
    };
    const active = { turn, text: "", thought: "", phase: `${this.label} 执行中`, seq: 0, segment: 0, planEntries: [] };
    this.#active.set(rawId, active);

    let client;
    let sessionIdToPrompt = rawId;
    let usedFreshFallback = false;
    try {
      client = await this.#client(thread);
      await client.ensureReady();
      const resumeSupported = Boolean(client.initializeResult?.agentCapabilities?.sessionCapabilities?.resume);
      const loadSupported = client.initializeResult?.agentCapabilities?.loadSession !== false;
      const existingRuntime = this.#runtimeSessionIds.get(rawId);
      if (existingRuntime) {
        sessionIdToPrompt = existingRuntime;
      } else if (thread.requiresFreshSession) {
        const fresh = await client.newSession({ cwd: thread.cwd });
        if (!fresh?.sessionId) throw new Error(`${this.label} 未返回会话 ID`);
        this.#runtimeSessionIds.set(rawId, fresh.sessionId);
        sessionIdToPrompt = fresh.sessionId;
        usedFreshFallback = true;
      } else if (resumeSupported) {
        try {
          const resumed = await client.request("session/resume", {
            sessionId: rawId,
            cwd: thread.cwd,
            mcpServers: [],
          }, 60_000);
          this.#captureDiscoveredModels(resumed);
          this.#runtimeSessionIds.set(rawId, rawId);
          sessionIdToPrompt = rawId;
        } catch {
          const fresh = await client.newSession({ cwd: thread.cwd });
          this.#captureDiscoveredModels(fresh);
          if (!fresh?.sessionId) throw new Error(`${this.label} 无法恢复或新建会话`);
          this.#runtimeSessionIds.set(rawId, fresh.sessionId);
          sessionIdToPrompt = fresh.sessionId;
          usedFreshFallback = true;
        }
      } else if (loadSupported) {
        try {
          const loaded = await client.ensureSessionLoaded(rawId, { cwd: thread.cwd });
          this.#captureDiscoveredModels(loaded);
          this.#runtimeSessionIds.set(rawId, rawId);
          sessionIdToPrompt = rawId;
        } catch (loadErr) {
          if (!isSessionLoadUnsupportedError(loadErr)) throw loadErr;
          const fresh = await client.newSession({ cwd: thread.cwd });
          this.#captureDiscoveredModels(fresh);
          if (!fresh?.sessionId) throw loadErr;
          this.#runtimeSessionIds.set(rawId, fresh.sessionId);
          sessionIdToPrompt = fresh.sessionId;
          usedFreshFallback = true;
        }
      } else {
        const fresh = await client.newSession({ cwd: thread.cwd });
        this.#captureDiscoveredModels(fresh);
        if (!fresh?.sessionId) throw new Error(`${this.label} 未返回会话 ID`);
        this.#runtimeSessionIds.set(rawId, fresh.sessionId);
        sessionIdToPrompt = fresh.sessionId;
        usedFreshFallback = true;
      }

      await this.#configureSessionModel(client, sessionIdToPrompt, thread.model, thread.reasoningEffort, teamMode);

      const promptText = usedFreshFallback && thread.turns.length > 0
        ? buildResumeContextPrompt(thread, text)
        : String(text);
      const prompt = promptBlocks(this.label, promptText, images);

      if (active.interrupted || this.#closed) {
        throw Object.assign(new Error("已取消尚未提交的指令"), { status: 409, code: "turn_cancelled" });
      }
      thread.turns.push(turn);
      thread.updatedAt = turn.startedAt;
      thread.preview = cleanPreviewText(text);
      await this.#save();

      this.#emit("turn_started", rawId, { turn, model: thread.model, effort: thread.reasoningEffort });
      const finish = async (error, response) => {
        turn.status = active.interrupted || response?.stopReason === "cancelled"
          ? "interrupted"
          : error ? "failed" : "completed";
        turn.completedAt = Math.floor(Date.now() / 1000);
        if (error && turn.status === "failed") turn.error = { message: error.message };
        thread.updatedAt = turn.completedAt;
        await this.#save();
        if (this.#active.get(rawId) !== active) return;
        this.#active.delete(rawId);
        this.#emit("turn_completed", rawId, {
          turnId: turn.id,
          status: turn.status,
          lastAgentMessage: active.text,
          error: turn.error || null,
        });
      };

      if (active.interrupted || this.#closed) {
        await finish(null, { stopReason: "cancelled" });
        return { thread: this.#summary(thread), turn: { id: turn.id, status: "interrupted", startedAt: turn.startedAt } };
      }
      active.promptSent = true;
      if (this.id === "deepseek" && client.initializeResult?.agentCapabilities?._meta?.cantorSteer === true) {
        active.steerTarget = { client, sessionId: sessionIdToPrompt };
      }
      void client.sendPrompt(sessionIdToPrompt, prompt, active.steerTarget ? { cantorTurnId: turn.id } : {})
        .then((response) => finish(null, response), (error) => finish(error))
        .catch((error) => {
          if (this.#active.get(rawId) !== active) return;
          this.#active.delete(rawId);
          this.#emit("turn_completed", rawId, { turnId: turn.id, status: "failed", error: { message: error.message } });
        });

      return { thread: this.#summary(thread), turn: { id: turn.id, status: "inProgress", startedAt: turn.startedAt } };
    } catch (error) {
      if (this.#active.get(rawId) === active) this.#active.delete(rawId);
      if (thread.turns.at(-1) === turn && !active.promptSent && turn.status === "inProgress") {
        thread.turns.pop();
      }
      throw error;
    }
  }

  respondServerRequest(profileId, request, input) {
    this.#profile(profileId);
    if (request.method === "client/operation") {
      const pending = this.#operations.get(request.rawId);
      if (!pending) throw new Error(`${this.label} 命令审批已过期`);
      this.#operations.delete(request.rawId);
      pending.done(input.optionId === "allow" || ["accept", "acceptForSession", "approved"].includes(input.decision));
    } else {
      const client = this.#clients.get(request.sessionId)?.client;
      if (!client) throw new Error(`${this.label} 客户端已断开`);
      client.respond(request.rawId, createAcpPermissionResponse(request, input));
    }
    return { ok: true };
  }

  async interrupt({ rawId } = {}) {
    const active = this.#active.get(rawId);
    if (!active) return { ok: true, alreadyIdle: true };
    active.interrupted = true;
    for (const [id, pending] of this.#operations) {
      if (pending.rawId === rawId) {
        pending.done(false);
        this.#operations.delete(id);
      }
    }
    const targetSessionId = this.#runtimeSessionIdFor(rawId);
    if (active.promptSent) await this.#clients.get(rawId)?.client.cancel(targetSessionId);
    return { ok: true, turnId: active.turn.id };
  }

  async probeProfile(profileId = "default") {
    this.#profile(profileId);
    const thread = {
      rawId: "probe",
      cwd: resolveUserHome(this.#env),
      model: this.spec.defaultModel || "default",
      reasoningEffort: "",
      permissionMode: "safe",
    };
    const started = Date.now();
    const client = await this.#client(thread);
    try {
      await client.ensureReady();
      const agentInfo = client.initializeResult?.agentInfo || null;
      return {
        ok: true,
        latencyMs: Date.now() - started,
        agentInfo,
        ...(this.id === "deepseek" ? { nativeSteer: client.initializeResult?.agentCapabilities?._meta?.cantorSteer === true } : {}),
        note: "ACP 协议可连接；账号可用性以实际任务为准",
      };
    } finally {
      await client.close().catch(() => {});
      this.#clients.delete("probe");
    }
  }

  async startProfileLogin(profileId = "default", {
    mode = "embedded",
    createLoginTerminal = null,
  } = {}) {
    const profile = this.#profile(profileId);
    if (!profile.installed || !profile.executable) {
      throw Object.assign(
        new Error(`未安装 ${this.label} CLI${this.spec.manualHint ? `，${this.spec.manualHint}` : ""}`),
        { status: 503, code: "cli_not_installed" },
      );
    }
    const loginArgs = Array.isArray(this.spec.loginArgs) ? [...this.spec.loginArgs] : [];
    const cmdText = [this.spec.binaryName || this.id, ...loginArgs].join(" ").trim();
    if (typeof createLoginTerminal === "function" && mode !== "terminal") {
      const session = await createLoginTerminal({
        command: profile.executable,
        args: loginArgs,
        cwd: resolveUserHome(this.#env),
        title: `登录 ${this.label}`,
        meta: { provider: this.id, profileId },
      });
      return {
        ok: true,
        provider: this.id,
        profileId,
        mode: "embedded",
        terminalSessionId: session.id,
        loginCommand: cmdText,
      };
    }
    return {
      ok: true,
      provider: this.id,
      profileId,
      mode: "terminal",
      openedTerminal: false,
      loginCommand: cmdText,
    };
  }

  async closeThreadClient(rawId) {
    const entry = this.#clients.get(rawId);
    if (!entry) return;
    this.#clients.delete(rawId);
    this.#runtimeSessionIds.delete(rawId);
    await entry.client.close().catch(() => {});
  }

  async recycleIdleClients() {
    for (const [rawId, entry] of [...this.#clients.entries()]) {
      if (this.#active.has(rawId) || this.#opening.has(entry.client) || this.#clients.get(rawId) !== entry) continue;
      this.#clients.delete(rawId);
      this.#runtimeSessionIds.delete(rawId);
      await entry.client.close().catch(() => {});
    }
  }

  async close() {
    this.#closed = true;
    for (const pending of this.#operations.values()) pending.done(false);
    this.#operations.clear();
    const entries = [...this.#clients.values()];
    this.#clients.clear();
    this.#runtimeSessionIds.clear();
    await Promise.all(entries.map(({ client }) => client.close().catch(() => {})));
    await this.#writes.catch(() => {});
  }
}
