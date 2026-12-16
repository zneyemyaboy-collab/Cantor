import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readdir, rename, rm, stat, statfs } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";

const CHUNK = 2 * 1024 * 1024;
// These are memory budgets for legacy inline requests and model image data.
// Chunked file uploads never have to fit into either buffer.
const INLINE_SINGLE = 40 * 1024 * 1024;
const INLINE_TOTAL = 60 * 1024 * 1024;
const TTL = 30 * 60_000;
const error = (status, message) => Object.assign(new Error(message), { status });
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

function decode(data, maxBytes) {
  if (typeof data !== "string") throw error(400, "附件缺少内容");
  const text = data.trim();
  if (text.length > Math.ceil(maxBytes / 3) * 4) throw error(413, "附件超出大小限制");
  const pad = text.indexOf("=");
  const length = pad < 0 ? text.length : pad;
  if (/[^a-z0-9+/=]/i.test(text) || length % 4 === 1 ||
      (pad >= 0 && (text.length % 4 !== 0 || !["=", "=="].includes(text.slice(pad))))) {
    throw error(400, "附件编码无效，请重新选择");
  }
  const bytes = Buffer.from(text, "base64");
  if (bytes.length > maxBytes) throw error(413, "附件超出大小限制");
  if (bytes.length !== Math.floor(length * 3 / 4)) throw error(400, "附件编码不完整");
  return bytes;
}

function sanitizeUploadedFilename(rawName = "") {
  const baseOnly = String(rawName || "").trim().split(/[\\/]/).pop() || "";
  const sanitized = baseOnly
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*#%]/g, "_")
    .replace(/^\.+/, (dots) => dots.replace(/\./g, "_"))
    .trim()
    .replace(/[.\s]+$/g, "");
  let ext = extname(sanitized);
  let stem = ext ? sanitized.slice(0, -ext.length) : sanitized;
  if (Buffer.byteLength(ext, "utf8") > 24) {
    stem = sanitized;
    ext = "";
  }
  let safeStem = stem.replace(/[.\s]+$/g, "").trim() || "pasted-file";
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(safeStem)) {
    safeStem = `_${safeStem}`;
  }
  const maxStemBytes = Math.max(16, 180 - Buffer.byteLength(ext, "utf8"));
  if (Buffer.byteLength(safeStem, "utf8") > maxStemBytes) {
    let acc = "";
    let bytes = 0;
    for (const ch of safeStem) {
      const chBytes = Buffer.byteLength(ch, "utf8");
      if (bytes + chBytes > maxStemBytes) break;
      acc += ch;
      bytes += chBytes;
    }
    safeStem = acc.replace(/[.\s]+$/g, "") || "pasted-file";
  }
  return `${safeStem}${ext}`;
}

async function pruneUploadsDir(uploadsRoot, {
  maxBatches = 40,
  maxTotalBytes = 200 * 1024 * 1024,
  maxAgeMs = 14 * 24 * 3600 * 1000,
  keepBatchName = "",
  pinned = () => false,
} = {}) {
  const entries = await readdir(uploadsRoot, { withFileTypes: true }).catch(() => []);
  const batches = [];
  const now = Date.now();
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d+-(?:[a-f0-9]{8}|[a-f0-9-]{36})$/.test(entry.name)) continue;
    const dirPath = resolve(uploadsRoot, entry.name);
    if (pinned(dirPath)) continue;
    const dirStat = await stat(dirPath).catch(() => null);
    if (!dirStat) continue;
    let sizeBytes = 0;
    const files = await readdir(dirPath, { withFileTypes: true }).catch(() => []);
    for (const f of files) {
      if (!f.isFile()) continue;
      const fst = await stat(resolve(dirPath, f.name)).catch(() => null);
      if (fst?.isFile()) sizeBytes += fst.size;
    }
    batches.push({ name: entry.name, dirPath, mtimeMs: dirStat.mtimeMs, sizeBytes });
  }
  const survivors = [];
  let totalBytes = 0;
  for (const batch of batches) {
    if (batch.name !== keepBatchName && now - batch.mtimeMs > maxAgeMs) {
      await rm(batch.dirPath, { recursive: true, force: true }).catch(() => {});
      continue;
    }
    survivors.push(batch);
    totalBytes += batch.sizeBytes;
  }
  survivors.sort((a, b) => a.mtimeMs - b.mtimeMs);
  let remainingCount = survivors.length;
  for (const batch of survivors) {
    if (remainingCount <= maxBatches && totalBytes <= maxTotalBytes) break;
    // A large attachment must not evict the rest of a draft during pre-upload.
    if (batch.name === keepBatchName || pinned(batch.dirPath) || now - batch.mtimeMs < TTL) continue;
    await rm(batch.dirPath, { recursive: true, force: true }).catch(() => {});
    remainingCount -= 1;
    totalBytes = Math.max(0, totalBytes - batch.sizeBytes);
  }
}

function manifest(files) {
  if (!Array.isArray(files) || !files.length || files.length > 10) throw error(400, "每次请选择 1 至 10 个附件");
  let total = 0;
  const used = new Set();
  return files.map(item => {
    const size = item?.size;
    if (!Number.isSafeInteger(size) || size < 0) throw error(400, "文件大小无效");
    if (!Number.isSafeInteger(total += size)) throw error(400, "附件总大小无效");
    const preferred = sanitizeUploadedFilename(item.name);
    const ext = extname(preferred);
    const stem = ext ? preferred.slice(0, -ext.length) : preferred;
    let name = preferred;
    for (let n = 1; used.has(name.toLowerCase()); n++) name = stem + "-" + n + ext;
    used.add(name.toLowerCase());
    return { name, size, mimeType: String(item.type || "").trim().slice(0, 120) || "application/octet-stream",
      parts: new Map() };
  });
}

export class UploadStore {
  #root;
  #temp;
  #batches = new Map();
  #closed = false;
  #pruning = Promise.resolve();
  #initialized;
  #pinned;

  constructor(dataDir, pinned = () => false) {
    this.#root = resolve(dataDir, "uploads");
    this.#temp = resolve(dataDir, ".upload-staging");
    this.#pinned = pinned;
  }

  async #prepare() {
    await mkdir(this.#root, { recursive: true, mode: 0o700 });
    await mkdir(this.#temp, { recursive: true, mode: 0o700 });
    // Only abandoned staging directories created by this protocol.
    for (const item of await readdir(this.#temp, { withFileTypes: true })) {
      if (!item.isDirectory() || !/^\d+-[0-9a-f-]{36}$/.test(item.name)) continue;
      const path = resolve(this.#temp, item.name);
      const st = await stat(path).catch(() => null);
      if (st && Date.now() - st.mtimeMs > TTL) await rm(path, { recursive: true, force: true }).catch(() => {});
    }
  }

  #touch(batch) {
    clearTimeout(batch.timer);
    batch.timer = setTimeout(() => void this.#discard(batch).catch(() => {}), TTL);
    batch.timer.unref?.();
  }

  async #discard(batch) {
    if (!this.#batches.delete(batch.id)) return;
    clearTimeout(batch.timer);
    await batch.tail.catch(() => {});
    if (!batch.saved) await rm(batch.dir, { recursive: true, force: true, maxRetries: 4 });
  }

  async #begin(threadId, files) {
    const entries = manifest(files);
    this.#initialized ??= this.#prepare().catch(err => { this.#initialized = null; throw err; });
    await this.#initialized;
    // Reserve only the space not already accounted for by statfs. Check and
    // register without an intervening await so concurrent begins share a budget.
    const disk = await statfs(this.#temp);
    const remaining = entries.reduce((sum, e) => sum + e.size, 0);
    let free = disk.bavail * disk.bsize;
    for (const batch of this.#batches.values()) free -= batch.remaining;
    if (remaining > free) throw error(507, "电脑存储空间不足，请清理空间后重试");
    if (this.#closed) throw error(409, "上传服务已关闭");
    if (this.#batches.size >= 128 || [...this.#batches.values()].filter(b => !b.saved).length >= 8) throw error(429, "当前上传过多，请稍后重试");
    const id = randomUUID();
    const folder = Date.now() + "-" + id;
    const batch = { id, threadId, entries, remaining, dir: resolve(this.#temp, folder), folder, tail: Promise.resolve() };
    this.#batches.set(id, batch);
    this.#touch(batch);
    batch.tail = (async () => {
      await mkdir(batch.dir, { mode: 0o700 });
      for (const item of entries) {
        const path = resolve(batch.dir, item.name);
        if (dirname(path) !== batch.dir) throw error(400, "附件名无效");
        const handle = await open(path, "wx", 0o600);
        await handle.close();
      }
    })();
    try {
      await batch.tail;
      return batch;
    } catch (err) {
      batch.tail = Promise.resolve();
      await this.#discard(batch);
      throw err;
    }
  }

  async #part(batch, index, offset, bytes) {
    const entry = batch.entries[index];
    if (!Number.isInteger(index) || !entry || !Number.isSafeInteger(offset) || offset < 0 || offset % CHUNK ||
        offset >= entry.size || bytes.length !== Math.min(CHUNK, entry.size - offset)) {
      throw error(400, "附件分块长度或位置不匹配");
    }
    const digest = sha(bytes);
    const previous = entry.parts.get(offset);
    if (previous && previous !== digest) throw error(409, "重复分块内容不一致");
    if (!previous) {
      if (batch.saved) throw error(409, "本批次已完成");
      const handle = await open(resolve(batch.dir, entry.name), "r+");
      try {
        let written = 0;
        while (written < bytes.length) {
          const { bytesWritten } = await handle.write(bytes, written, bytes.length - written, offset + written);
          if (!bytesWritten) throw error(503, "无法写入分块");
          written += bytesWritten;
        }
        entry.parts.set(offset, digest);
        batch.remaining -= bytes.length;
      } catch (err) {
        if (err.code === "ENOSPC" || err.code === "EDQUOT") throw error(507, "电脑存储空间不足，请清理空间后重试");
        throw err;
      } finally { await handle.close(); }
    }
    return { ok: true, index, offset };
  }

  async #commit(batch) {
    if (batch.saved) return batch.saved;
    if (batch.entries.some(f => f.parts.size !== Math.ceil(f.size / CHUNK))) throw error(409, "仍有分块未上传");
    const destination = resolve(this.#root, batch.folder);
    await rename(batch.dir, destination);
    const files = batch.entries.map(({ name, size, mimeType }, index) => ({
      name, size, mimeType, path: resolve(destination, name),
      ...(/^image\/[a-z0-9.+-]+$/i.test(mimeType) ? { uploadRef: { id: batch.id, index } } : {}),
    }));
    batch.saved = { ok: true, threadId: batch.threadId, files };
    this.#pruning = this.#pruning.then(() => pruneUploadsDir(this.#root, {
      keepBatchName: batch.folder, pinned: this.#pinned,
    })).catch(() => {});
    return batch.saved;
  }

  async upload({ threadId = "", files, operation = "", uploadId, index, offset, dataBase64, keepRefs = false } = {}) {
    if (this.#closed) throw error(409, "上传服务已关闭");
    threadId = String(threadId).trim();
    if (!operation) {
      if (!Array.isArray(files) || !files.length || files.length > 10) throw error(400, "每次请选择 1 至 10 个附件");
      let budget = INLINE_TOTAL;
      const decoded = files.map(f => {
        const data = decode(f?.dataBase64, Math.min(INLINE_SINGLE, budget));
        budget -= data.length;
        return data;
      });
      const batch = await this.#begin(threadId, files.map((f, i) => ({ ...f, size: decoded[i].length })));
      const job = (async () => {
        for (const [i, bytes] of decoded.entries()) {
          for (let n = 0; n < bytes.length; n += CHUNK) await this.#part(batch, i, n, bytes.subarray(n, n + CHUNK));
        }
        const result = await this.#commit(batch);
        if (keepRefs) return result;
        return { ...result, files: result.files.map(({ uploadRef, ...file }) => file) };
      })();
      batch.tail = job.catch(() => {});
      try { return await job; }
      catch (err) {
        await this.#discard(batch);
        throw err;
      }
      finally {
        if (!keepRefs) await this.#discard(batch);
      }
    }
    if (operation === "begin") {
      const batch = await this.#begin(threadId, files);
      return { ok: true, uploadId: batch.id, chunkSize: CHUNK };
    }
    const batch = this.#batches.get(uploadId);
    if (!batch) throw error(404, "上传已过期，请重新选择附件");
    if (batch.threadId !== threadId) throw error(409, "附件与会话不匹配");
    if (operation === "cancel") {
      if (!batch.saved) await this.#discard(batch);
      return { ok: true };
    }
    this.#touch(batch);
    const job = batch.tail.then(() => {
      if (operation === "part") return this.#part(batch, index, offset, decode(dataBase64, CHUNK));
      if (operation === "commit") return this.#commit(batch);
      throw error(400, "未知上传操作");
    });
    batch.tail = job.catch(() => {});
    return job;
  }

  async images(threadId, images) {
    if (!Array.isArray(images)) return [];
    if (!images.some(item => item?.uploadRef)) return images;
    if (images.length > 10) throw error(413, "图片过多");
    const out = [];
    let total = 0;
    for (const item of images) {
      if (!item?.uploadRef) { out.push(item); continue; }
      const { id, index } = item.uploadRef;
      const batch = this.#batches.get(id);
      const file = batch?.saved?.files[index];
      if (!Number.isInteger(index) || !file?.uploadRef || batch.threadId !== threadId) {
        throw error(409, "附件与会话不匹配或已过期，请重新上传");
      }
      if ((total += file.size) > INLINE_TOTAL) throw error(413, "图片总大小超出限制");
      const changed = () => error(409, "已上传的图片发生变化，请重新选择");
      const handle = await open(file.path, "r").catch(() => { throw changed(); });
      try {
        if ((await handle.stat()).size !== file.size) throw changed();
        const bytes = Buffer.alloc(file.size);
        let pos = 0;
        while (pos < bytes.length) {
          const { bytesRead } = await handle.read(bytes, pos, bytes.length - pos, pos);
          if (!bytesRead) throw changed();
          pos += bytesRead;
        }
        for (let offset = 0; offset < bytes.length; offset += CHUNK) {
          if (sha(bytes.subarray(offset, offset + CHUNK)) !== batch.entries[index].parts.get(offset)) throw changed();
        }
        out.push({ name: file.name, dataUrl: "data:" + file.mimeType + ";base64," + bytes.toString("base64") });
      } finally { await handle.close(); }
    }
    return out;
  }

  async close() {
    this.#closed = true;
    await Promise.allSettled([...this.#batches.values()].map(batch => this.#discard(batch)));
    await this.#pruning;
  }
}
