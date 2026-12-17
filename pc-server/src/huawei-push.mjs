// Huawei Push Kit V3. All message text is defined here. No chat title,
// decision text, source, attachment, phone identifier or API result is logged.
import { constants, createHash, privateDecrypt, sign, randomInt } from "node:crypto";
import { loadSecret, storeSecret, checkServiceAccount } from "./huawei-vault.mjs";

const encode = data => Buffer.from(JSON.stringify(data)).toString("base64url");
const routeId=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}-[1-9][0-9]{0,9}$/;
const audience="https://oauth-login.cloud.huawei.com/oauth2/v3/token";
export function serviceAssertion(account,now=Date.now()){
  const iat=Math.floor(now/1000);
  const payload=encode({kid:account.key_id,typ:"JWT",alg:"PS256"})+"."+
    encode({aud:audience,iss:account.sub_account,iat,exp:iat+3600});
  const signature=sign("sha256",Buffer.from(payload),{key:account.private_key,
    padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32});
  return payload+"."+signature.toString("base64url");
}

export function decryptRegistration(sealed,key){
  if(!Array.isArray(sealed)||!sealed.length||sealed.length>64) throw Error("Invalid registration");
  const chunks=[];
  try{
    for(const segment of sealed) {
      if(typeof segment!=="string"||!/^[\w+/]{342}==$/.test(segment))throw Error();
      chunks.push(privateDecrypt({key,oaepHash:"sha256",padding:constants.RSA_PKCS1_OAEP_PADDING},
        Buffer.from(segment,"base64")));
    }
    const blob=Buffer.concat(chunks);
    const token=blob.toString("utf8");
    blob.fill(0);
    if(!token || /[\s\x00-\x1f\ufffd]/.test(token))throw Error();
    return token;
  }catch{throw Error("Cannot validate registration");}
  finally{for(const part of chunks)part.fill(0);}
}
export async function enroll(sealed,dir) {
  const receiver=await loadSecret("receiver",dir);
  const token=decryptRegistration(sealed,receiver.key);
  const prior=await loadSecret("phone",dir).catch(e=>{if(e.code!=="ENOENT")throw e;});
  if(prior){
    if(prior.token!==token)throw Error("Another phone is enrolled");
    return {registered:true,existing:true};
  }
  await storeSecret("phone",{token,registeredAt:Date.now()},dir);
  const check=await loadSecret("phone",dir);
  if(check.token!==token)throw Error("Registration verification failed");
  return {registered:true,existing:false};
}
export function buildMessage(token,{id,test=false,category="MARKETING"}={}){
  if(!token || typeof token!=="string" || typeof test!=="boolean")throw Error("Missing registration");
  if(!["MARKETING","WORK"].includes(category))throw Error("Invalid category");
  if((!test||id!==undefined) && (typeof id!=="string"||!routeId.test(id))) throw Error("Invalid reminder");
  // Keep the relay ID opaque. A tap opens the app; it cannot authorize a
  // conversation, post a message or change the selected computer.
  const openThreadId=id?"cantor-dot:"+id:"cantor-dot";
  const notifyId=id?1+(createHash("sha256").update(id).digest().readUInt32BE() % 2000000000):randomInt(1,2000000000);
  return {payload:{notification:{category,title:test?"Cantor · 推送自检":category==="WORK"?"日程变更提醒 · Cantor":"Cantor · Dot",
    body:test?"华为系统推送测试，点击打开 Dot。无需回复。":
      category==="WORK"?"你关注的日程安排有变动，点此打开 Dot 查看。":"有一条重要消息，点此查看并与 Dot 对话。",
    notifyId,foregroundShow:true,clickAction:{actionType:0,data:{openThreadId}}}},
    target:{token:[token]},pushOptions:{testMessage:test,ttl:test?300:3600}};
}
export async function sendToPhone({account,device,options,transport=fetch,now=Date.now()}){
  const project=String(account.project_id);
  checkServiceAccount(account,project);
  const request=buildMessage(device.token,options);
  const authorization="Bearer "+serviceAssertion(account,now);
  try{
    const res=await transport("https://push-api.cloud.huawei.com/v3/"+project+"/messages:send",{
      method:"POST",headers:{"Content-Type":"application/json","push-type":"0",Authorization:authorization},
      body:JSON.stringify(request),redirect:"error",signal:AbortSignal.timeout(12000)});
    const data=await res.json().catch(()=>({}));
    const code=/^\d{8}$/.test(String(data?.code))?String(data.code):null;
    const reason=["noPushTypeRight","noRight","invalidToken","illegalToken","invalidPackageName",
      "tokenInvalid","tokenExpired","invalidProjectId","noPermission","invalidAuthToken"].find(k=>
        JSON.stringify(data).includes(k));
    return {accepted:res.ok && code==="80000000",status:res.status,code,...(reason?{reason}:{})};
  }catch(e){
    const cause=String(e?.cause?.code||e?.name||"");
    return {accepted:false,status:0,code:null,reason:/^[A-Z_0-9]{3,45}$/.test(cause)?cause:"network"};
  }
}
export async function sendRegistered(options,dir){
  const [account,device]=await Promise.all([loadSecret("service",dir),loadSecret("phone",dir)]);
  return sendToPhone({account,device,options});
}
