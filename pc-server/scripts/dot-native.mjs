// Launched by the explicitly bound Chrome extension only. No filesystem transcript.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { defaultDataDir, instanceIdentityPath } from "../src/instance-identity.mjs";
import { serveDot, extensionOrigin, nativeReader, frame } from "../src/dot-host.mjs";
import { existsSync } from "node:fs";
import { AttentionStore } from "../src/attention-store.mjs";

if (process.argv[2] !== extensionOrigin || process.stdin.isTTY || process.stdout.isTTY) process.exit(2);

const dir = defaultDataDir();
const origin = "http://127.0.0.1:" + Number(process.env.PORT || 43310);
let host, timer, ended = false, initializing, failures = 0, reservedUntil = 0;
const write = value => {
  if (!ended && process.stdout.writable) process.stdout.write(frame(value));
};
async function finish(reason) {
  if (ended) return;
  if (reason) { try { write({ kind: "closed", reason }); } catch {} }
  ended = true;
  clearInterval(timer);
  clearTimeout(first);
  await initializing?.catch(() => {});
  await host?.close().catch(() => {});
  // Let Node drain its own Windows stdio handles. Explicitly destroying them
  // and forcing exit races an outstanding pipe read on some libuv versions.
  process.stdin.pause();
  process.stdin.unref?.();
  process.exitCode = 0;
}
const stop = reason => setTimeout(() => void finish(reason), 100);
async function readLocal(path) {
  const res = await fetch(origin + path, { redirect: "error", signal: AbortSignal.timeout(4000),
    headers: { "X-Cantor-Probe": "host" } });
  if (!res.ok) throw new Error("No Cantor host");
  return res.json();
}
async function init(scope) {
  const { instanceId } = JSON.parse(await readFile(instanceIdentityPath(dir), "utf8"));
  const health = await readLocal("/health?lite=1");
  if (!instanceId || instanceId !== health.instanceId || !health.bootId || health.service !== "agent-control")
    throw new Error("Wrong Cantor instance");
  if (ended) return;
  host = await serveDot({ appsDir: join(dir, "apps"), instanceId, write, end: stop, scope,
    lookup(query) {
      if (!existsSync(join(dir,"attention","inbox.sqlite"))) return {error:"missing"};
      const store=new AttentionStore(dir, Date.now, {readOnly:true});
      try { return store.lookupPreview(query); } finally { store.close(); }
    } });
  if (ended) return;
  const { apps } = await readLocal("/api/apps");
  if (!apps?.some(a => a.id === host.id)) throw new Error("Unregistered binding");
  if (ended) return;
  host.announce();
  timer = setInterval(async () => {
    try {
      const current = await readLocal("/health?lite=1");
      if (current.bootId !== health.bootId || current.instanceId !== instanceId) return void finish("lost");
      failures = 0;
    } catch { if (++failures >= 2) void finish("lost"); }
  }, 15000);
}
const read = nativeReader(event => {
  if (!event || ended) return;
  if (event.kind === "bye") return void finish();
  // This optional local hold does not create a code, register an app, start a
  // listener or read Cantor's data. Only the extension popup can start pairing.
  if (!initializing && !reservedUntil && event.kind === "reserve") {
    clearTimeout(first);
    const duration = 30 * 60000;
    const at = Date.now();
    reservedUntil = at + duration;
    timer = setTimeout(() => void finish("expired"), duration);
    write({ kind: "reserved", at, until: reservedUntil });
    return;
  }
  if (!initializing && event.kind === "bind") {
    if (reservedUntil && Date.now() >= reservedUntil) return void finish("expired");
    clearTimeout(first);
    clearTimeout(timer);
    if (event.scope!==undefined && (typeof event.scope!=="string" || !/^[a-f0-9]{64}$/.test(event.scope))) return void finish("host");
    initializing = init(event.scope);
    initializing.catch(() => void finish("host"));
  } else host?.receive(event);
});
const first = setTimeout(() => { if (!initializing) void finish(); }, 10000);
first.unref();
process.stdin.on("data", data => { try { read(data); } catch { void finish(); } });
for (const event of ["end", "close", "error"]) process.stdin.once(event, () => void finish());
process.stdout.once("error", () => void finish());
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => void finish());
