import test from "node:test";
import assert from "node:assert/strict";
import { constants, generateKeyPairSync,publicEncrypt,verify } from "node:crypto";
import { mkdtemp,writeFile,readFile,rm,stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkServiceAccount,importAccount,loadSecret,pushFolder,storeSecret } from "../src/huawei-vault.mjs";
import { buildMessage,decryptRegistration,enroll,sendToPhone,serviceAssertion } from "../src/huawei-push.mjs";
import { pushStatus,setCloudPush,setWorkApproval,checkCloudAlerts,dispatchCloudAlert } from "../src/huawei-relay.mjs";
import { AttentionStore } from "../src/attention-store.mjs";

const pair=generateKeyPairSync("rsa",{modulusLength:2048});
const account={project_id:"123456789",sub_account:"lab-service",key_id:"test-key",
  private_key:pair.privateKey.export({format:"pem",type:"pkcs8"})};
const device={token:"synthetic-registration"};
const id="12345678-abcd-4123-9332-111111111111-3";
const seal=s=>publicEncrypt({key:pair.publicKey,oaepHash:"sha256"},Buffer.from(s)).toString("base64");

test("project-specific PS256 signature, 1h expiry, PSS salt and fixed audience",()=>{
  const [h,p,s]=serviceAssertion(account,1700000000000).split(".");
  assert.deepEqual(JSON.parse(Buffer.from(h,"base64url")),{typ:"JWT",kid:"test-key",alg:"PS256"});
  assert.deepEqual(JSON.parse(Buffer.from(p,"base64url")),{iat:1700000000,exp:1700003600,
    iss:"lab-service",aud:"https://oauth-login.cloud.huawei.com/oauth2/v3/token"});
  assert.ok(verify("sha256",Buffer.from(h+"."+p),{key:pair.publicKey,padding:constants.RSA_PKCS1_PSS_PADDING,
    saltLength:32},Buffer.from(s,"base64url")));
  assert.throws(()=>checkServiceAccount(account,"123456780"));
  assert.throws(()=>checkServiceAccount({...account,private_key:"invalid"},account.project_id));
});

test("private alert payload has no source, labels, chat content or supplied redirect",()=>{
  const payload=buildMessage(device.token,{id,source:"wechat",preview:"example-private",summary:"example-private",
    title:"example-private",body:"example-private",action:"example-private"});
  assert.doesNotMatch(JSON.stringify(payload),/wechat|example-private/);
  assert.deepEqual(payload.payload.notification.clickAction,{actionType:0,data:{openThreadId:"cantor-dot:"+id}});
  assert.equal(payload.pushOptions.testMessage,false);
  assert.equal(payload.payload.notification.category,"MARKETING");
  assert.equal(buildMessage(device.token,{test:true}).payload.notification.clickAction.data.openThreadId,"cantor-dot");
  for(const value of ["",null,"https://example.org","file:example",id+"\n"])assert.throws(()=>buildMessage(device.token,{id:value}));
});

test("Huawei requests use only the fixed HTTPS endpoint, never redirect or return private response fields",async()=>{
  const invoke=async(code,status=200)=>sendToPhone({account,device,options:{test:true},transport:async(url,init)=>{
    assert.equal(url,"https://push-api.cloud.huawei.com/v3/123456789/messages:send");
    assert.equal(init.redirect,"error");
    assert.equal(init.headers["push-type"],"0");
    assert.ok(init.headers.Authorization.startsWith("Bearer "));
    assert.equal(JSON.parse(init.body).pushOptions.testMessage,true);
    return new Response(JSON.stringify({code,msg:device.token,requestId:"unexpected"}),{status});
  }});
  const success=await invoke("80000000");assert.ok(success.accepted);
  assert.doesNotMatch(JSON.stringify(success),/synthetic|unexpected/);
  assert.equal((await invoke("80100000")).accepted,false);
  assert.equal((await invoke("80000000",401)).accepted,false);
});

test("local enrollment accepts OAEP envelopes, rejects malformed segments",()=>{
  const two=[seal("demo"),seal("-device")];
  assert.equal(decryptRegistration(two,account.private_key),"demo-device");
  for(const malformed of [[],["demo"],[false],two.concat(["!"]),[seal("x y")]]){
    assert.throws(()=>decryptRegistration(malformed,account.private_key));
  }
});

test("only new approved alerts reach Huawei, across simultaneous skill and host delivery",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"cantor-relay-test-"));
  let now=1700000000000;
  const a=new AttentionStore(dir,()=>now);
  const b=new AttentionStore(dir,()=>now);
  t.after(async()=>{a.close();b.close();await rm(dir,{recursive:true,force:true});});
  a.configure({wechat:true,qq:true,tray:false,generation:0});
  const scan=text=>a.scan({wechat:{status:"ok",count:1,recognized:1,readable:1,
    rows:[{name:"示例群",preview:text}]}},1);
  function decide(text,action="notify"){
    now+=1000;
    scan(text);
    const event=a.inbox()[0];
    const r=a.decide({...event,action,summary:"内部摘要"});
    return {id:r.id,revision:r.revision,alert:r.id+"-"+r.revision};
  }
  const sent=[];
  const options={send:async x=>{sent.push(x);return {accepted:true,status:200,code:"80000000"};}};
  await writeFile(join(dir,"mobile-notifications.json"),JSON.stringify({enabled:true}));
  scan("baseline");
  decide("before activation");
  await checkCloudAlerts(a,options);
  assert.deepEqual(sent,[]);
  now+=100;
  setCloudPush(a,true);
  assert.throws(()=>setCloudPush(a,true,"bypass"));
  decide("never relay","archive");
  const current=decide("confidential");
  await Promise.all([dispatchCloudAlert(a,current.alert,options),checkCloudAlerts(b,options)]);
  await checkCloudAlerts(b,options);
  assert.deepEqual(sent,[{id:current.alert,test:false,category:"MARKETING"}]);
  assert.equal(pushStatus(a).last.accepted,true);
  a.decide({...current,action:"snooze"},true);
  await checkCloudAlerts(a,options);
  assert.equal(sent.length,1);
  now+=3600001;
  await checkCloudAlerts(a,options);
  assert.equal(sent[1].id,current.id+"-2");
  const pending=decide("canceled");
  a.decide({...pending,action:"done"},true);
  await checkCloudAlerts(a,options);
  assert.equal(sent.length,2);
  await writeFile(join(dir,"mobile-notifications.json"),JSON.stringify({enabled:false}));
  const muted=decide("muted");
  assert.equal((await dispatchCloudAlert(a,muted.alert,options)).skipped,true);
  setCloudPush(a,false);
  assert.equal(pushStatus(a).enabled,false);
  await checkCloudAlerts(a,options);
  assert.equal(sent.length,2);
  a.purge(1);
  assert.equal(a.db.prepare("SELECT count(*) n FROM huawei_delivery").get().n,0);
});

test("WORK requires console approval, matching user-selected meeting, same subject and a confirmed change", async t=>{
  const dir=await mkdtemp(join(tmpdir(),"cantor-schedule-test-"));
  let clock=1700000000000;
  const db=new AttentionStore(dir,()=>clock);
  t.after(async()=>{db.close();await rm(dir,{recursive:true,force:true});});
  db.configure({wechat:true,qq:true,tray:false,generation:0});
  setCloudPush(db,true);
  assert.throws(()=>setCloudPush(db,true,"WORK"));
  const scan=(source,preview)=>{
    clock+=1000;
    return db.scan({[source]:{status:"ok",count:1,recognized:1,readable:1,
      rows:[{name:"某个群",preview}]}},1);
  };
  scan("wechat","first"); scan("qq","first");
  scan("wechat","项目例会原安排");
  const [anchor]=db.inbox();
  db.scheduleChoice({...anchor,label:"项目例会"});
  db.decide({...anchor,action:"archive"});
  assert.equal(db.page("history").items[0].scheduleLabel,"项目例会");
  const sent=[];
  async function dispatch(source,text,extra={}){
    scan(source,text);
    const item=db.readSignal(db.inbox()[0].id);
    if (source==="qq") assert.ok(!item.schedules);
    else assert.equal(item.schedules[0].id,anchor.id);
    const d=db.decide({...item,...extra,action:"notify",summary:"内部摘要"});
    await dispatchCloudAlert(db,d.id+"-"+d.revision,{allowed:()=>true,send:async input=>{
      sent.push(input.category);return {accepted:true,status:200,code:"80000000"};
    }});
  }
  const claim={scheduleId:anchor.id,scheduleChange:true};
  await dispatch("wechat","审核尚未通过",claim);
  setWorkApproval(db,true);
  await dispatch("qq","另一个应用",claim);
  await dispatch("wechat","只出现名称",{scheduleId:anchor.id});
  await dispatch("wechat","无授权编号",{scheduleChange:true});
  await dispatch("wechat","确认更改时间",claim);
  assert.deepEqual(sent,["MARKETING","MARKETING","MARKETING","MARKETING","WORK"]);
  const m=buildMessage(device.token,{id,category:"WORK"}).payload.notification;
  assert.equal(m.title,"日程变更提醒 · Cantor");
  assert.equal(m.body,"你关注的日程安排有变动，点此打开 Dot 查看。");
  db.scheduleChoice({id:anchor.id,revision:1,remove:true});
  assert.equal(db.db.prepare("SELECT count(*) n FROM schedule_matches").get().n,0);
  assert.equal(db.page("history").items[0].scheduleLabel,"");
});

test("Windows vault verifies the encrypted copy, never overwrites credentials or replaces an enrolled phone",
  // This end-to-end test starts multiple real PowerShell processes for DPAPI.
  // Keep each operation's production timeout, allow slow Windows hosts to run the entire sequence.
  {skip:process.platform!=="win32",timeout:120000},async t=>{
    const dir=await mkdtemp(join(tmpdir(),"cantor-push-test-"));
    t.after(()=>rm(dir,{recursive:true,force:true}));
    const file=join(dir,"test.json");
    await writeFile(file,JSON.stringify(account));
    await assert.rejects(importAccount(file,"123456780",dir));
    assert.ok((await stat(file)).isFile());
    await importAccount(file,account.project_id,dir);
    assert.equal(await stat(file).catch(()=>null),null);
    assert.equal((await loadSecret("service",dir)).project_id,account.project_id);
    assert.equal((await readFile(join(pushFolder(dir),"account.dpapi"))).includes("PRIVATE KEY"),false);
    await storeSecret("receiver",{key:account.private_key},dir);
    assert.ok((await enroll([seal(device.token)],dir)).registered);
    await assert.rejects(enroll([seal("different-device")],dir));
    assert.equal((await loadSecret("phone",dir)).token,device.token);
  });
