// Read-only compatibility path while an older desktop server is busy.
// The regular server supplies the same activity snapshot after an upgrade.
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const SESSION_APP = "cantor-session-state";

export async function serveSessionState({ appsDir, instanceId, activity, workspaces = [] }) {
  if (!appsDir || !instanceId || typeof activity !== "function") throw new Error("Missing host binding");
  const server = createServer(async (req, res) => {
    const send = (status, data = { ok: false }) => {
      res.writeHead(status, { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8",
        "X-Content-Type-Options": "nosniff" });
      res.end(JSON.stringify(data));
    };
    try {
      if (req.headers["x-ac-proxied-app"] !== SESSION_APP) return send(403);
      if (req.method === "GET" && req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("请在 Cantor 会话列表查看桌面任务状态。");
      }
      if (req.method !== "POST" || req.url !== "/api/status") return send(404);
      if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) return send(415);
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 1024) return send(413);
      }
      let body;
      try { body = JSON.parse(raw); } catch { return send(400); }
      if (body?.instanceId !== instanceId) return send(403);
      // No arbitrary file names, session content, profile keys, or commands.
      const active = Array.from(await activity(), ([id, item]) => ({
        id: "deepseek:default:" + id, turnId: item.turnId, cursor: item.cursor,
        startedAt: item.startedAt, updatedAt: item.updatedAt,
      }));
      send(200, { ok: true, instanceId, active, workspaces });
    } catch {
      if (!res.headersSent) send(500);
    }
  });
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const path = join(appsDir, SESSION_APP + ".json");
  const record = JSON.stringify({
    id: SESSION_APP, name: "桌面会话状态", description: "只读同步桌面运行状态和已迁移的工作区。后台更新后自动退出。",
    enabledInstanceIds: [instanceId], origin,
  });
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
