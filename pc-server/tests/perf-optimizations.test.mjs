import test from "node:test";
import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { resolve } from "node:path";
import { crc32, deflateSync, gunzipSync } from "node:zlib";
import { getCompressedImagePreview } from "../src/file-preview.mjs";
import { closeImageCompressorPool, detectImageCompressorBackend } from "../src/image-compressor.mjs";
import { readAntigravityThreadHistory } from "../src/providers/antigravity-history.mjs";
import { createAgentControlServer } from "../src/server.mjs";
import { createMobileTransport } from "../public/mobile-transport.js";

function buildNoisyPng(width = 320, height = 320) {
  const raw = Buffer.alloc(height * (1 + width * 3));
  let seed = 0x9e3779b9;
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * (1 + width * 3);
    raw[rowOff] = 0;
    for (let x = 0; x < width * 3; x += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      raw[rowOff + 1 + x] = seed >>> 24;
    }
  }
  const chunk = (type, data) => {
    const tBuf = Buffer.from(type, "ascii");
    const lenBuf = Buffer.allocUnsafe(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.allocUnsafe(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([tBuf, data])) >>> 0, 0);
    return Buffer.concat([lenBuf, tBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const idat = deflateSync(raw, { level: 1 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("cross-platform image compression shrinks large PNGs and negotiates WebP/JPEG", async (t) => {
  const root = await mkdtemp(resolve(os.tmpdir(), "ac-img-comp-"));
  const cacheDir = resolve(root, "cache");
  t.after(async () => {
    closeImageCompressorPool();
    await rm(root, { recursive: true, force: true });
  });

  const pngBuf = buildNoisyPng(320, 320);
  assert.ok(pngBuf.length > 100 * 1024);
  // Force a non-UTF-8 pipe even when the test machine uses UTF-8 by default.
  const oldEncoding = process.env.PYTHONIOENCODING;
  process.env.PYTHONIOENCODING = "ascii";
  t.after(() => {
    if (oldEncoding == null) delete process.env.PYTHONIOENCODING;
    else process.env.PYTHONIOENCODING = oldEncoding;
  });
  const directory = resolve(root, "示例 素材");
  await mkdir(directory);
  const imgPath = resolve(directory, "插画 01（秋）🍊.png");
  await writeFile(imgPath, pngBuf);

  const backend = await detectImageCompressorBackend();
  const jpegOut = await getCompressedImagePreview(imgPath, {
    size: pngBuf.length,
    mtimeMs: Date.now(),
    mimeType: "image/png",
    maxDim: 256,
    quality: 74,
    preferWebp: false,
    cacheDir,
  });
  if (backend.kind !== "none") {
    assert.equal(jpegOut.compressed, true);
    assert.equal(jpegOut.mimeType, "image/jpeg");
    assert.ok(jpegOut.size < pngBuf.length, "compressed JPEG must be smaller than source PNG");
  }

  const webpOut = await getCompressedImagePreview(imgPath, {
    size: pngBuf.length,
    mtimeMs: Date.now(),
    mimeType: "image/png",
    maxDim: 256,
    quality: 74,
    preferWebp: true,
    cacheDir,
  });
  if (backend.kind !== "none" && backend.supportsWebp) {
    assert.equal(webpOut.compressed, true);
    assert.equal(webpOut.mimeType, "image/webp");
    assert.ok(webpOut.size < pngBuf.length, "compressed WebP must be smaller than source PNG");
  }
});

test("POST /api/thread/files/probe batches checks and GET /api/thread/file?mode=raw gzips compressible files", async (t) => {
  const root = await mkdtemp(resolve(os.tmpdir(), "ac-file-perf-"));
  const workspace = resolve(root, "workspace");
  const dataDir = resolve(root, "data");
  await mkdir(workspace, { recursive: true });
  await mkdir(dataDir, { recursive: true });

  const bigCode = Array.from({ length: 400 }, (_, i) => `export const value_${i} = "sample repeated code text ${i}";`).join("\n");
  const codePath = resolve(workspace, "app.js");
  const docPath = resolve(workspace, "notes.md");
  const secretPath = resolve(workspace, ".env");
  const imgPath = resolve(workspace, "shot.png");
  const pngBuf = buildNoisyPng(320, 320);
  await Promise.all([
    writeFile(codePath, bigCode, "utf8"),
    writeFile(docPath, "# Hello\nWorld\n", "utf8"),
    writeFile(secretPath, "TOKEN=secret\n", "utf8"),
    writeFile(imgPath, pngBuf),
  ]);

  let readThreadCalls = 0;
  const mockProvider = {
    id: "codex",
    label: "Codex",
    async listProfiles() {
      return [{ id: "default", provider: "codex", label: "Codex", installed: true, online: true, home: root }];
    },
    async listThreads() {
      return [{ id: "thr-perf-1", cwd: workspace, title: "Perf", updatedAt: Math.floor(Date.now() / 1000) }];
    },
    async resolveThreadContext() {
      return { cwd: workspace };
    },
    async readThread() {
      readThreadCalls += 1;
      return {
        thread: {
          id: "thr-perf-1",
          cwd: workspace,
          title: "Perf",
          turns: [{
            id: "turn-1",
            status: "completed",
            items: [{ type: "agentMessage", id: "m1", text: `Files: ${codePath} and ${docPath}` }],
          }],
        },
        nextCursor: null,
      };
    },
  };

  const srv = await createAgentControlServer({
    port: 0,
    dataDir,
    providers: [mockProvider],
    disableRelay: true,
    disableTunnel: true,
    disableUpdateCheck: true,
    env: { ...process.env, HOME: root, USERPROFILE: root, AGENT_CONTROL_DISABLE_AUTOMATIONS: "1" },
  });
  t.after(async () => {
    await srv.close();
    await rm(root, { recursive: true, force: true });
  });
  await srv.start();

  const tid = "codex:default:thr-perf-1";
  // 1. Batch probe returns accurate sizes for valid files and rejects missing/blocked files.
  const probeRes = await fetch(`${srv.url}/api/thread/files/probe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ threadId: tid, paths: ["app.js", "notes.md", "missing.txt", ".env"] }),
  }).then((r) => r.json());
  assert.equal(probeRes.ok, true);
  assert.equal(probeRes.results.length, 4);
  assert.equal(probeRes.results[0].ok, true);
  assert.equal(probeRes.results[0].size, Buffer.byteLength(bigCode, "utf8"));
  assert.equal(probeRes.results[1].ok, true);
  assert.equal(probeRes.results[2].ok, false);
  assert.equal(probeRes.results[3].ok, false);
  assert.equal(readThreadCalls, 0, "workspace file probes should not re-read thread");

  // 2. Raw text file uses gzip compression when requested, while download=1 stays raw with Content-Length.
  const http = await import("node:http");
  const rawGzip = await new Promise((resolveReq, rejectReq) => {
    const req = http.request(
      `${srv.url}/api/thread/file?threadId=${encodeURIComponent(tid)}&path=app.js&mode=raw`,
      { headers: { "Accept-Encoding": "gzip" } },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolveReq({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(chunks) }));
      },
    );
    req.on("error", rejectReq);
    req.end();
  });
  assert.equal(rawGzip.status, 200);
  assert.equal(rawGzip.headers["content-encoding"], "gzip");
  assert.ok(rawGzip.buf.length < Buffer.byteLength(bigCode, "utf8") / 3, "gzip should cut code payload by >66%");
  assert.equal(gunzipSync(rawGzip.buf).toString("utf8"), bigCode);

  const dlRes = await fetch(`${srv.url}/api/thread/file?threadId=${encodeURIComponent(tid)}&path=app.js&mode=raw&download=1`);
  assert.equal(dlRes.status, 200);
  assert.equal(Number(dlRes.headers.get("content-length")), Buffer.byteLength(bigCode, "utf8"));
  assert.equal(await dlRes.text(), bigCode);

  // 3. Image endpoint negotiates WebP and sets Vary: Accept + long cache control.
  const imgRes = await fetch(
    `${srv.url}/api/thread/image?threadId=${encodeURIComponent(tid)}&path=shot.png&w=256&q=74`,
    { headers: { Accept: "image/webp,image/*,*/*;q=0.8" } },
  );
  assert.equal(imgRes.status, 200);
  assert.match(imgRes.headers.get("vary") || "", /Accept/i);
  assert.match(imgRes.headers.get("cache-control") || "", /max-age=1800/);
  const backend = await detectImageCompressorBackend();
  if (backend.kind !== "none" && backend.supportsWebp) {
    assert.equal(imgRes.headers.get("content-type"), "image/webp");
    assert.equal(imgRes.headers.get("x-compressed"), "1");
    assert.ok((await imgRes.arrayBuffer()).byteLength < pngBuf.length);
  }
});

test("incremental Antigravity transcript parsing matches fresh full parse exactly across appends", async (t) => {
  const root = await mkdtemp(resolve(os.tmpdir(), "ac-agy-inc-"));
  const convId = "conv-inc-1";
  const logsDir = resolve(root, "brain", convId, ".system_generated", "logs");
  await mkdir(logsDir, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));

  const compactPath = resolve(logsDir, "transcript.jsonl");
  const fullPath = resolve(logsDir, "transcript_full.jsonl");
  const step0 = { step_index: 0, type: "USER_INPUT", source: "USER_EXPLICIT", created_at: "2026-12-13T01:00:00Z", content: "第一问" };
  const step1 = { step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-13T01:00:02Z", model: "gemini-4-neon", content: "第一答" };
  await writeFile(compactPath, `${JSON.stringify(step0)}\n${JSON.stringify(step1)}\n`, "utf8");
  await writeFile(fullPath, `${JSON.stringify(step0)}\n${JSON.stringify(step1)}\n`, "utf8");

  const first = await readAntigravityThreadHistory(root, convId, { detail: "auto", limit: 30 });
  assert.equal(first.thread.turns.length, 1);

  // Append a new user turn + truncated planner response resolved from transcript_full.jsonl.
  const step2 = { step_index: 2, type: "USER_INPUT", source: "USER_EXPLICIT", created_at: "2026-12-13T01:01:00Z", content: "第二问" };
  const step3Compact = {
    step_index: 3, type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-13T01:01:05Z",
    model: "gemini-4-neon", content: "截断前...", truncated_fields: ["content"],
  };
  const step3Full = {
    step_index: 3, type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-13T01:01:05Z",
    model: "gemini-4-neon", content: "完整恢复后的第二轮详细回答内容",
  };
  await appendFile(compactPath, `${JSON.stringify(step2)}\n${JSON.stringify(step3Compact)}\n`, "utf8");
  await appendFile(fullPath, `${JSON.stringify(step2)}\n${JSON.stringify(step3Full)}\n`, "utf8");

  const inc = await readAntigravityThreadHistory(root, convId, { detail: "auto", limit: 30 });
  assert.equal(inc.thread.turns.length, 2);
  const lastMsg = inc.thread.turns[1].items.find((it) => it.type === "agentMessage");
  assert.equal(lastMsg?.text, "完整恢复后的第二轮详细回答内容");

  // Compare against a fresh cold parse under a different convId with identical files.
  const coldId = "conv-inc-cold";
  const coldLogs = resolve(root, "brain", coldId, ".system_generated", "logs");
  await mkdir(coldLogs, { recursive: true });
  await writeFile(resolve(coldLogs, "transcript.jsonl"), [step0, step1, step2, step3Compact].map(JSON.stringify).join("\n") + "\n", "utf8");
  await writeFile(resolve(coldLogs, "transcript_full.jsonl"), [step0, step1, step2, step3Full].map(JSON.stringify).join("\n") + "\n", "utf8");
  const cold = await readAntigravityThreadHistory(root, coldId, { detail: "auto", limit: 30 });
  assert.deepEqual(inc.thread.turns, cold.thread.turns);
});

test("mobile transport sends If-None-Match and reuses cached JSON on 304 without cross-call mutation", async () => {
  const seenHeaders = [];
  let version = 1;
  const api = createMobileTransport({
    base: "/i/perf",
    storage: () => ({ getItem: () => null, setItem: () => {} }),
    fetchImpl: async (_url, opts) => {
      const inm = opts.headers?.["If-None-Match"] || "";
      seenHeaders.push(inm);
      const currentTag = `W/"v${version}"`;
      if (inm === currentTag) {
        return new Response(null, { status: 304, headers: { ETag: currentTag } });
      }
      return Response.json({ threads: [{ id: `t-${version}` }] }, { status: 200, headers: { ETag: currentTag } });
    },
  });

  const r1 = await api.get("/api/threads?limit=80");
  assert.equal(r1.threads[0].id, "t-1");
  r1.threads[0].id = "mutated-by-caller";

  const r2 = await api.get("/api/threads?limit=80");
  assert.equal(seenHeaders[1], 'W/"v1"');
  assert.equal(r2.threads[0].id, "t-1", "304 replay must return an isolated clone");

  version = 2;
  const r3 = await api.get("/api/threads?limit=80");
  assert.equal(seenHeaders[2], 'W/"v1"');
  assert.equal(r3.threads[0].id, "t-2", "ETag change must transparently fetch fresh payload");
});
