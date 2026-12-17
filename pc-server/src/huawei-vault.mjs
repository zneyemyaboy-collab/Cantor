import { execFile } from "node:child_process";
import { createPrivateKey, createPublicKey, constants, sign, verify, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile, writeFile, mkdir, lstat, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultDataDir } from "./instance-identity.mjs";

const script = fileURLToPath(new URL("../scripts/push-storage.ps1", import.meta.url));
const fileNames = { service: "account.dpapi", phone: "device.dpapi", receiver: "receiver.dpapi" };
export function pushFolder(dataDir=defaultDataDir()) {
  return resolve(dataDir,"huawei-push");
}
async function seal(mode,input) {
  if (process.platform!=="win32") throw new Error("Windows user storage required");
  try {
    // Do not block the desktop server's event loop while Windows loads DPAPI.
    // Neither the key nor the device registration goes into command arguments.
    const result=await new Promise((resolve,reject)=>{
      const worker=execFile(join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe"),
        ["-NoLogo","-NonInteractive","-NoProfile","-File",script,"-Mode",mode],{
          windowsHide:true,encoding:"buffer",timeout:15000,maxBuffer:131072
        },(error,out)=>error?reject(Error("storage")):resolve(out));
      worker.stdin.on("error",()=>reject(Error("storage")));
      worker.stdin.end(input);
    });
    if(!result.length) throw Error();
    return result;
  } catch { throw new Error("Windows private storage unavailable"); }
}
const same=(a,b)=>a.length===b.length && timingSafeEqual(a,b);
function targetPath(key, dir) {
  if(!Object.hasOwn(fileNames,key))throw Error("Unknown record");
  return join(pushFolder(dir),fileNames[key]);
}
export async function loadSecret(key,dir){
  const sealed=await readFile(targetPath(key,dir));
  const data=await seal("unprotect",sealed);
  try {return JSON.parse(data.toString("utf8").replace(/^\uFEFF/,""));}
  finally {data.fill(0);}
}
export async function storeSecret(key,object,dir){
  const file=targetPath(key,dir);
  await mkdir(pushFolder(dir),{recursive:true,mode:0o700});
  const input=Buffer.from(JSON.stringify(object));
  try{
    const cipher=await seal("protect",input);
    const probe=await seal("unprotect",cipher);
    try{if(!same(input,probe))throw Error("Cannot verify encrypted record");}
    finally{probe.fill(0);}
    await writeFile(file,cipher,{flag:"wx",mode:0o600});
    if(!same(cipher,await readFile(file)))throw Error("Write verification failed");
  }finally{input.fill(0);}
}

export function checkServiceAccount(account,project){
  if(typeof project!=="string" || !/^\d{6,24}$/.test(project) || String(account?.project_id)!==project ||
      !["key_id","sub_account","private_key"].every(k=>typeof account[k]==="string"&&account[k].length>0)){
    throw Error("Not a matching Huawei project service account");
  }
  const params={padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32};
  try {
    const key=createPrivateKey(account.private_key);
    if(key.asymmetricKeyType!=="rsa"||key.asymmetricKeyDetails.modulusLength<2048) throw Error();
    const challenge=randomBytes(32);
    const sig=sign("sha256",challenge,{key,...params});
    if (!verify("sha256",challenge,{key:createPublicKey(key),...params},sig))throw Error();
  }catch{throw Error("Service account signing check failed");}
}

export async function importAccount(path,project,dir){
  const stat=await lstat(path);
  if (!stat.isFile() || stat.size>65536 || stat.size<128 || stat.nlink!==1)throw Error("Invalid account file");
  const raw=await readFile(path);
  try{
    const account=JSON.parse(raw.toString("utf8").replace(/^\uFEFF/,""));
    checkServiceAccount(account,project);
    await storeSecret("service",account,dir);
    const saved=await loadSecret("service",dir);
    checkServiceAccount(saved,project);
    if (saved.key_id!==account.key_id || saved.private_key!==account.private_key) throw Error("Saved account mismatch");
    const check=await readFile(path);
    try {
      if (!same(raw,check))throw Error("Download changed, kept source");
      await unlink(path);
    } finally {check.fill(0);}
  }finally{raw.fill(0);}
}
