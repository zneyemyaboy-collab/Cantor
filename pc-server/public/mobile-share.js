const CHUNK_BYTES = 256 * 1024;

export function fitsShare(existing, incoming) {
  const files = [...existing, ...incoming];
  return files.length <= 10 && files.every(f => Number.isSafeInteger(f.size) && f.size >= 0)
    && Number.isSafeInteger(files.reduce((bytes, f) => bytes + f.size, 0));
}

async function unpackFile(bridge, file, pause) {
  // Stream into the WebView's blob store without retaining every chunk in JS.
  let offset = 0;
  const stream = new ReadableStream({ async pull(controller) {
    const requested = Math.min(CHUNK_BYTES, file.size - offset);
    const b64 = bridge.readSharedFileChunk(file.token, offset, requested);
    if (!b64) throw Error("读取分享文件失败");
    const raw = atob(b64);
    if (!raw.length || raw.length > requested) throw Error("分享文件大小不符");
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    controller.enqueue(bytes);
    // Providers may return a short read. Resume at the actual byte offset.
    offset += bytes.length;
    if (offset < file.size) await pause();
    else controller.close();
  } });
  const blob = await new Response(stream).blob();
  if (blob.size !== file.size) throw Error("分享文件大小不符");
  return new File([blob], file.name || "shared-file", { type: file.mime || "application/octet-stream" });
}

export async function unpackShare(bridge, payload, existing, pause = () => new Promise(resolve => setTimeout(resolve, 0))) {
  const files = [];
  const source = Array.isArray(payload?.files) ? payload.files : [];
  let skipped = Math.max(0, Number(payload?.skipped) || 0);
  const released = new Set();
  try {
    for (const f of source) {
      if (!f?.token || released.has(f.token)) { skipped++; continue; }
      released.add(f.token);
      if (!Number.isSafeInteger(f.size) || f.size <= 0 || !fitsShare(existing, [...files, f])) {
        skipped++;
        continue;
      }
      try { files.push(await unpackFile(bridge, f, pause)); }
      catch { skipped++; }
    }
  } finally {
    if (released.size) {
      try { bridge.releaseSharedFiles?.(JSON.stringify([...released])); } catch {}
    }
  }
  const text = [payload?.title, payload?.text].filter(s => typeof s === "string" && s.trim()).join("\n").trim();
  return { text, files, skipped };
}
