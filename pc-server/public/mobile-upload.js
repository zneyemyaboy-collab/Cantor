// A legacy upload stays under the smallest body limit. Larger batches are
// assembled by the PC and become visible together only after commit.
const route = "/api/thread/upload";
const MiB = 1024 * 1024;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function base64(url) {
  const comma = url.indexOf(",");
  if (comma < 0 || !/;base64$/i.test(url.slice(0, comma))) throw new Error("附件读取失败，已保留草稿");
  return url.slice(comma + 1);
}

function complete(reply, items) {
  const files = reply?.files;
  if (!Array.isArray(files) || files.length !== items.length ||
      files.some((f, i) => !f?.path || !f.name || f.size !== items[i].file.size)) {
    throw new Error("附件未完整上传，已保留原草稿");
  }
  return files;
}

async function chunked(threadId, items, { post, read, progress, wait = sleep }) {
  const files = items.map(({ name, type, file }) => ({ name, type, size: file.size }));
  const { uploadId, chunkSize } = await post(route, { threadId, operation: "begin", files });
  if (!uploadId || !Number.isSafeInteger(chunkSize) || chunkSize < 64 * 1024 || chunkSize > 4 * MiB) {
    throw new Error("电脑端不支持分块上传，请刷新后重试");
  }
  // Retrying a part with identical bytes and replaying commit are idempotent.
  // Never replay begin, model commands or application errors.
  const send = async fields => {
    for (let retry = 0; ; retry++) {
      try {
        const reply = await post(route, { threadId, uploadId, ...fields });
        if (!reply?.ok) throw Object.assign(new Error("电脑端未确认附件"), { status: 409 });
        return reply;
      } catch (err) {
        if (retry >= 2 || ![0, 408, 502, 503, 504, 520, 522, 524, 530].includes(Number(err?.status || 0))) throw err;
        await wait(300 * (retry + 1));
      }
    }
  };
  const parts = [];
  items.forEach(({ file }, index) => {
    for (let offset = 0; offset < file.size; offset += chunkSize) parts.push({ index, offset });
  });
  let cursor = 0, sent = 0, failed;
  const worker = async () => {
    while (!failed && cursor < parts.length) {
      const { index, offset } = parts[cursor++];
      try {
        const block = items[index].file.slice(offset, offset + chunkSize);
        const dataBase64 = base64(await read(block));
        if (failed) return;
        const reply = await send({ operation: "part", index, offset, dataBase64 });
        if (reply.index !== index || reply.offset !== offset) throw new Error("附件回执与分块不一致");
        sent += block.size;
        progress?.(sent);
      } catch (err) {
        failed ||= err;
      }
    }
  };
  try {
    await Promise.all([worker(), worker()]);
    if (failed) throw failed;
    return complete(await send({ operation: "commit" }), items);
  } catch (err) {
    // Best effort: a disconnected client must be able to keep editing immediately.
    void Promise.resolve().then(() => post(route, { operation: "cancel", uploadId, threadId })).catch(() => {});
    throw err;
  }
}

export async function uploadAttachments(threadId, items, options) {
  const { post, read, compress } = options;
  const total = items.reduce((size, item) => size + item.file.size, 0);
  const saved = [];
  const images = [];
  if (total >= 4 * MiB) {
    saved.push(...await chunked(threadId, items, options));
  } else {
    const payload = [];
    for (const { name, type, file, isImage } of items) {
      const raw = await read(file);
      payload.push({ name, type, dataBase64: base64(raw) });
      if (isImage && file.size) images.push({ name, dataUrl: await compress(file, raw) });
    }
    saved.push(...complete(await post(route, { threadId, files: payload }), items));
    return { images, savedFiles: saved };
  }
  let inlineBudget = 10 * MiB;
  for (const [index, { name, file, isImage }] of items.entries()) {
    if (!isImage || !file.size) continue;
    const raw = await read(file);
    const dataUrl = await compress(file, raw);
    const ref = saved[index].uploadRef;
    if (ref && (dataUrl === raw || dataUrl.length > inlineBudget)) {
      images.push({ name, dataUrl, uploadRef: ref });
    } else {
      if (dataUrl.length > inlineBudget) throw new Error("图片预览过大，请重新选择，已保留草稿");
      inlineBudget -= dataUrl.length;
      images.push({ name, dataUrl });
    }
  }
  return { images, savedFiles: saved };
}
