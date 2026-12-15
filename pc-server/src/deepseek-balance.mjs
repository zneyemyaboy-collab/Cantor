import { spawn } from "node:child_process";
import { mkdtemp, readFile, unlink, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const plugin = new URL("./deepseek-balance-plugin.mjs", import.meta.url);

// Scope the worker and the last known balance to the very same profile.
export function balanceProfileKey(profile) {
  const account = profile?.account;
  return JSON.stringify([profile?.id, profile?.executable, profile?.identityLabel, account?.label,
    account?.authFingerprint, account?.accountId, account?.email, account?.workspaceId,
    Boolean(profile?.installed), Boolean(profile?.customConfigured), Boolean(profile?.health?.disabled)]);
}

export function supportsHarnessBalance(profile, env) {
  if (process.platform !== "win32" || !env.LOCALAPPDATA || !profile?.installed ||
      profile.health?.disabled || profile.id !== "default" || profile.customConfigured) return false;
  const expected = join(env.LOCALAPPDATA, "Programs", "DeepSeek Harness", "resources", "runtime", "cli", "bin", "dsh.cmd");
  return resolve(profile.executable || "").toLowerCase() === expected.toLowerCase();
}

export function parseBalanceReply(output) {
  const matches = String(output).split(/\r?\n/).filter(line => line.startsWith("CANTOR_BALANCE "));
  if (matches.length !== 1) return null;
  const match = /^CANTOR_BALANCE (CNY|USD) (-?\d{1,12}(?:\.\d{1,12})?) (\d{13})$/.exec(matches[0]);
  return match ? { currency: match[1], totalBalance: match[2], updatedAt: Number(match[3]) } : null;
}

// Start an isolated ACP host on demand. Its stdin never receives a chat
// request. Only the existing usage plugin can query the DeepSeek API.
async function launch(profile, env, home) {
  if (!supportsHarnessBalance(profile, env)) return null;
  const root = join(env.LOCALAPPDATA, "Programs", "DeepSeek Harness");
  const cli = join(root, "resources", "app.asar", "dsh", "node_modules", "@deepseek-ai", "dsh-desktop-host", "lib", "cli.js");
  const manifest = join(home, "profiles", "desktop", "node_modules", "@linxin666", "dsh-usage", "package.json");
  const pkg = JSON.parse(await readFile(manifest, "utf8"));
  if (pkg.name !== "@linxin666/dsh-usage" || pkg.version !== "0.4.16") return null;

  const dir = await mkdtemp(join(tmpdir(), "cantor-quota-"));
  const patch = join(dir, "read.yml");
  const cleanup = async () => {
    await unlink(patch).catch(() => {});
    await rmdir(dir).catch(() => {});
  };
  try {
    const entries = [{ insert: [{ id: "cantor-balance", name: plugin.href, inject: ["acpAppStartup"] }] }];
    await writeFile(patch, JSON.stringify(entries), { mode: 0o600, flag: "wx" });
    const child = spawn(join(root, "DeepSeek Harness.exe"),
      ["--expose-internals", cli, "--profile", "acp", "--patch", patch], {
        cwd: dir, windowsHide: true, stdio: ["pipe", "ignore", "ignore", "ipc"],
        env: { ...env, DSH_HOME: home, ELECTRON_RUN_AS_NODE: "1", DSH_TELEMETRY_DISABLED: "1" },
      });
    child.once("exit", cleanup);
    child.once("error", () => { if (!child.pid) void cleanup(); });
    return child;
  } catch {
    await cleanup();
    return null;
  }
}

// Coalesce only concurrent reads. Reuse the host, never the previous reply.
// A stopped/timed-out worker can neither complete a new request nor keep the
// control service alive after shutdown.
export function createHarnessReader({ start = launch, timeoutMs = 24_000, idleMs = 45_000 } = {}) {
  let worker = null;
  let seq = 0;

  function stop(w) {
    if (!w || w.closed) return;
    w.closed = true;
    if (worker === w) worker = null;
    clearTimeout(w.idle);
    finish(w, null);
    if (w.child) {
      w.child.ref();
      w.child.stdin?.end();
      if (w.child.connected) w.child.disconnect();
      if (w.child.exitCode === null) {
        const timer = setTimeout(() => { if (w.child.exitCode === null) w.child.kill(); }, 1500);
        timer.unref();
      }
    }
  }

  function finish(w, value) {
    const pending = w.pending;
    if (!pending) return;
    clearTimeout(pending.deadline);
    w.pending = null;
    pending.resolve(value);
    if (!w.closed) {
      w.idle = setTimeout(() => stop(w), idleMs);
      w.idle.unref();
      w.child.unref();
      w.child.channel?.unref();
      w.child.stdin?.unref?.();
    }
  }

  function send(w) {
    if (!w.ready || !w.pending || w.pending.sent || w.closed) return;
    w.pending.sent = true;
    try {
      w.child.send({ type: "cantor:balance", id: w.pending.id }, error => { if (error) stop(w); });
    } catch { stop(w); }
  }

  async function boot(w, profile, env, home) {
    try {
      const child = await start(profile, env, home);
      if (!child) return stop(w);
      child.once("error", () => stop(w));
      child.once("exit", () => stop(w));
      child.once("disconnect", () => stop(w));
      child.stdin?.on("error", () => stop(w));
      if (w.closed) { child.kill(); return; }
      w.child = child;
      child.on("message", msg => {
        if (msg?.type === "cantor:balance-ready") {
          w.ready = true;
          send(w);
        } else if (msg?.type === "cantor:balance-result" && w.pending?.sent && msg.id === w.pending.id) {
          const result = parseBalanceReply(msg.line);
          if (result) finish(w, result);
          else stop(w);
        }
      });
    } catch { stop(w); }
  }

  function read(profile, env, home) {
    const key = JSON.stringify([home, balanceProfileKey(profile)]);
    if (worker && worker.key !== key) stop(worker);
    if (worker?.pending) return worker.pending.promise;
    const w = worker ??= { key };
    clearTimeout(w.idle);
    const { promise, resolve } = Promise.withResolvers();
    w.pending = { id: ++seq, promise, resolve, deadline: setTimeout(() => stop(w), timeoutMs) };
    if (!w.child) void boot(w, profile, env, home);
    else send(w);
    return promise;
  }
  read.close = () => stop(worker);
  return read;
}

export const readHarnessBalance = createHarnessReader();
