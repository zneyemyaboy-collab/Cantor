import { createHash } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const retentionMs = 24 * 60 * 60 * 1000;
const fail = (status, code, message) => Object.assign(new Error(message), { status, code });

function checkId(id) {
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{8,128}$/.test(id)) {
    throw fail(400, "invalid_delivery_id", "请求编号无效");
  }
}

// Persist only a fingerprint and identifiers. Never save prompts, images, error
// details or provider history in the receipt. A reservation left by a terminated
// process is inconclusive: do not automatically run the command again.
export function createCommandReceipts(dataDir) {
  let db;
  let nextPrune = 0;
  let closed = false;
  const active = new Map();

  function storage() {
    if (closed) throw fail(503, "service_stopping", "服务正在停止");
    if (!db) {
      const local = new DatabaseSync(dataDir ? join(dataDir, "command-receipts.sqlite") : ":memory:");
      try {
        local.exec("PRAGMA busy_timeout = 200; PRAGMA journal_mode = WAL;");
        local.exec("CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, digest TEXT NOT NULL, created INTEGER NOT NULL, state TEXT NOT NULL, receipt TEXT)");
        local.exec("CREATE INDEX IF NOT EXISTS receipts_created ON receipts(created)");
        db = local;
      } catch (error) {
        local.close();
        throw error;
      }
    }
    const now = Date.now();
    if (now >= nextPrune) {
      db.prepare("DELETE FROM receipts WHERE created < ?").run(now - retentionMs);
      nextPrune = now + 3_600_000;
    }
    return db;
  }

  function status(id) {
    checkId(id);
    const row = storage().prepare("SELECT state, receipt FROM receipts WHERE id = ?").get(id);
    if (!row) return { state: "missing" };
    if (row.state === "accepted") return { state: "accepted", result: JSON.parse(row.receipt) };
    return { state: active.has(id) ? "pending" : row.state };
  }

  async function run(route, body, perform) {
    const id = body.clientRequestId;
    if (id === undefined) return perform(); // Backwards compatible desktop and CLI.
    checkId(id);
    const digest = createHash("sha256").update(route).update("\n").update(JSON.stringify(body)).digest("hex");
    const conn = storage();
    const reserved = conn.prepare("INSERT OR IGNORE INTO receipts(id, digest, created, state) VALUES (?, ?, ?, 'uncertain')")
      .run(id, digest, Date.now());
    if (!reserved.changes) {
      const row = conn.prepare("SELECT digest, receipt, state FROM receipts WHERE id = ?").get(id);
      if (row?.digest !== digest) throw fail(409, "delivery_id_conflict", "请求编号已对应其他指令");
      if (active.has(id)) return active.get(id);
      if (row.state === "accepted") return { ...JSON.parse(row.receipt), replayed: true };
      if (row.state === "rejected") throw fail(409, "delivery_rejected", "此前请求未获接受，请刷新会话");
      throw fail(409, "delivery_uncertain", "无法确认上次发送结果，请先核对会话");
    }

    const job = Promise.resolve().then(perform).then((result) => {
      const receipt = {
        ok: true,
        threadId: result?.thread?.id || result?.threadId || body.threadId || "",
        ...(result?.turn?.id ? { turn: { id: result.turn.id } } : {}),
        ...(result?.entry?.id ? { entry: { id: result.entry.id } } : {}),
        ...(result?.steered ? { steered: true } : {}),
        ...(result?.queued ? { queued: true } : {}),
        ...(result?.skipped ? { skipped: true } : {}),
        ...(result?.native ? { native: true } : {}),
      };
      if (!closed) conn.prepare("UPDATE receipts SET state = 'accepted', receipt = ? WHERE id = ?")
        .run(JSON.stringify(receipt), id);
      return result;
    }, (error) => {
      if (!closed && error?.status >= 400 && error.status < 500 && error.status !== 408) {
        conn.prepare("UPDATE receipts SET state = 'rejected' WHERE id = ?").run(id);
      }
      throw error;
    }).finally(() => active.delete(id));
    active.set(id, job);
    return job;
  }

  return { run, status, close() { closed = true; db?.close(); db = null; } };
}
