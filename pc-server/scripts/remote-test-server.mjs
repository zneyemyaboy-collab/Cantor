// Local-only test fixture. No personal profiles, tunnels, telemetry or model traffic.
import { mkdir, mkdtemp, access, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createAgentControlServer } from "../src/server.mjs";
import { CodexProvider } from "../src/providers/codex-provider.mjs";

const mock = fileURLToPath(new URL("../tests/helpers/mock-codex-cli.mjs", import.meta.url));
await access(mock);
export const root = await mkdtemp(join(tmpdir(), "cantor-latency-"));
export const dataDir = join(root, "data");
const home = join(root, "mock-home");
await Promise.all([mkdir(home), mkdir(dataDir)]);
const env = {
  HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root, PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot, TEMP: root, TMP: root, CODEX_BIN: mock,
  AGENT_CONTROL_CODEX_HOMES: JSON.stringify([{ id: "default", home }]),
  AGENT_CONTROL_AUTO_INSTALL_CLI: "0", AGENT_CONTROL_DISABLE_AUTOMATIONS: "1",
  AGENT_CONTROL_DISABLE_SEARCH_INDEX: "1", AGENT_CONTROL_BG_HARVEST_AI: "0",
};
export const srv = await createAgentControlServer({ host: "127.0.0.1", port: 0, dataDir, env,
  disableRelay: true, disableTunnel: true, disableUpdateCheck: true, disableTelemetry: true,
  providers: [new CodexProvider({ env, dataDir })] });
export const stats = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  const pct = (p) => +sorted[Math.ceil(sorted.length * p) - 1]?.toFixed(3);
  return { count: list.length, p50: pct(.50), p95: pct(.95), p99: pct(.99), max: pct(1) };
};
export const request = async (path, body) => {
  const response = await fetch(srv.url + path, { signal: AbortSignal.timeout(15_000), ...(body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : {}) });
  const res = await response.json();
  if (!response.ok) throw new Error(path + " " + response.status + " " + res.error?.code);
  return res;
};
export async function cleanup() {
  await srv.close();
  await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
}
