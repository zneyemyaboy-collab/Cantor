import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createAgentControlServer } from "../src/server.mjs";
import { detectManagedService, UpdateService } from "../src/update-service.mjs";
import { deferCleanup } from "./helpers/cleanup.mjs";

const daemon = { platform: "win32", env: { AGENT_CONTROL_DAEMON_CONTROL: "1" }, dataDir: "", restartDelayMs: 5 };

async function tempDir(t) {
  const dir = await mkdtemp(resolve(os.tmpdir(), "cantor-update-daemon-"));
  deferCleanup(t, () => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function waitUntil(check) {
  for (let n = 0; n < 200; n++) {
    if (check()) return;
    await delay(10);
  }
  assert.fail("Timed out waiting for restart status");
}

test("Windows host marker takes priority over legacy task and never falls back to a detached restart", async (t) => {
  const dir = await tempDir(t);
  await mkdir(resolve(dir, "bin"));
  await writeFile(resolve(dir, "bin", "run-hidden.vbs"), "");
  assert.equal(detectManagedService({ ...daemon, dataDir: dir }).kind, "looma-host");
  assert.equal(detectManagedService({ ...daemon, dataDir: dir, env: {} }).kind, "schtasks");
  assert.equal(detectManagedService({ ...daemon, platform: "linux", homeDir: dir }).kind, "systemd");
  const noHandoff = new UpdateService({ ...daemon, canAutoUpdateIdle: () => true });
  await assert.rejects(noHandoff.restartService(), { status: 503, code: "restart_unavailable" });
  assert.equal(noHandoff.statusSnapshot().restartPending, false);
  noHandoff.close();
});

test("busy, unknown or failed idle probes block all managed update paths before any git operation", async () => {
  let calls = 0;
  for (const probe of [null, () => false, () => undefined, async () => { throw new Error("unavailable"); }]) {
    const service = new UpdateService({
      ...daemon, canAutoUpdateIdle: probe,
      onSupervisedRestart: () => calls++,
      execGit: () => calls++,
    });
    for (const operation of ["restartService", "applyUpdate", "applyDesktopUpdate"]) {
      await assert.rejects(service[operation]({ reason: "auto" }), (e) => e.code === "service_busy" || e.code === "idle_check_failed");
      const snapshot = service.statusSnapshot();
      assert.equal(snapshot.restartPending || snapshot.updating || snapshot.desktopUpdating, false);
    }
    service.close();
  }
  assert.equal(calls, 0);
});

test("a double-click cannot race the first idle probe or switch a host restart to an external launch", async () => {
  const probe = Promise.withResolvers();
  const calls = [];
  const service = new UpdateService({
    ...daemon, canAutoUpdateIdle: () => probe.promise,
    onSupervisedRestart: (context) => calls.push(context),
    restartService: () => calls.push("wrong route"),
    onUnattendedRestart: () => calls.push("wrong fallback"),
  });
  const first = service.restartService();
  for (const operation of ["restartService", "applyUpdate", "applyDesktopUpdate"]) {
    await assert.rejects(service[operation](), { status: 409, code: "update_in_progress" });
  }
  probe.resolve(true);
  assert.equal((await first).status.restartPending, true);
  await waitUntil(() => calls.length);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].serviceKind, "looma-host");
  assert.equal(calls[0].managedService, true);
  service.close();
});

test("a stalled provider releases the managed restart lock after the idle probe timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const service = new UpdateService({
    ...daemon, canAutoUpdateIdle: () => new Promise(() => {}),
    onSupervisedRestart: () => assert.fail("Must not restart with unknown activity"),
  });
  const request = service.restartService();
  t.mock.timers.tick(4_000);
  await assert.rejects(request, { status: 503, code: "idle_check_failed" });
  assert.equal(service.statusSnapshot().restartPending, false);
  service.close();
});

test("late work and synchronous or asynchronous handoff failures clear restartPending, emit an error and allow retry", async () => {
  let idle = true;
  let attempts = 0;
  const events = [];
  const service = new UpdateService({
    ...daemon, canAutoUpdateIdle: () => idle,
    onSupervisedRestart: () => {
      attempts++;
      if (attempts === 1) throw new Error("sync failure");
      if (attempts === 2) return Promise.reject(new Error("async failure"));
    },
    onStatusChange: (snapshot) => events.push(snapshot),
  });
  for (const [stillIdle, expected] of [[false, /空闲/], [true, /sync failure/], [true, /async failure/]]) {
    await service.restartService();
    idle = stillIdle;
    await waitUntil(() => events.at(-1)?.phase === "error");
    assert.equal(events.at(-1).restartPending, false);
    assert.match(events.at(-1).phaseMessage, expected);
    idle = true;
  }
  assert.equal(attempts, 2);
  await service.restartService();
  service.close();
  await delay(25);
  assert.equal(attempts, 2, "closing the service must cancel the pending timer");
});

test("local host probe advertises reload, HTTP checks real work and stale boot, then hands off exactly once", async (t) => {
  const dataDir = await tempDir(t);
  const env = { ...daemon.env, HOME: dataDir, USERPROFILE: dataDir, AGENT_CONTROL_DISABLE_AUTOMATIONS: "1" };
  let handoffs = 0;
  const drain = Promise.withResolvers();
  const srv = await createAgentControlServer({
    host: "127.0.0.1", port: 0, env, dataDir, providers: [], disableRelay: true, disableTunnel: true,
    disableUpdateCheck: true, writeErrorLog: () => {},
    updateServiceOptions: {
      rootDir: dataDir, platform: "win32", restartDelayMs: 5,
      canAutoUpdateIdle: () => true,
      onSupervisedRestart: async () => { handoffs++; await drain.promise; },
    },
  });
  deferCleanup(t, () => srv.close());
  await srv.start();
  const probe = async (headers = {}) => {
    const response = await fetch(srv.url + "/health?lite=1", { headers });
    return { headers: response.headers, body: await response.json() };
  };
  const local = { "X-Cantor-Probe": "host" };
  const info = await probe(local);
  const { bootId } = info.body;
  assert.ok(bootId);
  assert.equal(info.headers.get("x-cantor-reload"), "supervised-node-v1");
  assert.equal((await probe()).headers.get("x-cantor-reload"), null);
  assert.equal((await probe({ ...local, "X-Forwarded-Proto": "https" })).headers.get("x-cantor-reload"), null);
  const restart = async (id = bootId) => {
    const response = await fetch(srv.url + "/api/update/restart", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ bootId: id }),
    });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await restart("previous")).body.error.code, "boot_changed");
  const started = once(srv.server, "request");
  const partial = http.request(srv.url + "/api/delivery/status", { method: "POST" });
  const complete = once(partial, "response");
  partial.write('{"clientRequestId":"synthetic"');
  await started;
  try {
    assert.equal((await restart()).body.error.code, "service_busy", "a request still uploading must not be interrupted");
  } finally {
    partial.end("}");
    (await complete)[0].resume();
  }
  const active = t.mock.method(srv.hub, "hasOngoingWork", () => true);
  assert.equal((await probe(local)).headers.get("x-cantor-work"), "busy");
  const busy = await restart();
  assert.equal(busy.status, 409);
  assert.equal(busy.body.error.code, "service_busy");
  assert.ok(busy.body.error.message);
  active.mock.restore();
  const desktop = t.mock.method(srv.hub, "providerList", () => [{
    id: "deepseek", desktopActivity: async () => new Map([["synthetic", {}]]),
  }]);
  assert.equal((await restart()).body.error.code, "service_busy");
  desktop.mock.restore();
  const telemetry = t.mock.method(srv.hub, "getTelemetry", async () => { throw new Error("unavailable"); });
  assert.equal((await restart()).body.error.code, "idle_check_failed");
  telemetry.mock.restore();
  assert.equal(handoffs, 0);
  const accepted = await restart();
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body.error));
  assert.equal(accepted.body.bootId, bootId);
  assert.equal(accepted.body.status.restartPending, true);
  await waitUntil(() => handoffs);
  assert.equal(handoffs, 1);
  try {
    const duringClose = await restart();
    assert.equal(duringClose.status, 503);
    assert.equal(duringClose.body.error.code, "service_restarting");
  } finally {
    drain.resolve();
  }
});
