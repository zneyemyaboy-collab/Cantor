import { fileIo } from '@kit.CoreFileKit';

interface PendingDownload {
  name: string;
  expiresAt: number;
}

interface SaveTarget {
  path: string;
  uri: string;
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

  stage(id: string, directory: string, name: string, uri: string): string {
    if (!id || !directory || !uri || this.targets.has(id)) {
      return '';
    }
    const extension = /\.[A-Za-z0-9]{1,10}$/.exec(name);
    this.sequence += 1;
    const path = directory + '/ar_dl_' + Date.now().toString() + '_' + this.sequence.toString() +
      (extension ? extension[0] : '');
    this.targets.set(id, { path: path, uri: uri });
    return path;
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
      if (success) {
        source = await fileIo.open(target.path, fileIo.OpenMode.READ_ONLY);
        output = await fileIo.open(target.uri, fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
        await fileIo.copyFile(source.fd, output.fd);
        saved = true;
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
