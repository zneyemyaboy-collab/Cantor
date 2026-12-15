// A read-only local app for an in-place upgrade. The old Cantor process
// owns this registration. A new host can read the balance natively.
import { createServer } from "node:http";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { once } from "node:events";

export const APP_ID = "cantor-harness-balance";

function send(res, status, data) {
  res.writeHead(status, {
    "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(data));
}

// Only the curated official-provider fields may leave the extension.
// Neither client-supplied profiles nor paths enter the Harness process.
export async function serveBalance({ appsDir, instanceId, read, now = Date.now }) {
  if (!instanceId || !appsDir || typeof read !== "function") throw new Error("Missing local app configuration");
  let pending = null;
  let last = null;
  async function load(ifStale) {
    if (pending) return pending;
    if (ifStale && last && now() - last.updatedAt * 1000 < 60_000) return last;
    const job = Promise.resolve().then(read).then(q => {
      const credits = q?.credits;
      const updatedAt = credits?.updatedAt;
      if (q?.source !== "dsh-usage" || q.provider !== "deepseek" || q.profileId !== "default" ||
          !q.balanceRefreshed || q.stale || !Number.isSafeInteger(updatedAt) ||
          Math.abs(now() - updatedAt * 1000) > 60_000 ||
          !["CNY", "USD"].includes(credits.currency) || !/^-?\d{1,12}\.\d{2}$/.test(credits.totalBalance)) {
        return null;
      }
      last = { currency: credits.currency, totalBalance: credits.totalBalance, updatedAt };
      return last;
    }).finally(() => { pending = null; });
    pending = job;
    return pending;
  }
  const server = createServer(async (req, res) => {
    try {
      if (req.headers["x-ac-proxied-app"] !== APP_ID) return send(res, 403, { ok: false });
      if (req.method === "GET" && req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
        res.end("请在 Cantor 的「额度与余额」面板中查看 DeepSeek 余额。");
        return;
      }
      if (req.method !== "POST" || req.url !== "/api/balance") return send(res, 404, { ok: false });
      if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) return send(res, 415, { ok: false });
      let text = "";
      for await (const chunk of req) {
        text += chunk;
        if (text.length > 1024) return send(res, 413, { ok: false });
      }
      let body;
      try { body = JSON.parse(text); } catch { return send(res, 400, { ok: false }); }
      if (body?.instanceId !== instanceId || typeof body.ifStale !== "boolean") return send(res, 400, { ok: false });
      const balance = await load(body.ifStale);
      if (!balance) return send(res, 200, { ok: false, instanceId });
      send(res, 200, { ok: true, instanceId, ...balance });
    } catch {
      if (!res.headersSent) send(res, 500, { ok: false });
    }
  });
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const record = JSON.stringify({
    id: APP_ID, name: "DeepSeek 余额", description: "仅供当前电脑的额度面板查询，后台更新后自动退出。",
    enabledInstanceIds: [instanceId], origin,
  });
  const path = join(appsDir, APP_ID + ".json");
  try {
    await mkdir(appsDir, { recursive: true });
    await writeFile(path, record, { flag: "wx", mode: 0o600 });
  } catch (error) {
    server.close();
    throw error;
  }
  return {
    origin,
    async close() {
      if (await readFile(path, "utf8").catch(() => "") === record) await unlink(path);
      server.close();
      server.closeAllConnections();
    },
  };
}
