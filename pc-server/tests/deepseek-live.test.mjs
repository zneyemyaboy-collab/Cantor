import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { APP_ID, serveBalance } from "../src/deepseek-balance-extension.mjs";
import { createHarnessReader } from "../src/deepseek-balance.mjs";
import { proxyLocalApp } from "../src/local-apps.mjs";

function fakeChild(reply) {
  const child = new EventEmitter();
  Object.assign(child, {
    connected: true, exitCode: null, ref() {}, unref() {},
    kill() { this.disconnect(); },
    disconnect() { this.exitCode = 0; this.connected = false; this.emit("disconnect"); },
    send(msg, done) {
      done(null);
      reply?.(msg, line => this.emit("message", { type: "cantor:balance-result", id: msg.id, line }));
    },
  });
  setImmediate(() => child.emit("message", { type: "cantor:balance-ready" }));
  return child;
}

test("reads share one in-flight request, query again on the warm host and release the idle child", async () => {
  let starts = 0, calls = 0, child;
  const read = createHarnessReader({ start: () => {
    starts++;
    child = fakeChild((msg, send) => send("CANTOR_BALANCE CNY 1.24 " + (1700000000000 + ++calls)));
    return child;
  }, idleMs: 35 });
  const load = () => read({id:"default"}, {}, "/example");
  const [a, b] = await Promise.all([load(), load()]);
  assert.equal(a, b);
  assert.equal(a.updatedAt, 1700000000001);
  assert.equal((await load()).updatedAt, a.updatedAt + 1);
  assert.equal(calls, 2);
  assert.equal(starts, 1);
  await new Promise(done => setTimeout(done, 80));
  assert.equal(child.connected, false);
  await load();
  assert.equal(starts, 2);
  read.close();
});

test("a late IPC reply cannot replace the next value after a timeout or account switch", async () => {
  let late, child;
  const read = createHarnessReader({ start: () => {
    child = fakeChild((msg, send) => { if (!late) late = send; else send("CANTOR_BALANCE CNY 7.89 1700000000123"); });
    return child;
  }, timeoutMs: 80 });
  const profile = {id: "default"};
  assert.equal(await read(profile, {}, "/a"), null);
  assert.equal(child.connected, false);
  const current = read(profile, {}, "/b");
  late("CANTOR_BALANCE CNY 100.00 1700000000001");
  assert.equal((await current).totalBalance, "7.89");
  const old = child;
  const newRead = read(profile, {}, "/c");
  assert.equal(old.connected, false);
  assert.ok(await newRead);
  read.close();
});

test("the local app is instance scoped, never exports credentials, and never reports stale or failed reads as live", async t => {
  const appsDir = await mkdtemp(join(tmpdir(), "cantor-balance-test-"));
  const instanceId = "example-instance";
  let now = 1700000000000, calls = 0, failure = false;
  const read = async () => {
    calls++;
    await new Promise(done => setTimeout(done, 40));
    return { provider: "deepseek", profileId: "default", source: "dsh-usage",
      accountLabel: "unrelated", balanceRefreshed: true, stale: failure,
      credits: { currency:"CNY", totalBalance:"5.78", updatedAt: Math.floor(now/1000) } };
  };
  const app = await serveBalance({ appsDir, instanceId, read, now: () => now });
  const gw = createServer((req,res) => {
    const url = new URL(req.url, "http://localhost");
    void proxyLocalApp(req, res, url, appsDir, { instanceId: url.search ? "wrong" : instanceId });
  });
  gw.listen(0, "127.0.0.1");
  await once(gw, "listening");
  t.after(async () => {
    gw.close();
    gw.closeAllConnections();
    await app.close();
    await rm(appsDir, {recursive:true,force:true});
  });
  const base = `http://127.0.0.1:${gw.address().port}/apps/${APP_ID}`;
  const path = base + "/api/balance";
  const post = (ifStale, target=path, instance=instanceId) => fetch(target, {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({instanceId:instance, ifStale})
  });
  assert.equal((await post(true, app.origin + "/api/balance")).status, 403);
  assert.equal((await post(true, path + "?wrong")).status, 404);
  assert.equal((await post(false, path, "other")).status, 400);
  assert.equal((await fetch(path)).status, 404);
  assert.equal(calls, 0);
  const [a,b] = await Promise.all([post(false),post(false)]);
  const row = await a.json();
  assert.equal(calls,1);
  assert.deepEqual(row, await b.json());
  assert.deepEqual(Object.keys(row).sort(), ["currency","instanceId","ok","totalBalance","updatedAt"]);
  assert.ok(row.ok);
  await post(true);
  assert.equal(calls,1);
  now += 61_000;
  assert.equal((await (await post(true)).json()).updatedAt, row.updatedAt + 61);
  failure = true;
  const failed = await (await post(false)).json();
  assert.equal(failed.ok, false);
  assert.equal(failed.totalBalance, undefined);
  await app.close();
  assert.deepEqual(await readdir(appsDir), []);
});

test("switching the official account on the same machine drops the warm Harness process", async () => {
  const workers = [];
  const read = createHarnessReader({ start: () => {
    const child = fakeChild((_, send) => send("CANTOR_BALANCE CNY 0.44 1700000001000"));
    workers.push(child);
    return child;
  }});
  const query = accountId => read({ id: "default", account: {accountId} }, {}, "/demo");
  await query("first");
  await query("second");
  assert.equal(workers.length, 2);
  assert.equal(workers[0].connected, false);
  read.close();
});
