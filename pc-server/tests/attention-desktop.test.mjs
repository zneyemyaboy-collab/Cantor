import test from "node:test";
import assert from "node:assert/strict";
import { createDesktopGuard } from "../src/attention-desktop.mjs";

// No real desktop, prompts, network or credentials in these tests.
function fixture() {
  const f={time:1000000,observed:"running",allow:true,launch:"started",calls:[],saved:null};
  f.create=()=>createDesktopGuard({
    now:()=>f.time,load:async()=>f.saved,save:async h=>{f.saved=h;},
    stillEnabled:async()=>f.allow,
    probe:async action=>{
      f.calls.push(action);
      return action==="Probe"?f.observed:f.launch;
    }
  });
  f.step=f.create();
  f.tick=async (ms=30000,enabled=true)=>{f.time+=ms;return (await f.step(enabled)).state;};
  f.starts=()=>f.calls.filter(action=>action==="Start").length;
  return f;
}

test("running ChatGPT is left alone; a fresh absence needs a second sample",async()=>{
  const f=fixture();
  assert.equal(await f.tick(),"running");
  f.observed="missing";
  assert.equal(await f.tick(),"waiting");
  assert.equal(await f.tick(29999),"waiting");
  assert.equal(f.starts(),0);
  assert.equal(await f.tick(1),"started");
  f.observed="running";
  assert.equal(await f.tick(),"running");
  assert.equal(f.starts(),1);
  assert.deepEqual(Object.keys(f.saved).sort(),["checkedAt","lastAttempt","state"]);
});

test("login, temporary exit, unknown status, sleep and pause do not cause accidental launches",async()=>{
  const f=fixture();
  f.observed="missing";
  assert.equal(await f.tick(),"waiting");
  for (const s of ["running","unknown","unavailable"]) {
    f.observed=s;
    assert.equal(await f.tick(),s);
    f.observed="missing";
    assert.equal(await f.tick(),"waiting");
  }
  assert.equal(await f.tick(120000),"waiting");
  const n=f.calls.length;
  assert.equal(await f.tick(30000,false),"paused");
  assert.equal(f.calls.length,n);
  assert.equal(await f.tick(),"waiting");
  f.allow=false;
  assert.equal(await f.tick(),"paused");
  assert.equal(f.starts(),0);
  f.allow=true;
  assert.equal(await f.tick(),"waiting");
  assert.equal(await f.tick(),"started");
});

test("a failed start is limited even across a watchdog replacement; concurrent checks coalesce",async()=>{
  const f=fixture();
  f.observed="missing"; f.launch="unknown";
  await f.tick();
  f.time+=30000;
  await Promise.all([f.step(true),f.step(true),f.step(true)]);
  assert.equal(f.starts(),1);
  f.step=f.create();
  for(let i=0;i<9;i++) assert.equal(await f.tick(),"cooldown");
  assert.equal(f.starts(),1);
  assert.equal(await f.tick(),"waiting");
  f.launch="starting";
  assert.equal(await f.tick(),"starting");
  assert.equal(f.starts(),2);
});

test("another launch winning the final check is respected",async()=>{
  const f=fixture();
  f.observed="missing"; f.launch="running";
  assert.equal(await f.tick(),"waiting");
  assert.equal(await f.tick(),"running");
  f.observed="running";
  assert.equal(await f.tick(),"running");
  assert.equal(f.starts(),1);
});
