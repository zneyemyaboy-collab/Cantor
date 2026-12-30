import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { frame, nativeReader, extensionOrigin, serveDot } from "../src/dot-host.mjs";
import { newDotSession } from "../src/dot-session.mjs";
import { dotTrust } from "../src/dot-trust.mjs";
import { dotKey, makeDotClient, newDotRequestId } from "../public/dot-wire.js";
import { createDevice, normalizeDotPin, pairDot, reconnectDot } from "../public/dot-device.js";
import { parseDotPreview, previewCard, withDotSummary } from "../public/dot-preview.js";
import { isDotURL, validateTarget, isBackground } from "../dot-extension/scope.js";
import { putDotAway } from "../dot-extension/window-control.js";
import { createAgentControlServer } from "../src/server.mjs";
import { createRelayServer } from "../relay/relay-server.mjs";
import { AttentionStore } from "../src/attention-store.mjs";
import { dotNoticeRoute, parseDotNotice } from "../public/mobile-attention.js";

const fakeId = "cantor-dot-" + "a".repeat(24);
const fakeInstance = "instance";
function sample(waitMs=20,trust=null) {
  let now = 1;
  const events = [], ended = [];
  const s = newDotSession({ id: fakeId, instanceId: fakeInstance, write: e => events.push(e),
    end: reason => ended.push(reason), now: () => now, waitMs, trust });
  s.announce();
  const pin = events[0].pin;
  const app = { id: fakeId, enabledInstanceIds: [fakeInstance], capabilities: ["dot-v1:" + s.publicKey] };
  const packets = [];
  const send = async (_, data) => {
    packets.push(data);
    const value = await s.handle(data);
    if (!value) throw new Error("denied");
    return value;
  };
  return { s, pin, app, packets, events, ended, phone: () => makeDotClient(app, send),
    advance: n => { now += n; s.tick(); } };
}

test("Dot manifest limits origins, native messaging and code execution surface", async () => {
  const read = file => readFile(new URL("../dot-extension/" + file, import.meta.url), "utf8");
  const data = JSON.parse(await read("manifest.json"));
  assert.deepEqual(data.permissions.sort(), ["activeTab","nativeMessaging","scripting"]);
  assert.deepEqual(Object.keys(data.commands),["reserve-current-dot"]);
  assert.ok(!data.commands["reserve-current-dot"].global);
  for (const name of ["host_permissions","optional_permissions","content_scripts","externally_connectable","web_accessible_resources"])
    assert.equal(data[name], undefined);
  const id = createHash("sha256").update(Buffer.from(data.key, "base64")).digest("hex").slice(0,32)
    .replace(/./g, c => "abcdefghijklmnop"[parseInt(c,16)]);
  assert.equal(extensionOrigin, "chrome-extension://" + id + "/");
  for (const file of ["worker.js","window-control.js","page.js","panel.js"]) {
    assert.doesNotMatch(await read(file), /navigator\.clipboard|execCommand\(|\.focus\(|\bfetch\(|\.cookies\.|\.debugger\.|innerHTML\s*=|WebSocket|localStorage|sessionStorage|\beval\(/);
  }
  const valid = "https://chatgpt.com/dots/" + "a".repeat(64) + "~" + "b".repeat(32);
  assert.ok(validateTarget({id:22,status:"complete",url:valid}));
  for (const x of [valid+"/",valid+"#abc",valid+"?x",valid.replace("chatgpt.com","example.com"),valid.replace("dots/","c/"),valid.replace("https:", "http:")])
    assert.equal(isDotURL(x),false);
  for (const flag of ["incognito","discarded","pendingUrl"])
    assert.equal(validateTarget({id:22,status:"complete",url:valid,[flag]:true}),false);
});

test("Dot only accepts an unselected tab or a minimized, unfocused window and rejects split view", () => {
  const tab = { id:4, windowId:2, status:"complete", active:true,
    url:"https://chatgpt.com/dots/"+"a".repeat(64)+"~"+"b".repeat(32) };
  const win = { id:2, state:"normal", focused:false, type:"normal" };
  assert.equal(isBackground(tab,win),false);
  assert.equal(isBackground({...tab,active:false},win),true);
  assert.equal(isBackground({...tab,active:false,splitViewId:3},win),false);
  assert.equal(isBackground(tab,{...win,state:"minimized"}),true);
  assert.equal(isBackground(tab,{...win,state:"minimized",focused:true}),false);
  for (const patch of [{id:9},{type:"popup"},{incognito:true}])
    assert.equal(isBackground({...tab,active:false},{...win,...patch}),false);
  for (const patch of [{discarded:true},{pendingUrl:"x"},{status:"loading"},{url:"https://example.net"}])
    assert.equal(isBackground({...tab,active:false,...patch},win),false);
});

test("auto-hide never raises a window or minimizes unrelated tabs; navigation and local cancellation win", async () => {
  const target = {tabId:7, url:"https://chatgpt.com/dots/"+"a".repeat(64)+"~"+"b".repeat(32)};
  const initial = {id:7,url:target.url,windowId:12,active:true,index:0,status:"complete"};
  const win={id:12,type:"normal",state:"normal",focused:true};
  for (const scenario of [
    {expect:"moved",only:true}, {expect:"moved",only:false},
    {expect:"moved",only:false,tab:{index:3}},
    {expect:"hidden",only:false,tab:{active:false}},
    {expect:"hidden",only:true,win:{focused:false,state:"minimized"}},
    {expect:"manual",only:false,tab:{pinned:true}},
    {expect:"manual",only:false,tab:{groupId:0}},
    {expect:"manual",only:false,tab:{splitViewId:5}},
    {expect:"manual",only:true,win:{state:"fullscreen"}},
    {expect:"manual",only:true,win:{type:"popup"}},
    {expect:"changed",only:true,tab:{incognito:true}},
    {expect:"changed",only:true,after:{url:"https://example.org/"}},
    {expect:"cancelled",only:true,after:{windowId:99}},
    {expect:"cancelled",only:true,after:{index:1}},
    {expect:"cancelled",only:false,after:{active:false}},
    {expect:"cancelled",only:true,cancel:true}
  ]) {
    let reads=0;
    const calls=[];
    const api={
      tabs:{
        get:async id=>{assert.equal(id,7);reads++;return {...initial,...scenario.tab,...(reads>1?scenario.after:{})};},
        query:async options=>{assert.deepEqual(options,{windowId:12,index:1});return scenario.only?[]:[{id:16}];}
      },
      windows:{
        get:async id=>{assert.equal(id,12);return {...win,...scenario.win};},
        create:async options=>calls.push(["move",options]),
        update:async(id,options)=>calls.push(["minimize",id,options])
      }
    };
    assert.equal(await putDotAway(api,target,()=>!scenario.cancel || reads<2),scenario.expect);
    if (scenario.expect!=="moved") assert.deepEqual(calls,[]);
    else if(scenario.only)assert.deepEqual(calls,[["minimize",12,{state:"minimized"}]]);
    else assert.deepEqual(calls,[["move",{tabId:7,focused:false,state:"minimized",type:"normal"}]]);
  }
});

test("when Chrome ignores minimized on create, only the new rechecked single-tab window may be minimized", async () => {
  const target = {tabId:7,url:"https://chatgpt.com/dots/"+"a".repeat(64)+"~"+"b".repeat(32)};
  for (const variant of ["normal","already","shared","moved","cancelled","changed"]) {
    const tab={id:7,windowId:10,index:1,status:"complete",active:true,url:target.url};
    const calls=[];
    let live=true;
    const api={
      tabs:{get:async()=>({...tab}),query:async({windowId})=>{
        assert.equal(windowId,11);
        if (variant==="cancelled") live=false;
        return variant==="shared" ? [{id:8}] : [];
      }},
      windows:{
        get:async id=>({id,type:"normal",state:id===11&&variant==="already"?"minimized":"normal",focused:false}),
        create:async opts=>{
          assert.equal(opts.tabId,7); assert.equal(opts.focused,false);
          tab.windowId=variant==="moved"?22:11;tab.index=0;
          if(variant==="changed")tab.url="https://example.org";
          return {id:11};
        },
        update:async(id,patch)=>calls.push({id,patch})
      }
    };
    await putDotAway(api,target,()=>live);
    assert.deepEqual(calls,variant==="normal"?[{id:11,patch:{state:"minimized"}}]:[]);
  }
});

test("Dot standby stays local, issues a code only from the popup, and rechecks the window before one click", async t => {
  const signal = () => {
    const listeners = [];
    return { addListener:fn=>listeners.push(fn), emit:(...items)=>listeners.map(fn=>fn(...items)) };
  };
  const port = () => ({
    frames:[], onMessage:signal(), onDisconnect:signal(),
    postMessage(value) { this.frames.push(value); }, disconnect() { this.closed=true; }
  });
  const page=port(), native=port();
  const tab={id:7,index:0,windowId:9,url:"https://chatgpt.com/dots/"+"a".repeat(64)+"~"+"b".repeat(32),
    status:"complete",active:true,autoDiscardable:true};
  const win={id:9,type:"normal",state:"minimized",focused:false};
  const rt={id:"sample",onMessage:signal(),getURL:path=>"mock://"+path,connectNative:()=>native};
  const previous=globalThis.chrome;
  const mock=globalThis.chrome={
    runtime:rt,commands:{onCommand:signal()},action:{setBadgeText:async()=>{}},
    windows:{get:async id=>id===9?win:null,onFocusChanged:signal(),onBoundsChanged:signal()},
    tabs:{
      get:async id=>id===7?tab:null, update:async(id,patch)=>{assert.equal(id,7);Object.assign(tab,patch);},
      connect:(id,options)=>{assert.equal(id,7);assert.equal(options.documentId,"sample-doc");return page;},
      onUpdated:signal(),onRemoved:signal(),onReplaced:signal(),onActivated:signal(),onAttached:signal()
    },
    scripting:{executeScript:async options=>{
      assert.deepEqual(options.target,{tabId:7,frameIds:[0]});
      assert.equal(options.world,"ISOLATED");
      return [{frameId:0,documentId:"sample-doc",result:{label:"Example"}}];
    }}
  };
  const popup={id:rt.id,url:rt.getURL("panel.html")};
  const call=(action,tabId=7)=>new Promise(resolve=>rt.onMessage.emit({action,tabId},popup,resolve));
  const step=()=>new Promise(resolve=>setImmediate(resolve));
  t.after(async()=>{
    if(rt.onMessage.emit({action:"disconnect"},popup,()=>{}).length) await step();
    if(previous===undefined) delete globalThis.chrome; else globalThis.chrome=previous;
  });
  await import("../dot-extension/worker.js?test=standby");
  mock.commands.onCommand.emit("reserve-current-dot",{...tab,active:false});
  mock.commands.onCommand.emit("reserve-current-dot",{...tab,url:"https://example.com"});
  mock.commands.onCommand.emit("issue",tab);
  await step();assert.equal((await call("status")).bound,false);
  mock.commands.onCommand.emit("reserve-current-dot",tab);
  await step();assert.ok((await call("status")).bound);
  assert.ok((await call("reserve")).bound);
  assert.equal(tab.autoDiscardable,false);
  native.onMessage.emit({kind:"reserved",until:Date.now()+10000});
  page.onMessage.emit({kind:"view",state:"ready"});
  const standby=await call("status");
  assert.ok(standby.reservedUntil>Date.now()); assert.equal(standby.pin,"");
  rt.onMessage.emit({action:"issue"},{...popup,tab},()=>assert.fail("webpage must not activate"));
  page.onMessage.emit({kind:"issue"});
  native.onMessage.emit({kind:"paired"});
  assert.equal((await call("status")).paired,false);
  await step();
  assert.deepEqual(native.frames,[{kind:"reserve"}]);
  // A popup in another window can request a PIN, never retarget the selection.
  await call("issue",10); await call("issue",10);
  const scope=createHash("sha256").update(tab.url).digest("hex");
  assert.deepEqual(native.frames,[{kind:"reserve"},{kind:"bind",scope}]);
  native.onMessage.emit({kind:"pairing",pin:"12345678",pairUntil:Date.now()+10000});
  assert.equal((await call("status")).pin,"12345678");
  native.onMessage.emit({kind:"paired"});
  assert.equal((await call("status")).pin,"");
  const requestId="a".repeat(32);
  native.onMessage.emit({kind:"send",text:"example",requestId,expires:Date.now()+8000});
  await step();
  assert.equal(page.frames.find(f=>f.kind==="send").background,true);
  win.state="normal";
  mock.windows.onBoundsChanged.emit(win);
  page.onMessage.emit({kind:"verify",requestId});
  page.onMessage.emit({kind:"verify",requestId});
  await step();
  const approvals=page.frames.filter(f=>f.kind==="verified");
  assert.equal(approvals.length,1);
  assert.equal(approvals[0].background,false);
  const moves=[];
  mock.tabs.query=async()=>[];
  mock.windows.update=async(id,patch)=>{moves.push([id,patch]); Object.assign(win,patch);};
  const enter=()=>native.onMessage.emit({kind:"mobile",until:Date.now()+18000,entering:true});
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  page.onMessage.emit({kind:"mobile",until:Date.now()+18000,entering:true});
  await delay(250);
  assert.equal(moves.length,0,"no window action on pairing alone or untrusted page messages");
  enter(); native.onMessage.emit({kind:"mobile",until:0});await delay(250);
  assert.equal(moves.length,0,"leaving before the scheduled hide must cancel it");
  enter();await delay(300);
  assert.deepEqual(moves,[[9,{state:"minimized"}]]);
  win.state="normal";
  mock.windows.onFocusChanged.emit(9);
  await delay(560);
  assert.equal(moves.length,2,"a new foreground transition while controlling should hide again");
  win.state="normal";mock.windows.onBoundsChanged.emit(win);await delay(560);
  assert.equal(moves.length,2,"yield to repeated local restores");
  assert.ok((await call("status")).local);
  await call("return",10);
  await delay(300);assert.equal(moves.length,3);
  win.state="normal";enter();page.onMessage.emit({kind:"local"});await delay(250);
  assert.ok((await call("status")).local);assert.equal(moves.length,3);
  native.onMessage.emit({kind:"mobile",until:0});
  await call("return");await delay(250);assert.equal(moves.length,3);
  mock.tabs.onUpdated.emit(7,{status:"loading"});
  assert.ok(page.closed && native.closed && tab.autoDiscardable);
  assert.equal((await call("status")).bound,false);
});

test("native pipe framing tolerates split/coalesced messages, bounds allocation and rejects malformed frames", () => {
  const got=[];
  const data=Buffer.concat([frame({a:"测试"}),frame({b:2})]);
  const read=nativeReader(m=>got.push(m));
  read(data.subarray(0,2));read(data.subarray(2,8));read(data.subarray(8));
  assert.deepEqual(got,[{a:"测试"},{b:2}]);
  assert.throws(()=>read(Buffer.from([255,255,255,255])));
  assert.throws(()=>nativeReader(()=>{})(Buffer.from([1,0,0,0,123])));
});

test("Dot encrypted envelopes reject tampering, reflection, stale sessions and wrong responses", async () => {
  const a=dotKey(), b=dotKey(), c=dotKey();
  const data=a.seal(b.pub,{secret:"fixture message"});
  assert.equal(b.open(data,a.pub).secret,"fixture message");
  assert.doesNotMatch(JSON.stringify(data),/fixture message/);
  assert.throws(()=>a.open(data));
  assert.throws(()=>b.open(data,c.pub));
  assert.throws(()=>b.open({...data,box:data.box.slice(0,-5)+"AAA=="}));
  assert.throws(()=>a.seal(Buffer.alloc(32).toString("base64"),{}));
  b.close();assert.throws(()=>b.open(data));
  const {app,s,pin}=sample();
  let previous;
  const phone=makeDotClient(app,async(_,packet)=>previous??=await s.handle(packet));
  await phone.call("pair",{pin});
  await assert.rejects(phone.call("watch",{rev:-1}),/wrong response/);
  phone.close();s.close();
});

test("short-lived pairing, single phone, replay resistance and limited authorizations", async () => {
  const {s,pin,phone,events,packets,advance,ended}=sample();
  const owner=phone(), other=phone();
  await assert.rejects(other.call("watch",{rev:0}), /denied/);
  assert.equal((await owner.call("pair",{pin})).messages.length,0);
  const packet=packets.at(-1);
  assert.equal(await s.handle(packet),null);
  await assert.rejects(other.call("pair",{pin}),/denied/);
  await assert.rejects(other.call("watch"),/denied/);
  await assert.rejects(owner.call("native",{op:"open",url:"https://example.net"}),/denied/);
  assert.equal(events.filter(m=>m.kind==="send").length,0);
  advance(30*60000);
  assert.deepEqual(ended,["expired"]);
  await assert.rejects(owner.call("watch"),/denied/);
  const a=sample();
  a.advance(180000);
  assert.deepEqual(a.ended,["expired"]);
  const b=sample(), unpaired=b.phone();
  const wrong=b.pin==="11111111" ? "22222222" : "11111111";
  for(let i=0;i<4;i++) assert.equal((await unpaired.call("pair",{pin:wrong})).error,"pin");
  assert.deepEqual(await unpaired.call("pair",{pin:wrong}),{error:"locked",remaining:0});
  await assert.rejects(unpaired.call("pair",{pin:b.pin}),/denied/);
  assert.deepEqual(b.ended,["locked"]);
});

test("grouped digits preserve zeros, stale PIN packets cannot consume retries, a lost acknowledgement is recoverable", async ()=>{
  assert.equal(normalizeDotPin(" ００１２ ３４５６ "),"00123456");
  assert.equal(normalizeDotPin("0012-3456"),"00123456");
  assert.doesNotMatch(normalizeDotPin("000123456"),/^[0-9]{8}$/);
  const a=sample(), phone=a.phone();
  const bad=a.pin==="00000000"?"11111111":"00000000";
  assert.equal((await phone.call("pair",{pin:bad})).remaining,4);
  assert.equal(await a.s.handle(a.packets.at(-1)),null);
  assert.equal((await phone.call("pair",{pin:bad})).remaining,3);
  a.s.close();
  const b=sample(); let count=0;
  const lost=makeDotClient(b.app,async (_url,p)=>{
    const out=await b.s.handle(p);
    if (++count===1) throw new Error("lost reply");
    return out;
  });
  const reply=await pairDot(lost,{pin:b.pin});
  assert.equal(reply.rev,1);
  assert.equal(b.events.filter(x=>x.kind==="paired").length,1);
  assert.ok(!b.events.some(x=>x.kind==="send"));
  b.s.close();
});

test("a remembered device resumes after 23h, rejects other phones and expires after a fixed day",async()=>{
  const a=sample(5000),owner=a.phone(),creds=await createDevice();
  assert.equal(creds.privateKey.extractable,false);
  await assert.rejects(globalThis.crypto.subtle.exportKey("pkcs8",creds.privateKey));
  const registration=await owner.call("pair",{pin:a.pin,remember:true,device:creds.device});
  assert.equal(registration.resumable,true);
  assert.equal(registration.remembered,true);
  assert.equal(Object.keys(registration).includes("device"),false);
  // Simulate Chrome heartbeats throughout mobile inactivity.
  for (let i=0;i<23*240;i++) {a.s.fromBrowser({kind:"view",state:"ready"});a.advance(15000);}
  assert.deepEqual(a.ended,[]);
  const impostor=a.phone();
  await assert.rejects(reconnectDot(a.app,impostor,(await createDevice()).privateKey),/denied/);
  await assert.rejects(impostor.call("watch",{rev:-1}),/denied/);
  const restored=a.phone();
  const pending=owner.call("watch",{rev:(await owner.call("confirmPair")).rev});
  const oldRejected=assert.rejects(pending,/denied/);
  const reply=await reconnectDot(a.app,restored,creds.privateKey);
  assert.equal(reply.state,"ready");
  const oldProof=a.packets.at(-1);
  await oldRejected;
  assert.equal(await a.s.handle(oldProof),null);
  await assert.rejects(owner.call("send",{requestId:newDotRequestId(),text:"old device",rev:reply.rev}),/denied/);
  assert.equal((await restored.call("watch",{rev:-1})).state,"ready");
  assert.equal(a.events.filter(e=>e.kind==="send").length,0);
  for (let i=0;i<240;i++) {a.s.fromBrowser({kind:"view",state:"ready"});a.advance(15000);}
  assert.deepEqual(a.ended,["expired"]);
  await assert.rejects(restored.call("watch",{rev:-1}),/denied/);
});

test("long-term trust survives time, binds one phone and one Dot, and ends on explicit revocation",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"cantor-trust-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const load=()=>dotTrust(dir,fakeInstance,"a".repeat(64));
  const a=sample(20,load()), device=await createDevice(), p=a.phone();
  assert.equal((await p.call("pair",{pin:a.pin,permanent:true,remember:true})).error,"device");
  assert.equal((await p.call("pair",{pin:a.pin,permanent:true,remember:1,device:device.device})).error,"device");
  assert.equal(load().saved,undefined);
  const connected=await p.call("pair",{pin:a.pin,remember:true,permanent:true,device:device.device});
  assert.ok(connected.permanent&&connected.resumable);
  assert.equal(dotTrust(dir,"other","a".repeat(64)).saved,undefined);
  assert.equal(dotTrust(dir,fakeInstance,"b".repeat(64)).saved,undefined);
  assert.deepEqual(Object.keys(load().saved).sort(),["device","id","scope","v"]);
  for(let i=0;i<3000;i++){a.s.fromBrowser({kind:"view",state:"ready"});a.advance(60000);}
  const result=await reconnectDot(a.app,a.phone(),device.privateKey);
  assert.ok(result.permanent);
  const replay=a.packets.at(-1);
  a.s.close();
  const b=sample(20,load());
  assert.deepEqual(b.events,[{kind:"trusted"}]);
  assert.notEqual(a.s.publicKey,b.s.publicKey);
  assert.equal(await b.s.handle(replay),null);
  await assert.rejects(b.phone().call("pair",{pin:a.pin}),/denied/);
  await assert.rejects(reconnectDot(b.app,b.phone(),(await createDevice()).privateKey),/denied/);
  assert.equal(b.events.length,1);
  const owner=b.phone();
  assert.ok((await reconnectDot(b.app,owner,device.privateKey)).permanent);
  assert.equal(b.events[1].kind,"paired");
  assert.ok((await owner.call("end")).ended);
  assert.equal(load().saved,undefined);
  assert.equal((await reconnectDot(a.app,sample(20,load()).phone(),device.privateKey)).needsPin,true);
});

test("the registered Dot retains only its public phone key across restarts and PC revocation rotates the ID",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"cantor-scoped-"));
  let live;
  t.after(async()=>{await live?.close();await rm(dir,{recursive:true,force:true});});
  const events=[];
  const launch=async()=>{
    events.length=0;
    live=await serveDot({appsDir:join(dir,"apps"),instanceId:fakeInstance,scope:"a".repeat(64),
      write:e=>events.push(e),end:()=>{}});
    live.announce();
    return JSON.parse(await readFile(join(dir,"apps","cantor-dot.json"),"utf8"));
  };
  const post=app=>async(_,packet)=>{
    const res=await fetch(app.origin+"/api/dot",{method:"POST",headers:{"x-ac-proxied-app":app.id,
      "Content-Type":"application/json"},body:JSON.stringify(packet)});
    assert.equal(res.status,200);
    return res.json();
  };
  const first=await launch(),device=await createDevice();
  await makeDotClient(first,post(first)).call("pair",{pin:events[0].pin,permanent:true,remember:true,device:device.device});
  await live.close();
  const second=await launch();
  assert.equal(first.id,second.id);
  assert.ok(second.capabilities.includes("dot-bound-v1"));
  assert.equal(events[0].kind,"trusted");
  assert.ok((await reconnectDot(second,makeDotClient(second,post(second)),device.privateKey)).permanent);
  live.receive({kind:"revoke"});
  await live.close();
  const third=await launch();
  assert.notEqual(third.id,second.id);
  assert.equal(events[0].kind,"pairing");
  assert.equal(third.capabilities.includes("dot-bound-v1"),false);
});

test("device enrollment never accepts a malformed key or a previous tab's identity",async()=>{
  const a=sample(),p=a.phone(),creds=await createDevice();
  assert.deepEqual(await reconnectDot(a.app,a.phone(),creds.privateKey),{needsPin:true});
  assert.equal((await p.call("pair",{pin:a.pin,remember:true,device:"bogus"})).error,"device");
  await p.call("pair",{pin:a.pin,remember:true,device:creds.device});
  await assert.rejects(reconnectDot({...a.app,id:"different-binding"},a.phone(),creds.privateKey),/denied/);
  const q=a.phone();
  await q.call("challenge");
  a.advance(31000);
  await assert.rejects(q.call("resume",{signature:"A".repeat(86)+"=="}),/denied/);
  await p.call("end");
  await assert.rejects(reconnectDot(a.app,a.phone(),creds.privateKey),/denied/);
  const b=sample(),memory=b.phone();
  const registration=await memory.call("pair",{pin:b.pin,remember:true});
  assert.equal(registration.resumable,false);
  await assert.rejects(b.phone().call("challenge"),/denied/);
  b.s.close();
});

test("single-contact requests use cached previews only and alert summaries need explicit inclusion",()=>{
  assert.deepEqual(parseDotPreview("帮我看看微信里Alex的最新消息是什么？"),{kind:"latest",source:"wechat",name:"Alex"});
  assert.deepEqual(parseDotPreview("请查一下QQ里项目小组的最后一条消息"),{kind:"latest",source:"qq",name:"项目小组"});
  assert.equal(parseDotPreview("帮我写一段微信通知"),null);
  assert.equal(parseDotPreview("看看这个安排是否合适"),null);
  assert.match(previewCard({error:"missing"},"latest").body,/未打开微信/);
  const card=previewCard({item:{source:"qq",name:"示例",created:100,preview:"示例消息"}},"latest");
  assert.equal(card.summary,"");
  assert.equal(withDotSummary("我的问题",card.summary),"我的问题");
  const attached=withDotSummary("我的问题","测试摘要");
  assert.match(attached,/测试摘要/);
  assert.match(attached,/不操作应用/);
});
test("only an authenticated foreground watch signals activity, delayed old watches cannot undo a leave",async()=>{
  const {pin,app,s,phone,events,advance}=sample();
  const mobile=()=>events.filter(e=>e.kind==="mobile");
  const owner=phone();
  await owner.call("pair",{pin});
  await assert.rejects(phone().call("watch",{rev:-1}),/denied/);
  assert.deepEqual(mobile(),[]);
  await owner.call("watch",{rev:-1, tabId:99, cmd:"focus"});
  assert.deepEqual(mobile(),[{kind:"mobile",until:18001,entering:true}]);
  await owner.call("watch",{rev:0});
  assert.equal(mobile().length,1);
  advance(9000);await owner.call("watch",{rev:0});
  assert.equal(mobile().at(-1).entering,false);
  await owner.call("leave");assert.deepEqual(mobile().at(-1),{kind:"mobile",until:0});
  advance(1000);await owner.call("watch",{rev:-1});assert.equal(mobile().at(-1).entering,true);
  owner.close();s.close();
  const late=sample();
  let hold,delayed;
  const p=makeDotClient(late.app,async(_,packet)=>{
    if(hold) return new Promise(resolve=>{delayed=async()=>resolve(await late.s.handle(packet));});
    return late.s.handle(packet);
  });
  await p.call("pair",{pin:late.pin});
  await p.call("watch",{rev:-1});
  hold=true;const earlier=p.call("watch",{rev:-1});hold=false;
  await p.call("leave");await delayed();await earlier;
  assert.equal(late.events.at(-1).until,0);p.close();late.s.close();
});

test("one request, delayed verification, content updates and no resends or unrelated events", async () => {
  const {s,phone,events,packets,pin,advance}=sample(), p=phone();
  const requestId=newDotRequestId(),text="fictional prompt 🌱";
  let state=await p.call("pair",{pin});
  assert.equal((await p.call("send",{rev:state.rev,requestId,text})).error,"paused");
  s.fromBrowser({kind:"view",state:"ready",messages:[{role:"dot",text:"old secret"}]});
  state=await p.call("watch",{rev:state.rev});
  assert.deepEqual(state.messages,[]);
  for(const value of ["", "x".repeat(4001), "tab\0", {url:"https://example.net"}])
    assert.equal((await p.call("send",{rev:state.rev,requestId,text:value})).error,"invalid");
  const input={rev:state.rev,requestId,text};
  const waiting=p.call("watch",{rev:state.rev});
  state=await p.call("send",input);
  assert.equal((await waiting).lastSend.stage,"submitted");
  assert.equal(await s.handle(packets.at(-1)),null);
  assert.equal((await p.call("send",input)).error,"duplicate");
  assert.equal((await p.call("send",{...input,requestId:newDotRequestId()})).error,"paused");
  assert.doesNotMatch(JSON.stringify(packets),/fictional prompt/);
  assert.equal(events.filter(m=>m.kind==="send").length,1);
  s.fromBrowser({kind:"view",state:"busy",requestId,stage:"confirmed",messages:[{role:"me",text}]});
  state=await p.call("watch",{rev:state.rev});
  assert.equal(state.lastSend.stage,"confirmed");
  const change=p.call("watch",{rev:state.rev});
  s.fromBrowser({kind:"view",state:"ready",requestId,stage:"answered",
    messages:[{role:"me",text,href:"private"},{role:"dot",text:"sample",html:"never forwarded"}]});
  state=await change;
  assert.deepEqual(state.messages,[{role:"me",text},{role:"dot",text:"sample"}]);
  assert.equal((await p.call("watch",{rev:state.rev})).unchanged,true);
  await p.call("send",{...input,requestId:newDotRequestId(),rev:state.rev});
  advance(16000);
  assert.equal((await p.call("watch",{rev:state.rev})).lastSend.stage,"uncertain");
  s.fromBrowser({kind:"view",state:"ready"});
  const blocked=await p.call("watch",{rev:-1});
  assert.equal(blocked.state,"uncertain");
  assert.equal(blocked.lastSend.reason,"noEcho");
  assert.equal((await p.call("send",{rev:blocked.rev,text,requestId:newDotRequestId()})).error,"paused");
  assert.equal(events.filter(m=>m.kind==="send").length,2);
  await p.call("end");
});

test("loopback bridge rejects direct HTTP, foreign sites and stale registry entries, preserves other files", async t => {
  const dir=await mkdtemp(join(tmpdir(),"cantor-dot-local-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const opts={appsDir:dir,instanceId:fakeInstance,write:()=>{},end:()=>{}};
  const marker=join(dir,"cantor-dot.json");
  await writeFile(marker,"{}");
  await assert.rejects(serveDot(opts));
  assert.equal(await readFile(marker,"utf8"),"{}");
  await writeFile(marker,JSON.stringify({cantorDot:1,pid:2147483646,origin:"http://127.0.0.1:4000",id:fakeId}));
  const h=await serveDot(opts);
  try {
    await assert.rejects(serveDot(opts));
    const request=(headers={},body="{}")=>fetch(h.origin+"/api/dot",{method:"POST",headers,body});
    const proxy={"x-ac-proxied-app":h.id,"Content-Type":"application/json"};
    assert.equal((await request()).status,403);
    assert.equal((await request({...proxy,"Sec-Fetch-Site":"cross-site"})).status,403);
    assert.equal((await request(proxy)).status,403);
    assert.equal((await request(proxy,"x".repeat(37000))).status,413);
    assert.equal((await request({"x-ac-proxied-app":h.id})).status,415);
    assert.equal((await fetch(h.origin+"/api/dot",{headers:proxy})).status,404);
  } finally {await h.close();}
  assert.deepEqual(await readdir(dir),[]);
});

test("Mock browser CLI drives actual native host through a clean Cantor proxy without model providers", async t=>{
  const dir=await mkdtemp(join(tmpdir(),"cantor-dot-cli-"));
  const host=await createAgentControlServer({port:0,dataDir:dir,providers:[],disableRelay:true,disableTunnel:true,
    disableUpdateCheck:true,disableTelemetry:true,env:{HOME:dir,USERPROFILE:dir,AGENT_CONTROL_DISABLE_SEARCH_INDEX:"1",AGENT_CONTROL_DISABLE_AUTOMATIONS:"1",AGENT_CONTROL_AUTO_TUNNEL:"0"}});
  await host.start();
  const child=spawn(process.execPath,[fileURLToPath(new URL("../scripts/dot-native.mjs",import.meta.url)),extensionOrigin],
    {windowsHide:true,stdio:["pipe","pipe","pipe"],env:{SystemRoot:process.env.SystemRoot,AGENT_CONTROL_DATA_DIR:dir,PORT:new URL(host.url).port}});
  const exit=once(child,"exit");
  t.after(async()=>{
    if(child.exitCode===null){child.stdin.end();await exit;}
    await host.close();await rm(dir,{recursive:true,force:true});
  });
  const events=[];
  const message=()=>new Promise((resolve,reject)=>{
    const next=()=>{if(events.length) {clearTimeout(timer);resolve(events.shift());}else child.once("native",next);};
    const timer=setTimeout(()=>reject(new Error("no native response")),7000);
    next();
  });
  child.stdout.on("data",nativeReader(m=>{events.push(m);child.emit("native");}));
  child.stdin.write(frame({kind:"reserve"}));
  const reserved=await message();
  assert.equal(reserved.kind,"reserved");
  // Windows child and parent clocks may differ by a few ms. Check the
  // interval against the clock that actually starts and enforces it.
  assert.equal(reserved.until-reserved.at,1800000);
  assert.ok(reserved.until>Date.now());
  assert.equal(reserved.pin,undefined);
  assert.equal((await (await fetch(host.url+"/api/apps")).json()).apps.some(a=>a.id.startsWith("cantor-dot-")),false);
  child.stdin.write(frame({kind:"bind",scope:"b".repeat(64)}));
  const init=await message();assert.equal(init.kind,"pairing");
  const apps=await (await fetch(host.url+"/api/apps")).json();
  const app=apps.apps.find(a=>a.id.startsWith("cantor-dot-"));
  assert.ok(app);
  assert.ok(app.capabilities.includes("dot-device-v1"));
  assert.ok(app.capabilities.includes("dot-trust-v1"));
  assert.ok(app.capabilities.includes("dot-preview-v1"));
  const post=async(path,body)=>{
    const res=await fetch(host.url+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    assert.equal(res.status,200);assert.match(res.headers.get("cache-control"),/no-store/);
    const text=await res.text();assert.doesNotMatch(text,/fixture prompt|fixture answer/);
    return JSON.parse(text);
  };
  const phone=makeDotClient(app,post);
  await phone.call("pair",{pin:init.pin});
  assert.equal((await message()).kind,"paired");
  const db=new AttentionStore(dir);
  db.configure({generation:0,wechat:true,qq:false,tray:false});
  const latest={kind:"latest",source:"wechat",name:"演示联系人"};
  const lookup=(query=latest)=>phone.call("preview",{query});
  const scan=preview=>db.scan({wechat:{status:"ok",count:1,recognized:1,readable:1,
    rows:[{name:latest.name,preview}]}},1);
  scan("不导入基线");
  assert.equal((await lookup()).error,"missing");
  scan("虚构晚会推迟");
  assert.equal((await lookup()).item.preview,"虚构晚会推迟");
  assert.equal((await lookup({...latest,name:"演示"})).error,"missing");
  assert.equal((await lookup({...latest,source:"qq"})).error,"paused");
  assert.equal(db.status().lastRead,null);
  assert.equal(db.status().lastDecision,null);
  const [item]=db.inbox();
  db.decide({...item,action:"notify",summary:"请核对晚会时间"});
  const route=dotNoticeRoute(db.alerts()[0].id);
  const request={kind:"alert",id:parseDotNotice(route)};
  assert.ok(request.id);
  assert.equal(parseDotNotice("cantor-dot:../other"),null);
  const alert=await lookup(request);
  assert.equal(alert.item.summary,"请核对晚会时间");
  assert.equal(alert.item.preview,undefined);
  db.decide({id:item.id,revision:1,action:"done"},true);
  assert.equal((await lookup(request)).error,"gone");
  db.configure({generation:1,wechat:false,qq:false,tray:false});
  assert.equal((await lookup()).error,"paused");
  db.close();
  assert.equal(events.filter(e=>e.kind==="send").length,0);
  child.stdin.write(frame({kind:"view",state:"ready"}));
  const v=await phone.call("watch",{rev:1});
  const foreground=await message();
  assert.equal(foreground.kind,"mobile");assert.equal(foreground.entering,true);
  const requestId=newDotRequestId();
  const sent=await phone.call("send",{rev:v.rev,requestId,text:"fixture prompt"});
  assert.equal((await message()).text,"fixture prompt");
  const result=phone.call("watch",{rev:sent.rev});
  child.stdin.write(frame({kind:"view",state:"ready",stage:"answered",requestId,messages:[{role:"dot",text:"fixture answer"}]}));
  assert.equal((await result).messages[0].text,"fixture answer");
  assert.equal((await phone.call("end")).ended,true);
  assert.equal((await exit)[0],0);
  assert.ok(!(await readdir(join(dir,"apps"))).includes("cantor-dot.json"));
});

test("an isolated relay pairs once and forwards encrypted watches and sends on the selected instance", async t => {
  const root = await mkdtemp(join(tmpdir(), "dot-loopback-"));
  const relayKey = newDotRequestId();
  const relay = createRelayServer({ host: "127.0.0.1", port: 0, relayKey, dataPath: join(root, "relay.json") });
  const dir = join(root, "desktop");
  const server = await createAgentControlServer({ port: 0, dataDir: dir, providers: [], disableRelay: false,
    disableTunnel: true, disableUpdateCheck: true, disableTelemetry: true,
    env: { HOME: dir, USERPROFILE: dir, AGENT_CONTROL_DISABLE_SEARCH_INDEX: "1",
      AGENT_CONTROL_DISABLE_AUTOMATIONS: "1", AGENT_CONTROL_AUTO_TUNNEL: "0" } });
  let local;
  t.after(async () => {
    await local?.close();
    await server.close();
    await relay.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  await relay.start();
  await server.start();
  const events = [];
  const instanceId = server.identity.instanceId;
  local = await serveDot({ appsDir: join(dir, "apps"), instanceId, write: e => events.push(e), end() {} });
  local.announce();
  const post = (url, data, extra = {}) => fetch(url, { redirect: "error", method: "POST",
    headers: { "Content-Type": "application/json", ...extra }, body: JSON.stringify(data), signal: AbortSignal.timeout(6000) });
  const invite = await post(relay.url + "/admin/invites", { label: "Test" }, { "X-Relay-Key": relayKey });
  assert.equal(invite.status, 201);
  const { inviteCode } = await invite.json();
  const pair = await post(server.url + "/api/remote/pair", { inviteCode, relayUrl: relay.url, label: "Test" });
  assert.equal(pair.status, 200);
  const pairInfo = await pair.json();
  for (let i = 0; i < 80; i++) {
    if ((await (await fetch(server.url + "/api/remote")).json()).connected) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const base = relay.url + "/i/" + instanceId;
  const appsUrl = base + "/api/apps";
  assert.equal((await fetch(appsUrl)).status, 401);
  const owner = await fetch(pairInfo.pairUrl, { redirect: "manual" });
  assert.equal(owner.status, 302);
  const headers = { Cookie: owner.headers.get("set-cookie").split(";")[0] };
  const apps = await (await fetch(appsUrl, { headers })).json();
  const app = apps.apps.find(item => item.id === local.id);
  assert.ok(app);
  let calls = 0;
  const phone = makeDotClient(app, async (path, packet) => {
    assert.equal(path, "/apps/" + local.id + "/api/dot");
    assert.doesNotMatch(JSON.stringify(packet), /relay fixture/);
    const response = await post(base + path, packet, headers);
    assert.equal(response.status, 200);
    calls++;
    const raw = await response.text();
    assert.doesNotMatch(raw, /relay fixture/);
    return JSON.parse(raw);
  });
  local.receive({ kind: "view", state: "ready" });
  const connected = await phone.call("pair", { pin: events[0].pin });
  const requestId = newDotRequestId();
  const watch = phone.call("watch", { rev: connected.rev });
  const command = await phone.call("send", { requestId, text: "relay fixture", rev: connected.rev });
  assert.equal((await watch).lastSend.requestId, requestId);
  assert.equal(command.lastSend.stage, "submitted");
  assert.equal(events.filter(e => e.kind === "send").length, 1);
  local.receive({ kind: "view", state: "ready", requestId, stage: "answered",
    messages: [{ role: "dot", text: "relay fixture reply" }] });
  assert.equal((await phone.call("watch", { rev: command.rev })).messages[0].text, "relay fixture reply");
  assert.equal((await phone.call("end")).ended, true);
  assert.equal(calls, 5);
});
