import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import test from "node:test";
import { buildMessage } from "../src/huawei-push.mjs";
import { parseDotNotice } from "../public/mobile-attention.js";
import { profileInfo, target } from "../scripts/harmony-build.mjs";

const read = name => readFile(new URL("../../harmony-app/"+name,import.meta.url),"utf8");
const ets = name => read("entry/src/main/ets/"+name+".ets");
const route = stripTypeScriptTypes((await ets("model/NoticeRoute")).replace(/^export /gm,""));
const index = await ets("pages/Index");
const entry = await ets("entryability/EntryAbility");
const push = await ets("model/CantorPush");
const id = "12345678-abcd-4123-9332-111111111111-3";
const noticeRoute = vm.runInNewContext(route + "\nnoticeRoute");
const turn = () => new Promise(done=>setImmediate(done));

test("the registered bundle is the full app and handles its own cold and warm starts", async () => {
  const app = JSON.parse(await read("AppScope/app.json5")).app;
  const meta = JSON.parse(await read("entry/src/main/module.json5")).module;
  const labels = JSON.parse(await read("entry/src/main/resources/base/element/string.json")).string;
  assert.equal(app.bundleName,target);
  assert.ok(app.versionCode>1000101);
  assert.equal(labels.find(item=>item.name==="EntryAbility_label").value,"Cantor");
  assert.equal(meta.abilities.length,1);
  const actions = meta.abilities[0].skills.flatMap(skill=>skill.actions);
  for(const suffix of ["home","sendData","viewData"]) assert.ok(actions.includes("ohos.want.action."+suffix));
  assert.ok(meta.requestPermissions.some(p=>p.name==="ohos.permission.GET_NETWORK_INFO"));
  assert.match(index,/new CantorPush\(\)/);
  assert.match(index,/ConnectionManagerModal\(\)/);
  assert.match(index,/Web\(\{/);
  assert.equal(entry.match(/this\.handleIncomingWant\(want\)/g)?.length,2);
  assert.doesNotMatch(entry + index + push,/com\.agentremote\.harmony|openOriginal|Cantor 推送版/);
  assert.doesNotMatch(push,/loadUrl|runJavaScript|postMessage|\.fetch\(/);
});

test("real payload shapes lead to Dot and malformed routes never reconfigure the PC", () => {
  const methods=entry.slice(entry.indexOf("  private handleIncomingWant"),entry.indexOf("  private ensureSharedInboxDir"));
  const writes=[];
  const ctx={noticeRoute,hilog:{info(){}},LOG_DOMAIN:0,LOG_TAG:"test",
    AppStorage:{setOrCreate:(key,value)=>writes.push([key,value])}};
  const ability=vm.runInNewContext(stripTypeScriptTypes("class A {"+methods+"} new A()"),ctx);
  for(const data of [{test:true},{id},{id,category:"WORK"}]){
    const {openThreadId}=buildMessage("fixture",data).payload.notification.clickAction.data;
    ability.handleIncomingWant({parameters:{openThreadId,pairUrl:"https://example.invalid/"}});
    assert.deepEqual(writes.splice(0),[["pendingThreadId",openThreadId]]);
    assert.equal(parseDotNotice(openThreadId), data.id||"");
  }
  for(const bad of ["cantor-dot:","cantor-dot:javascript:alert(1)","cantor-dot:"+id+"#fragment",
    "cantor-dot:" + id + "\nconnect", "cantor-dotX","t".repeat(1025)]){
    ability.handleIncomingWant({parameters:{openThreadId:bad,pairUrl:"https://example.invalid"}});
  }
  assert.deepEqual(writes,[]);
  assert.equal(noticeRoute("codex:local:fixture"),"codex:local:fixture");
  ability.handleIncomingWant({parameters:{pairUrl:"https://example.invalid/"}});
  assert.deepEqual(writes,[["pendingPairUrl","https://example.invalid/"]]);
});

test("an early tap waits for the paired page, ignores stale results and consumes a successful route once", async()=>{
  const timers=new Map(), pending=[];
  const code=index.slice(index.indexOf("  private deliverPendingThreadToWeb"),index.indexOf("  private notifyWebNotificationPermission"));
  const page=vm.runInNewContext(stripTypeScriptTypes("class P {"+code+"} new P()"),{
    clearTimeout:k=>timers.delete(k),setTimeout:fn=>{timers.set(1,fn);return 1;},
    hilog:{info(){}},WEB_LOG_DOMAIN:0,NOTICE_LOG_TAG:"test",profileBase:p=>p.origin
  });
  Object.assign(page,{noticeRetry:-1,noticeGeneration:0,pageGeneration:1,webAttached:true,pageLoaded:false,
    activeProfile:{origin:"https://example.invalid"},currentPageUrl:"https://example.invalid/m",
    pendingThreadId:"cantor-dot",webController:{runJavaScript:s=>new Promise(done=>pending.push({s,done}))}});
  page.deliverPendingThreadToWeb();
  page.pageLoaded=true;
  page.currentPageUrl="https://other.invalid/m";
  page.deliverPendingThreadToWeb();
  assert.equal(pending.length,0);
  page.currentPageUrl=page.activeProfile.origin+"/m?theme=dark";
  page.deliverPendingThreadToWeb();
  pending.shift().done("0"); await turn();
  assert.equal(timers.size,1);
  timers.get(1)();timers.clear();
  page.pendingThreadId="cantor-dot:"+id;
  page.deliverPendingThreadToWeb();
  pending.shift().done("1");await turn();
  assert.equal(page.pendingThreadId,"cantor-dot:"+id);
  assert.ok(pending[0].s.includes("cantor-dot:"+id));
  pending.shift().done("1");await turn();
  page.deliverPendingThreadToWeb();
  assert.equal(pending.length,0);
  assert.equal(page.pendingThreadId,"");
  assert.equal(timers.size,0);
});

test("push does not ask for permission on launch or publish a token to a web page",async()=>{
  let prompts=0, registrations=0;
  const code=stripTypeScriptTypes(push.replace(/^import .+$/gm,"").replace(/^export /gm,""));
  const p=vm.runInNewContext(code+"\nnew CantorPush()",{
    notificationManager:{isNotificationEnabledSync:()=>false,requestEnableNotification:async()=>{prompts++;}},
    pushService:{getToken:async()=>{registrations++;return "fake";}},hilog:{warn(){}}
  });
  p.receiver="synthetic";
  assert.match(await p.start({},false),/需允许/);
  assert.equal(prompts,0);
  assert.match(await p.start({},true),/请在系统中允许/);
  assert.equal(prompts,1);
  assert.equal(registrations,0);
});

test("a different bundle, release profile or missing device must not be accepted for debug enrollment",()=>{
  const fixture={ "version-name":"2.0.0", type:"debug","bundle-info":{"bundle-name":target},
    "debug-info":{"device-ids":["a".repeat(64)]} };
  const check=info=>profileInfo(Buffer.from(JSON.stringify(info)),target,Buffer.alloc(0));
  for(const change of [{type:"release"},{"bundle-info":{"bundle-name":"com.example.foreign"}},
    {"debug-info":{"device-ids":[]}},{"debug-info":{"device-ids":["x"]}}]) {
    assert.throws(()=>check({...fixture,...change}),/matching, device-bound/);
  }
});
