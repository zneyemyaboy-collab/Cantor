import { execFileSync } from "node:child_process";
import { readFile,mkdtemp,rm,stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { enroll,sendRegistered } from "../src/huawei-push.mjs";
import { pushFolder,loadSecret,checkServiceAccount,importAccount } from "../src/huawei-vault.mjs";
import { AttentionStore } from "../src/attention-store.mjs";
import { defaultDataDir } from "../src/instance-identity.mjs";
import { pushStatus,setCloudPush,setWorkApproval } from "../src/huawei-relay.mjs";
import { profileInfo, readJson, source, target, sha256 } from "./harmony-build.mjs";

async function registerPhone(){
  const sdk=process.env.DEVECO_STUDIO_HOME || join(process.env.ProgramFiles,"Huawei","DevEco Studio");
  const hdc=join(sdk,"sdk/default/openharmony/toolchains/hdc.exe");
  const run=(...args)=>execFileSync(hdc,args,{encoding:"utf8",windowsHide:true,
    stdio:["ignore","pipe","pipe"],timeout:16000});
  const targets=run("list","targets").trim().split(/\r?\n/).filter(s=>s&&!s.includes("Empty"));
  if(targets.length!==1)throw Error("device");
  const pkg=target;
  const receipt=await readJson(join(source,".sign","cantor-push.json"));
  if(receipt.bundle!==pkg || !/^[a-f0-9]{64}$/.test(receipt.profileHash))throw Error("not registered");
  const dir=join(pushFolder(),"build",receipt.profileHash);
  const profile=await readFile(join(dir,"debug.p7b"));
  if (sha256(profile)!==receipt.profileHash)throw Error("not registered");
  const pin=profileInfo(profile,pkg,await readFile(join(dir,"debug.cer")));
  const udid=run("-t",targets[0],"shell","bm","get","-u").match(/[a-f0-9]{64}/i)?.[0];
  if(!udid||!pin.devices.includes(udid.toUpperCase()))throw Error("not registered");
  const installed=run("-t",targets[0],"shell","bm","dump","-n",pkg);
  const fingerprint=installed.match(/"fingerprint"\s*:\s*"([a-f0-9]{64})"/i)?.[1];
  const version=installed.match(/"versionCode"\s*:\s*([1-9]\d{5,})/)?.[1];
  if(fingerprint?.toUpperCase()!==pin.fingerprint || Number(version)!==receipt.version)throw Error("not registered");
  const tmp=await mkdtemp(join(tmpdir(),"cantor-hw-enroll-"));
  try{
    const path=join(tmp,"device.sealed");
    run("-t",targets[0],"file","recv","-b",pkg,"./data/storage/el2/base/haps/entry/files/cantor-push.sealed",path);
    if((await stat(path)).size>32000)throw Error("invalid response");
    return await enroll(JSON.parse(await readFile(path,"utf8")));
  }finally{await rm(tmp,{recursive:true,force:true});}
}
async function main(){
  const op=process.argv[2]||"status";
  if(op==="import-service"){
    const [path,project,option]=process.argv.slice(3);
    if(!path || !project || option!=="--remove-plaintext-after-check")throw Error("usage");
    await importAccount(path,project);
    return {service:true,encryptedAndVerified:true};
  }
  if(op==="enroll")return registerPhone();
  if(op==="test")return sendRegistered({test:true});
  if(op==="work-approved"||op==="work-off"){
    if(op==="work-approved" && process.argv[3]!=="--verified-in-console") throw Error("usage");
    const store=new AttentionStore(defaultDataDir());
    try{return setWorkApproval(store,op==="work-approved");}
    finally{store.close();}
  }
  if(op==="enable"||op==="disable"){
    if(op==="enable"){
      const service=await loadSecret("service");
      checkServiceAccount(service,String(service.project_id));
      if(!(await loadSecret("phone")).token)throw Error("not registered");
    }
    const store=new AttentionStore(defaultDataDir());
    try{return setCloudPush(store,op==="enable",process.argv[3]||"MARKETING");}
    finally{store.close();}
  }
  if(op!=="status")throw Error("usage");
  const has=async name=>Boolean((await stat(join(pushFolder(),name)).catch(()=>null))?.isFile());
  const service=await has("account.dpapi");
  if(service){
    const account=await loadSecret("service");
    checkServiceAccount(account,String(account.project_id));
  }
  let cloud=null;
  const dir=defaultDataDir();
  if(await stat(join(dir,'attention','inbox.sqlite')).catch(()=>null)){
    const store=new AttentionStore(dir,Date.now,{readOnly:true});
    try{cloud=pushStatus(store);}finally{store.close();}
  }
  return {service,receiver:await has("receiver.dpapi"),device:await has("device.dpapi"),cloud};
}
try{console.log(JSON.stringify(await main()));}
catch(e){
  console.error(JSON.stringify({error:"push setup incomplete",status:e.code==="ENOENT"?"missing":
    ["device","not registered","invalid response","usage","Cannot validate registration","Another phone is enrolled",
     "Windows private storage unavailable","Service account signing check failed"].includes(e.message)?e.message:"verify app and USB"}));
  process.exitCode=1;
}
