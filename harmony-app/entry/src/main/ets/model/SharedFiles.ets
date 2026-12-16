import { fileIo } from '@kit.CoreFileKit';

export const MAX_SHARED_FILES = 10;
// Bridge offsets must stay exact. Actual capacity is determined by available storage.
export const MAX_SHARED_BYTES = Number.MAX_SAFE_INTEGER;

export interface StagedSharedFile {
  token: string;
  name: string;
  mime: string;
  size: number;
}

export interface StagedSharePayload {
  title: string;
  text: string;
  files: StagedSharedFile[];
  skipped: number;
}

export async function copySharedFile(uri: string, path: string, limit: number): Promise<number> {
  let source: fileIo.File | null = null;
  let output: fileIo.File | null = null;
  let saved = 0;
  try {
    source = await fileIo.open(uri, fileIo.OpenMode.READ_ONLY);
    const size = (await fileIo.stat(source.fd)).size;
    if (Number.isSafeInteger(size) && size > 0 && size <= limit) {
      output = await fileIo.open(path, fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
      await fileIo.copyFile(source.fd, output.fd);
      if ((await fileIo.stat(output.fd)).size === size && (await fileIo.stat(source.fd)).size === size) {
        saved = size;
      }
    }
  } catch {
    saved = 0;
  } finally {
    if (source) {
      try { await fileIo.close(source); } catch {}
    }
    if (output) {
      try { await fileIo.close(output); } catch { saved = 0; }
      if (!saved) {
        try { await fileIo.unlink(path); } catch {}
      }
    }
  }
  return saved;
}

function shareText(payload: StagedSharePayload): string {
  return (payload.title + '\n' + payload.text).trim();
}

// The WebView may still be loading when the next system share arrives.
export function mergeShares(first: StagedSharePayload, next: StagedSharePayload): StagedSharePayload {
  const files: StagedSharedFile[] = first.files.slice();
  let skipped = (first.skipped || 0) + (next.skipped || 0);
  let bytes = 0;
  for (let i = 0; i < files.length; i++) {
    bytes += files[i].size;
  }
  for (let i = 0; i < next.files.length; i++) {
    const f = next.files[i];
    if (files.length < MAX_SHARED_FILES && Number.isSafeInteger(f.size) && f.size > 0 && f.size <= MAX_SHARED_BYTES - bytes) {
      files.push(f);
      bytes += f.size;
    } else {
      skipped++;
    }
  }
  const text = (shareText(first) + '\n\n' + shareText(next)).trim();
  return { title: '', text: text, files: files, skipped: skipped };
}
