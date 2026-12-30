// Small image-only openings travel with the command. Files and large
// batches retain the host's validated upload and chunked-commit protocol.
const route = "/api/thread/upload";
const MiB = 1024 * 1024;
// Bound the inline command well below both the host and relay body limits.
const firstTurnImageLimit = 2 * MiB;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function base64(url) {
  const comma = url.indexOf(",");
  if (comma < 0 || !/;base64$/i.test(url.slice(0, comma))) throw new Error("附件读取失败，已保留草稿");
  return url.slice(comma + 1);
}

function base64ByteLength(b64) {
  const len = b64.length;
  if (!len) return 0;
  const pad = b64.endsWith("==") ? 2 : (b64.endsWith("=") ? 1 : 0);
  return Math.floor((len * 3) / 4) - pad;
}

function dataUrlMime(url, fallback = "application/octet-stream") {
  const m = /^data:([^;,]+)/i.exec(String(url || ""));
  return m?.[1]?.trim() || fallback;
}

function complete(reply, expectedSizes) {
  const files = reply?.files;
  if (!Array.isArray(files) || files.length !== expectedSizes.length ||
      files.some((f, i) => !f?.path || !f.name || f.size !== expectedSizes[i])) {
    throw new Error("附件未完整上传，已保留原草稿");
  }
  return files;
}

async function chunked(threadId, preparedItems, { post, read, progress, wait = sleep, signal }) {
  const files = preparedItems.map(({ name, type, uploadBlob }) => ({ name, type, size: uploadBlob.size }));
  const uploadBytes = files.reduce((sum, file) => sum + file.size, 0);
  const { uploadId, chunkSize } = await post(route, { threadId, operation: "begin", files });
  if (!uploadId || !Number.isSafeInteger(chunkSize) || chunkSize < 64 * 1024 || chunkSize > 4 * MiB) {
    throw new Error("电脑端不支持分块上传，请刷新后重试");
  }
  // Retrying a part with identical bytes and replaying commit are idempotent.
  // Never replay begin, model commands or application errors.
  const send = async fields => {
    for (let retry = 0; ; retry++) {
      if (signal?.aborted) throw Object.assign(new Error("上传已取消"), { name: "AbortError" });
      try {
        const reply = await post(route, { threadId, uploadId, ...fields });
        if (!reply?.ok) throw Object.assign(new Error("电脑端未确认附件"), { status: 409 });
        return reply;
      } catch (err) {
        if (signal?.aborted || retry >= 2 || ![0, 408, 502, 503, 504, 520, 522, 524, 530].includes(Number(err?.status || 0))) throw err;
        await wait(300 * (retry + 1));
      }
    }
  };
  // Generate offsets on demand. Memory on the phone scales with concurrency.
  let fileIndex = 0, nextOffset = 0, sent = 0, failed;
  const concurrency = 4;
  const worker = async () => {
    while (!failed && !signal?.aborted && fileIndex < files.length) {
      if (nextOffset >= files[fileIndex].size) {
        fileIndex++;
        nextOffset = 0;
        continue;
      }
      const index = fileIndex, offset = nextOffset;
      nextOffset += chunkSize;
      try {
        const block = preparedItems[index].uploadBlob.slice(offset, offset + chunkSize);
        const dataBase64 = base64(await read(block));
        if (failed || signal?.aborted) return;
        const reply = await send({ operation: "part", index, offset, dataBase64 });
        if (reply.index !== index || reply.offset !== offset) throw new Error("附件回执与分块不一致");
        sent += block.size;
        progress?.(sent, uploadBytes);
      } catch (err) {
        failed ||= err;
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    if (signal?.aborted) throw Object.assign(new Error("上传已取消"), { name: "AbortError" });
    if (failed) throw failed;
    return complete(await send({ operation: "commit" }), preparedItems.map(p => p.uploadBlob.size));
  } catch (err) {
    // Best effort: a disconnected client must be able to keep editing immediately.
    void Promise.resolve().then(() => post(route, { operation: "cancel", uploadId, threadId })).catch(() => {});
    throw err;
  }
}

export async function uploadAttachments(threadId, items, options) {
  const { post, read, compress, compressBlob } = options;
  // Pre-compress eligible images in parallel BEFORE uploading so we never waste
  // mobile uplink bandwidth sending bloated 3-8MB screenshots twice.
  const prepared = await Promise.all(items.map(async (item) => {
    const baseItem = {
      item,
      name: item.name,
      type: item.type || item.file?.type || "application/octet-stream",
      isImage: Boolean(item.isImage),
      uploadBlob: item.file,
      compressedDataUrl: "",
    };
    if (!baseItem.isImage || !item.file?.size) return baseItem;
    if (typeof compressBlob === "function") {
      try {
        const res = await compressBlob(item.file);
        if (res?.blob && res.blob.size > 0 && res.blob.size < item.file.size) {
          baseItem.uploadBlob = res.blob;
          baseItem.type = res.type || res.blob.type || baseItem.type;
          if (res.name) baseItem.name = res.name;
          if (res.dataUrl) baseItem.compressedDataUrl = res.dataUrl;
          return baseItem;
        }
        if (res?.dataUrl) baseItem.compressedDataUrl = res.dataUrl;
      } catch {}
    }
    return baseItem;
  }));

  const total = prepared.reduce((size, p) => size + p.uploadBlob.size, 0);
  const saved = [];
  const images = [];

  if (total >= 4 * MiB) {
    saved.push(...await chunked(threadId, prepared, options));
    let inlineBudget = 10 * MiB;
    for (const [index, p] of prepared.entries()) {
      if (!p.isImage || !p.uploadBlob.size) continue;
      const ref = saved[index].uploadRef;
      let dataUrl = p.compressedDataUrl;
      if (!dataUrl) {
        const raw = await read(p.uploadBlob);
        dataUrl = p.uploadBlob === p.item.file && typeof compress === "function" ? await compress(p.uploadBlob, raw) : raw;
      }
      if (ref) {
        // mobile-transport strips dataUrl over the wire and sends only the tiny uploadRef,
        // while keeping dataUrl locally for the optimistic bubble preview.
        images.push({ name: p.name, dataUrl, uploadRef: ref });
      } else {
        if (dataUrl.length > inlineBudget) throw new Error("图片预览过大，请重新选择，已保留草稿");
        inlineBudget -= dataUrl.length;
        images.push({ name: p.name, dataUrl });
      }
    }
    return { images, savedFiles: saved };
  }

  // A blob already compressed by the photo picker must not get encoded
  // again. Keep the FileReader fallback for engines without canvas.toBlob.
  const entries = await Promise.all(prepared.map(async (p) => {
    let dataUrl = p.compressedDataUrl;
    if (!dataUrl) {
      const raw = await read(p.uploadBlob);
      dataUrl = (p.isImage && p.uploadBlob.size && p.uploadBlob === p.item.file && typeof compress === "function")
        ? await compress(p.uploadBlob, raw)
        : raw;
    }
    const b64 = base64(dataUrl);
    const uploadType = p.isImage ? dataUrlMime(dataUrl, p.type) : p.type;
    const expectedSize = base64ByteLength(b64);
    return { p, dataUrl, b64, uploadType, expectedSize };
  }));

  // /thread/new accepts the same inline image structure as a regular turn.
  // No command or upload is issued until the sender rechecks the draft.
  if (!threadId && options.firstTurn && entries.length && entries.length <= 10 &&
      entries.every(({ p, dataUrl, expectedSize }) => p.isImage && expectedSize > 0 &&
        /^data:image\/(?:png|jpe?g|gif|webp|heic|heif|bmp);base64,/i.test(dataUrl)) &&
      entries.reduce((sum, entry) => sum + entry.expectedSize, 0) <= firstTurnImageLimit) {
    return {
      images: entries.map(({ p, dataUrl }) => ({ name: p.name, dataUrl })),
      savedFiles: [],
    };
  }

  const payload = entries.map(({ p, b64, uploadType }) => ({
    name: p.name,
    type: uploadType,
    dataBase64: b64,
  }));
  const keepRefs = Boolean(threadId) || entries.some(({ p }) => p.isImage);
  const reply = await post(route, { threadId, files: payload, keepRefs });
  saved.push(...complete(reply, entries.map(e => e.expectedSize)));

  for (const [index, { p, dataUrl }] of entries.entries()) {
    if (!p.isImage || !p.uploadBlob.size) continue;
    const ref = saved[index]?.uploadRef;
    images.push(ref ? { name: p.name, dataUrl, uploadRef: ref } : { name: p.name, dataUrl });
  }
  return { images, savedFiles: saved };
}
