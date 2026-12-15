import { registerHooks, stripTypeScriptTypes } from "node:module";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { homedir } from "node:os";

export const name = "cantor-balance";
export const inject = ["agents", "llm", "credentials", "settings"];

// The installed dsh-usage package exports its host service as TypeScript.
// Scope its loader to this service inside the short-lived Harness process.
async function loadUsage() {
  const root = pathToFileURL(join(process.env.DSH_HOME || join(homedir(), ".dsh"), "profiles", "desktop",
    "node_modules", "@linxin666", "dsh-usage", "src") + "/").href;
  const host = join(dirname(process.execPath), "resources", "app.asar", "dsh", "node_modules", "@deepseek-ai");
  const hooks = registerHooks({
    resolve(id, context, next) {
      if (context.parentURL?.startsWith(root) && id === "@deepseek-ai/dsh-credentials") {
        return { shortCircuit: true, url: pathToFileURL(join(host, "dsh-credentials", "lib", "index.js")).href };
      }
      return next(id, context);
    },
    load(url, context, next) {
      if (!url.startsWith(root) || !url.endsWith(".ts")) return next(url, context);
      const source = stripTypeScriptTypes(readFileSync(new URL(url), "utf8"), { mode: "strip" });
      return { shortCircuit: true, format: "module", source };
    }
  });
  try { return await import(root + "host/usage-service.ts"); }
  finally { hooks.deregister(); }
}

export async function apply(ctx) {
  try {
    const { UsageService } = await loadUsage();
    const providers = ctx.llm.listProviders().filter(p => p.id === "deepseek-official");
    if (providers.length !== 1) return;
    const llm = { listProviders: () => providers, listConfigurableProviders: () => [] };
    const view = { get: (key) => key === "llm" ? llm : ctx.get(key) };
    // Use only the plugin's one-shot API. No start(), periodic polling, ledger or snapshot writes.
    const usage = new UsageService(view, { pollIntervalSec: 60, retainDays: 180 });
    await usage.refresh();
    const row = usage.overview().providers.find(p => p.provider === "deepseek-official");
    if (!row?.balance || row.error || !row.balanceSupported) return;
    const { currency, totalBalance, updatedAt } = row.balance;
    if (!/^(CNY|USD)$/.test(currency) || !/^-?\d+(?:\.\d+)?$/.test(String(totalBalance))) return;
    if (!Number.isSafeInteger(updatedAt)) return;
    process.stdout.write(`CANTOR_BALANCE ${currency} ${totalBalance} ${updatedAt}\n`);
  } catch {
    // Do not relay exception text, provider configuration or other host data.
  }
}
