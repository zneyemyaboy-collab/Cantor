import { execFile } from "node:child_process";
import { mkdtemp, readFile, unlink, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
const plugin = new URL("./deepseek-balance-plugin.mjs", import.meta.url);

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

// Run the desktop's existing usage plugin under its own ACP profile with empty
// stdin. No chat, settings changes or network requests from the web client.
export async function readHarnessBalance(profile, env, home) {
  if (!supportsHarnessBalance(profile, env)) return null;
  const root = join(env.LOCALAPPDATA, "Programs", "DeepSeek Harness");
  const cli = join(root, "resources", "app.asar", "dsh", "node_modules", "@deepseek-ai", "dsh-desktop-host", "lib", "cli.js");
  const manifest = join(home, "profiles", "desktop", "node_modules", "@linxin666", "dsh-usage", "package.json");
  const pkg = JSON.parse(await readFile(manifest, "utf8"));
  if (pkg.name !== "@linxin666/dsh-usage" || pkg.version !== "0.4.16") return null;

  const dir = await mkdtemp(join(tmpdir(), "cantor-quota-"));
  const patch = join(dir, "read.yml");
  try {
    const entries = [{ insert: [{ id: "cantor-balance", name: plugin.href, inject: ["acpAppStartup"] }] }];
    await writeFile(patch, JSON.stringify(entries), { mode: 0o600, flag: "wx" });
    const job = execute(join(root, "DeepSeek Harness.exe"),
      ["--expose-internals", cli, "--profile", "acp", "--patch", patch], {
        cwd: dir, windowsHide: true, timeout: 16000, maxBuffer: 65536,
        env: { ...env, DSH_HOME: home, ELECTRON_RUN_AS_NODE: "1", DSH_TELEMETRY_DISABLED: "1" },
      });
    job.child.stdin?.end();
    const { stdout } = await job;
    return parseBalanceReply(stdout);
  } finally {
    await unlink(patch).catch(() => {});
    await rmdir(dir).catch(() => {});
  }
}
