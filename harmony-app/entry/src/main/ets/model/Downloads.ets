import { fileIo } from '@kit.CoreFileKit';

interface PendingDownload {
  name: string;
  expiresAt: number;
}

interface SaveTarget {
  path: string;
  uri: string;
  expected: number;
  bytes: number;
  writing: boolean;
}

// Webview can redirect downloads or deliver their callbacks out of order.
// Resolve the suggested name by original URL, then own each file by download GUID.
export class Downloads {
  private pending: Map<string, PendingDownload> = new Map<string, PendingDownload>();
  private targets: Map<string, SaveTarget> = new Map<string, SaveTarget>();
  private sequence: number = 0;

  reserve(url: string, name: string): boolean {
    const now = Date.now();
    this.pending.forEach((record: PendingDownload, key: string) => {
      if (record.expiresAt <= now) {
        this.pending.delete(key);
      }
    });
    if (!url || this.pending.has(url) || this.pending.size >= 16) {
      return false;
    }
    this.pending.set(url, { name: name, expiresAt: now + 30000 });
    return true;
  }

  takeName(url: string): string {
    const record = this.pending.get(url);
    this.pending.delete(url);
    return record && record.expiresAt > Date.now() ? record.name : '';
  }

  stage(id: string, directory: string, name: string, uri: string, expected: number = -1): string {
    if (!id || !directory || this.targets.has(id) || !Number.isSafeInteger(expected) || expected < -1) {
      return '';
    }
    const extension = /\.[A-Za-z0-9]{1,10}$/.exec(name);
    this.sequence += 1;
    const path = directory + '/ar_dl_' + Date.now().toString() + '_' + this.sequence.toString() +
      (extension ? extension[0] : '');
    this.targets.set(id, { path: path, uri: uri, expected: expected, bytes: 0, writing: false });
    return path;
  }

  // Verified web transfers are staged in this app's cache. JavaScript can
  // append bytes only to the active token; the destination always comes from
  // DocumentViewPicker, never from the page.
  async append(id: string, offset: number, bytes: Uint8Array): Promise<boolean> {
    const target = this.targets.get(id);
    if (!target || target.uri || target.writing || target.expected < 0 ||
        offset !== target.bytes || !Number.isSafeInteger(offset) ||
        bytes.byteLength > 262144 || offset + bytes.byteLength > target.expected) {
      return false;
    }
    target.writing = true;
    let file: fileIo.File | null = null;
    let ok = false;
    try {
      const mode = fileIo.OpenMode.WRITE_ONLY | (offset === 0 ?
        fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC : fileIo.OpenMode.APPEND);
      file = await fileIo.open(target.path, mode);
      if ((await fileIo.stat(file.fd)).size !== offset) {
        return false;
      }
      let done = 0;
      while (done < bytes.byteLength) {
        const block = bytes.buffer.slice(bytes.byteOffset + done, bytes.byteOffset + bytes.byteLength);
        const written = await fileIo.write(file.fd, block);
        if (!Number.isInteger(written) || written <= 0 || written > bytes.byteLength - done) {
          return false;
        }
        done += written;
      }
      target.bytes += done;
      ok = this.targets.get(id) === target;
    } catch {
      ok = false;
    } finally {
      if (file) {
        try { await fileIo.close(file); } catch { ok = false; }
      }
      target.writing = false;
      if (this.targets.get(id) !== target) {
        try { await fileIo.unlink(target.path); } catch {}
      }
    }
    return ok;
  }

  async ready(id: string, expected: number): Promise<boolean> {
    const target = this.targets.get(id);
    if (!target || target.writing || (target.expected >= 0 &&
        (expected !== target.expected || target.bytes !== expected))) return false;
    try {
      const actual = (await fileIo.stat(target.path)).size;
      if (this.targets.get(id) !== target || !Number.isSafeInteger(actual) ||
          (expected < 0 ? actual <= 0 : expected !== actual)) return false;
      // For WebView downloads, bind finish to the size checked before showing
      // the picker. A cache purge while the picker is open must never be copied.
      if (target.expected < 0) {
        if (actual <= 0) return false;
        target.expected = actual;
      }
      return true;
    } catch {
      return false;
    }
  }

  setDestination(id: string, uri: string): boolean {
    const target = this.targets.get(id);
    if (!target || target.uri || !uri || target.writing) return false;
    target.uri = uri;
    return true;
  }

  private async openDestination(uri: string): Promise<fileIo.File | null> {
    try {
      return await fileIo.open(uri, fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
    } catch {
      // A picker may already have created an empty document. Providers that
      // reject TRUNC can accept a normal write. Never append over an old file.
      let file: fileIo.File | null = null;
      try {
        file = await fileIo.open(uri, fileIo.OpenMode.WRITE_ONLY);
        if ((await fileIo.stat(file.fd)).size === 0) return file;
      } catch {}
      if (file) {
        try { await fileIo.close(file); } catch {}
      }
      return null;
    }
  }

  // Some document providers expose a writable descriptor but cannot use
  // native file-to-file copies. Reopen both ends before a bounded stream copy.
  private async copyStaged(target: SaveTarget, size: number): Promise<boolean> {
    let source: fileIo.File | null = null;
    let output: fileIo.File | null = null;
    let saved = false;
    try {
      source = await fileIo.open(target.path, fileIo.OpenMode.READ_ONLY);
      if ((await fileIo.stat(source.fd)).size !== size) return false;
      output = await this.openDestination(target.uri);
      if (!output) return false;
      const buffer = new ArrayBuffer(Math.min(262144, size));
      let remaining = size;
      while (remaining > 0) {
        const n = await fileIo.read(source.fd, buffer, { length: Math.min(remaining, buffer.byteLength) });
        if (!Number.isInteger(n) || n <= 0 || n > Math.min(remaining, buffer.byteLength)) return false;
        let sent = 0;
        while (sent < n) {
          const written = await fileIo.write(output.fd, buffer.slice(sent, n));
          if (!Number.isInteger(written) || written <= 0 || written > n - sent) return false;
          sent += written;
        }
        remaining -= n;
      }
      saved = (await fileIo.stat(output.fd)).size === size && (await fileIo.stat(source.fd)).size === size;
    } catch {
      saved = false;
    } finally {
      if (output) {
        try { await fileIo.close(output); } catch { saved = false; }
      }
      if (source) {
        try { await fileIo.close(source); } catch {}
      }
    }
    return saved;
  }

  async finish(id: string, success: boolean): Promise<boolean> {
    const target = this.targets.get(id);
    if (!target) {
      return false;
    }
    this.targets.delete(id);
    let source: fileIo.File | null = null;
    let output: fileIo.File | null = null;
    let saved = false;
    try {
      if (success && target.uri && !target.writing) {
        source = await fileIo.open(target.path, fileIo.OpenMode.READ_ONLY);
        const size = (await fileIo.stat(source.fd)).size;
        if (target.expected >= 0 ? size !== target.expected : size <= 0) return false;
        output = await this.openDestination(target.uri);
        if (!output) return false;
        try {
          await fileIo.copyFile(source.fd, output.fd);
          saved = (await fileIo.stat(output.fd)).size === size && (await fileIo.stat(source.fd)).size === size;
        } catch {
          saved = false;
        }
        if (!saved) {
          await fileIo.close(output);
          output = null;
          await fileIo.close(source);
          source = null;
          saved = await this.copyStaged(target, size);
        }
      }
    } catch {
      saved = false;
    } finally {
      if (output) {
        try { await fileIo.close(output); } catch { saved = false; }
      }
      if (source) {
        try { await fileIo.close(source); } catch {}
      }
      try { await fileIo.unlink(target.path); } catch {}
    }
    return saved;
  }
}
