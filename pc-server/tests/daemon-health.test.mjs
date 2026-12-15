import test from "node:test";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const compiler = ["Framework64", "Framework"]
  .map((folder) => join(process.env.WINDIR || "", "Microsoft.NET", folder, "v4.0.30319", "csc.exe"))
  .find(existsSync);

test("Windows supervisor tolerates brief stalls and requires consecutive missed probes in one continuous window", {
  skip: process.platform !== "win32" || !compiler,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), "cantor-health-"));
  try {
    const check = join(dir, "HealthWindowCheck.cs");
    const host = fileURLToPath(new URL("../../scripts/LoomaHiddenHost.cs", import.meta.url));
    const out = join(dir, "health-window.exe");
    // Explicit entry point. No supervisor, server or real clocks are started.
    await writeFile(check, `
using System;
class HealthWindowCheck {
  static void Require(bool ok, string name) { if (!ok) throw new Exception(name); }
  static void Boundary(string state, int limit) {
    var window = new LoomaHiddenHost.HealthWindow();
    if (state != null) window.Success(state);
    for (int t = 0; t < limit; t += 1000)
      Require(!window.Failure(t, t), "early " + state);
    Require(window.Failure(limit, limit), "not detected " + state);
    window.Success("busy");
    Require(window.Misses == 0 && window.Elapsed(limit) == 0, "recovered");
    Require(!window.Failure(limit + 1000, limit + 1000), "new outage");
  }
  public static int Main() {
    Boundary(null, 90000);
    Boundary("idle", 45000);
    Boundary("busy", 180000);
    Boundary("older", 180000);
    var w = new LoomaHiddenHost.HealthWindow();
    w.Success("idle");
    for (int t = 0; t <= 45000; t += 15000) Require(!w.Failure(t, t), "still fewer than five checks");
    Require(!w.Failure(74000, 74000) && w.Misses == 1, "suspend gap");
    for (int t = 78000; t <= 114000; t += 4000) Require(!w.Failure(t, t), "early after suspend");
    Require(!w.Failure(118000, 140000) && w.Misses == 1, "frozen probe");
    return 0;
  }
}
`);
    const options = { cwd: dir, windowsHide: true, timeout: 15_000 };
    await run(compiler, ["/nologo", "/target:exe", "/codepage:65001", "/main:HealthWindowCheck",
      "/out:" + out, host, check], options);
    await run(out, [], options);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
