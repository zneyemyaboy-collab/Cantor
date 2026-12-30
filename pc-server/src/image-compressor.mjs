import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const SIPS_BIN = "/usr/bin/sips";
const MAX_WORKERS = 2;
const WORKER_IDLE_MS = 180_000;
const JOB_TIMEOUT_MS = 8_000;

const PYTHON_WORKER_SCRIPT = [
  "import sys, json",
  "from PIL import Image, ImageOps",
  "for raw in sys.stdin:",
  "    raw = raw.strip()",
  "    if not raw:",
  "        continue",
  "    try:",
  "        req = json.loads(raw)",
  "        with Image.open(req['src']) as opened:",
  "            im = ImageOps.exif_transpose(opened)",
  "            max_dim = int(req.get('maxDim') or 1280)",
  "            if im.width > max_dim or im.height > max_dim:",
  "                im.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)",
  "            fmt = str(req.get('fmt') or 'jpeg').lower()",
  "            q = max(40, min(92, int(req.get('q') or 76)))",
  "            if fmt == 'webp':",
  "                if im.mode not in ('RGB', 'RGBA'):",
  "                    im = im.convert('RGBA' if ('A' in im.mode or im.mode == 'P') else 'RGB')",
  "                im.save(req['dst'], format='WEBP', quality=q, method=2)",
  "            else:",
  "                if im.mode not in ('RGB', 'L'):",
  "                    bg = Image.new('RGB', im.size, (255, 255, 255))",
  "                    if im.mode == 'RGBA':",
  "                        bg.paste(im, mask=im.split()[3])",
  "                    else:",
  "                        rgba = im.convert('RGBA')",
  "                        bg.paste(rgba, mask=rgba.split()[3])",
  "                    im = bg",
  "                im.save(req['dst'], format='JPEG', quality=q, optimize=True)",
  "        sys.stdout.write(json.dumps({'ok': True}) + '\\n')",
  "        sys.stdout.flush()",
  "    except Exception as exc:",
  "        sys.stdout.write(json.dumps({'ok': False, 'error': str(exc)[:200]}) + '\\n')",
  "        sys.stdout.flush()",
].join("\n");

const POWERSHELL_WORKER_SCRIPT = [
  "Add-Type -AssemblyName System.Drawing",
  "$jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1",
  "while (($line = [Console]::In.ReadLine()) -ne $null) {",
  "  if ([string]::IsNullOrWhiteSpace($line)) { continue }",
  "  try {",
  "    $req = $line | ConvertFrom-Json",
  "    $src = [System.Drawing.Image]::FromFile($req.src)",
  "    try {",
  "      $maxDim = [int]$req.maxDim",
  "      $w = $src.Width; $h = $src.Height",
  "      $nw = $w; $nh = $h",
  "      if ($w -gt $maxDim -or $h -gt $maxDim) {",
  "        $scale = [Math]::Min($maxDim / [double]$w, $maxDim / [double]$h)",
  "        $nw = [Math]::Max(1, [int][Math]::Round($w * $scale))",
  "        $nh = [Math]::Max(1, [int][Math]::Round($h * $scale))",
  "      }",
  "      $bmp = New-Object System.Drawing.Bitmap($nw, $nh)",
  "      try {",
  "        $g = [System.Drawing.Graphics]::FromImage($bmp)",
  "        try {",
  "          $g.Clear([System.Drawing.Color]::White)",
  "          $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic",
  "          $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality",
  "          $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality",
  "          $g.DrawImage($src, 0, 0, $nw, $nh)",
  "        } finally { $g.Dispose() }",
  "        $ep = New-Object System.Drawing.Imaging.EncoderParameters(1)",
  "        $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$req.q)",
  "        $bmp.Save($req.dst, $jpegCodec, $ep)",
  "        $ep.Dispose()",
  "      } finally { $bmp.Dispose() }",
  "    } finally { $src.Dispose() }",
  "    [Console]::Out.WriteLine('{\"ok\":true}')",
  "    [Console]::Out.Flush()",
  "  } catch {",
  "    [Console]::Out.WriteLine('{\"ok\":false}')",
  "    [Console]::Out.Flush()",
  "  }",
  "}",
].join("\n");

let backendProbePromise = null;
let exitHookRegistered = false;

class PersistentLineWorker {
  #spawnFn;
  #proc = null;
  #busy = false;
  #stdoutBuf = "";
  #pending = null;
  #idleTimer = null;

  constructor(spawnFn) {
    this.#spawnFn = spawnFn;
  }

  get busy() {
    return this.#busy;
  }

  get alive() {
    return Boolean(this.#proc && !this.#proc.killed && this.#proc.exitCode === null);
  }

  #clearIdle() {
    if (this.#idleTimer) {
      clearTimeout(this.#idleTimer);
      this.#idleTimer = null;
    }
  }

  #armIdle() {
    this.#clearIdle();
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = null;
      if (!this.#busy) this.kill();
    }, WORKER_IDLE_MS);
    this.#idleTimer.unref?.();
  }

  #ensureStarted() {
    if (this.alive) return;
    this.#stdoutBuf = "";
    const proc = this.#spawnFn();
    this.#proc = proc;
    proc.unref?.();
    proc.stdout?.on("data", (chunk) => {
      if (this.#proc !== proc) return;
      this.#stdoutBuf += chunk.toString("utf8");
      let nl;
      while ((nl = this.#stdoutBuf.indexOf("\n")) >= 0) {
        const line = this.#stdoutBuf.slice(0, nl).trim();
        this.#stdoutBuf = this.#stdoutBuf.slice(nl + 1);
        if (!line) continue;
        const active = this.#pending;
        if (!active) continue;
        this.#pending = null;
        this.#busy = false;
        clearTimeout(active.timer);
        this.#armIdle();
        try {
          active.resolve(JSON.parse(line));
        } catch {
          active.resolve({ ok: false, error: "invalid_worker_json" });
        }
      }
    });
    proc.stderr?.on("data", () => {});
    const onDown = () => {
      // A timed-out worker can exit after its replacement has accepted a job.
      if (this.#proc !== proc) return;
      this.#proc = null;
      this.#clearIdle();
      const active = this.#pending;
      this.#pending = null;
      this.#busy = false;
      if (active) {
        clearTimeout(active.timer);
        active.resolve({ ok: false, error: "worker_exited" });
      }
    };
    proc.once("exit", onDown);
    proc.once("error", onDown);
    proc.stdin?.once("error", () => {
      if (this.#proc === proc) this.kill();
    });
  }

  run(payload, timeoutMs = JOB_TIMEOUT_MS) {
    this.#clearIdle();
    this.#busy = true;
    try {
      this.#ensureStarted();
    } catch {
      this.#busy = false;
      return Promise.resolve({ ok: false, error: "worker_spawn_failed" });
    }
    const proc = this.#proc;
    if (!proc?.stdin?.writable) {
      this.#busy = false;
      this.kill();
      return Promise.resolve({ ok: false, error: "worker_stdin_closed" });
    }
    return new Promise((resolveJob) => {
      const timer = setTimeout(() => {
        if (this.#pending?.resolve === resolveJob) {
          this.#pending = null;
          this.#busy = false;
          this.kill();
          resolveJob({ ok: false, error: "worker_timeout" });
        }
      }, timeoutMs);
      timer.unref?.();
      this.#pending = { resolve: resolveJob, timer };
      try {
        // The worker's stdin can use a Windows code page. JSON Unicode escapes
        // preserve every UTF-16 code unit in Python and Windows PowerShell.
        const line = JSON.stringify(payload).replace(/[^\x00-\x7f]/g,
          ch => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
        proc.stdin.write(line + "\n", "ascii");
      } catch {
        clearTimeout(timer);
        this.#pending = null;
        this.#busy = false;
        this.kill();
        resolveJob({ ok: false, error: "worker_write_failed" });
      }
    });
  }

  kill() {
    this.#clearIdle();
    const proc = this.#proc;
    this.#proc = null;
    if (proc) {
      try { proc.stdin?.end(); } catch {}
      try { proc.kill(); } catch {}
    }
    const active = this.#pending;
    this.#pending = null;
    this.#busy = false;
    if (active) {
      clearTimeout(active.timer);
      active.resolve({ ok: false, error: "worker_killed" });
    }
  }
}

const workers = [];
const jobQueue = [];

function registerExitHook() {
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  process.once("exit", () => {
    for (const w of workers) w.kill();
  });
}

async function detectPythonPillow() {
  const candidates = process.platform === "win32"
    ? [["python", ["-c"]], ["py", ["-3", "-c"]], ["python3", ["-c"]]]
    : [["python3", ["-c"]], ["python", ["-c"]]];
  const probe = "from PIL import Image, features; print('OK:' + ('1' if features.check('webp') else '0'))";
  for (const [cmd, prefixArgs] of candidates) {
    try {
      const { stdout } = await execFileAsync(cmd, [...prefixArgs, probe], {
        timeout: 3_000,
        maxBuffer: 32 * 1024,
        windowsHide: true,
      });
      const text = String(stdout || "").trim();
      if (text.startsWith("OK:")) {
        return {
          kind: "pillow",
          cmd,
          baseArgs: prefixArgs.slice(0, -1),
          supportsWebp: text.endsWith("1"),
        };
      }
    } catch {
      // Try next Python candidate.
    }
  }
  return null;
}

export function detectImageCompressorBackend() {
  if (!backendProbePromise) {
    backendProbePromise = (async () => {
      if (process.env.AGENT_CONTROL_DISABLE_IMAGE_COMPRESS === "1") {
        return { kind: "none", supportsWebp: false };
      }
      const pillow = await detectPythonPillow();
      if (pillow) return pillow;
      if (process.platform === "darwin" && existsSync(SIPS_BIN)) {
        return { kind: "sips", supportsWebp: false };
      }
      if (process.platform === "win32") {
        return { kind: "powershell", supportsWebp: false };
      }
      return { kind: "none", supportsWebp: false };
    })();
  }
  return backendProbePromise;
}

function createWorkerForBackend(backend) {
  registerExitHook();
  if (backend.kind === "pillow") {
    return new PersistentLineWorker(() => spawn(
      backend.cmd,
      [...backend.baseArgs, "-u", "-c", PYTHON_WORKER_SCRIPT],
      { stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
    ));
  }
  if (backend.kind === "powershell") {
    return new PersistentLineWorker(() => spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", POWERSHELL_WORKER_SCRIPT],
      { stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
    ));
  }
  return null;
}

function drainQueue(backend) {
  while (jobQueue.length > 0) {
    let worker = workers.find((w) => !w.busy && w.alive)
      || workers.find((w) => !w.busy);
    if (!worker && workers.length < MAX_WORKERS) {
      worker = createWorkerForBackend(backend);
      if (worker) workers.push(worker);
    }
    if (!worker) return;
    const job = jobQueue.shift();
    if (!job) return;
    void worker.run(job.payload, job.timeoutMs).then((res) => {
      job.resolve(Boolean(res?.ok));
    }).catch(() => {
      job.resolve(false);
    }).finally(() => {
      drainQueue(backend);
    });
  }
}

/**
 * Compress and downscale an image file using the best available cross-platform backend.
 * Returns { ok, mimeType, ext }.
 */
export async function compressImageToFile({
  srcPath,
  dstPath,
  maxDim = 1280,
  quality = 76,
  format = "jpeg",
} = {}) {
  const backend = await detectImageCompressorBackend();
  if (!backend || backend.kind === "none") {
    return { ok: false };
  }
  const wantWebp = format === "webp" && backend.supportsWebp;
  const effectiveFmt = wantWebp ? "webp" : "jpeg";

  if (backend.kind === "sips") {
    try {
      await execFileAsync(
        SIPS_BIN,
        [
          "-Z", String(maxDim),
          "-s", "format", "jpeg",
          "-s", "formatOptions", String(quality),
          srcPath,
          "--out", dstPath,
        ],
        { timeout: JOB_TIMEOUT_MS, maxBuffer: 512 * 1024 },
      );
      return { ok: true, mimeType: "image/jpeg", ext: ".jpg" };
    } catch {
      return { ok: false };
    }
  }

  const ok = await new Promise((resolveJob) => {
    jobQueue.push({
      payload: {
        src: srcPath,
        dst: dstPath,
        maxDim,
        q: quality,
        fmt: effectiveFmt,
      },
      timeoutMs: JOB_TIMEOUT_MS,
      resolve: resolveJob,
    });
    drainQueue(backend);
  });

  if (!ok) return { ok: false };
  return {
    ok: true,
    mimeType: effectiveFmt === "webp" ? "image/webp" : "image/jpeg",
    ext: effectiveFmt === "webp" ? ".webp" : ".jpg",
  };
}

export function closeImageCompressorPool() {
  for (const w of workers.splice(0, workers.length)) {
    w.kill();
  }
  while (jobQueue.length > 0) {
    const job = jobQueue.shift();
    job?.resolve(false);
  }
}
