import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { dirname, join } from "node:path";
import { dotTrust } from "./dot-trust.mjs";
import { mkdir, writeFile, readFile, unlink } from "node:fs/promises";
import { newDotSession } from "./dot-session.mjs";

export const extensionOrigin = "chrome-extension://lagfojfbncdailbficnmgamkodcpmdjl/";

// Native Messaging framing. Chrome may split or combine messages on either pipe.
export function frame(object) {
  const bytes = Buffer.from(JSON.stringify(object));
  if (!bytes.length || bytes.length > 512000) throw new Error("Invalid native frame");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(bytes.length);
  return Buffer.concat([header, bytes]);
}
export function nativeReader(receive) {
  let buffer = Buffer.alloc(0);
  return part => {
    buffer = Buffer.concat([buffer, part]);
    while (buffer.length >= 4) {
      const size = buffer.readUInt32LE();
      if (!size || size > 512000) throw new Error("Invalid native frame size");
      if (buffer.length < size + 4) return;
      const value = JSON.parse(buffer.subarray(4, 4 + size).toString("utf8"));
      buffer = buffer.subarray(4 + size);
      receive(value);
    }
  };
}

// Recover only this component's own stale marker after an ungraceful browser exit.
// No process scans, no assuming a previous binding, and no requests to arbitrary URLs.
async function register(file, value) {
  const write = () => writeFile(file, value, { flag: "wx", mode: 0o600 });
  try { return await write(); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    const text = await readFile(file, "utf8");
    const old = JSON.parse(text);
    if (!/^cantor-dot-[a-f0-9]{24}$/.test(old.id) || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(old.origin) ||
        old.cantorDot !== 1 || !Number.isInteger(old.pid) || old.pid < 1) throw error;
    try { process.kill(old.pid, 0); throw error; }
    catch (e) { if (e.code !== "ESRCH") throw error; }
    if (text !== await readFile(file, "utf8")) throw error;
    await unlink(file);
    await write();
  }
}
export async function serveDot({ appsDir, instanceId, write, end, waitMs, lookup, scope }) {
  if (!appsDir || !instanceId || !write || !end) throw new Error("Invalid Cantor binding");
  const trust=scope ? dotTrust(join(dirname(appsDir),"dot-trust"),instanceId,scope) : null;
  const id = trust?.saved?.id ?? ("cantor-dot-" + randomBytes(12).toString("hex"));
  const session = newDotSession({ id, instanceId, write, end, waitMs, lookup, trust });
  let requests = 0, windowStart = Date.now();
  const server = createServer(async (req, res) => {
    function send(status, data = {}) {
      if (res.headersSent || res.destroyed) return;
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
        "Referrer-Policy": "no-referrer"
      });
      res.end(JSON.stringify(data));
    }
    try {
      if (req.headers["x-ac-proxied-app"] !== id || ["cross-site", "same-site"].includes(req.headers["sec-fetch-site"])) return send(403);
      if (req.method !== "POST" || req.url !== "/api/dot") return send(404);
      if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) return send(415);
      if (Date.now() - windowStart >= 10000) { windowStart = Date.now(); requests = 0; }
      if (++requests > 128) return send(429);
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        if ((size += chunk.length) > 36000) return send(413);
        chunks.push(chunk);
      }
      const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const controller = new AbortController();
      res.once("close", () => controller.abort());
      const result = await session.handle(data, controller.signal);
      if (result) send(200, result);
      else send(403);
    } catch { send(400); }
  });
  server.requestTimeout = 8000;
  server.headersTimeout = 5000;
  server.maxConnections = 12;
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const file = join(appsDir, "cantor-dot.json");
  const record = JSON.stringify({
    cantorDot: 1, pid: process.pid, id, origin, enabledInstanceIds: [instanceId],
    capabilities: ["dot-v1:" + session.publicKey,"dot-device-v1",...(lookup?["dot-preview-v1"]:[]),
      ...(trust?["dot-trust-v1"]:[]),...(trust?.saved?["dot-bound-v1"]:[])], name: "Dot（仅限本人）",
    description: "从 Cantor 首页进入。此连接绑定单个浏览器标签页，不支持分享。"
  });
  try {
    await mkdir(appsDir, { recursive: true });
    await register(file, record);
  } catch (e) {
    server.close();
    session.close();
    throw e;
  }
  const timer = setInterval(session.tick, 2000);
  let closing;
  return {
    id, origin, receive: session.fromBrowser, announce: session.announce,
    close() {
      return closing ??= (async () => {
        clearInterval(timer);
        session.close();
        server.close();
        server.closeAllConnections();
        if (await readFile(file, "utf8").catch(() => "") === record) await unlink(file);
      })();
    }
  };
}
