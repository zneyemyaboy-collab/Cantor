// Configure Huawei Push Kit for the full Cantor app. Supply the two public
// signing files on first use and renewal. Never replace the signing key.
import { readFile } from "node:fs/promises";
import { generateKeyPairSync, createPublicKey } from "node:crypto";
import { join, resolve } from "node:path";
import { loadSecret, storeSecret, pushFolder } from "../src/huawei-vault.mjs";
import { checkedConfig, compileHarmony, profileInfo, pubResource, readJson, root, sha256,
  signingPath, source, target, writeAtomic, writeOnce } from "./harmony-build.mjs";

const args = process.argv.slice(2);
if (args.length !== 0 && args.length !== 2) throw Error("Supply both public files: <debug.p7b> <certificate.cer>");
const app = (await readJson(join(source, "AppScope/app.json5"))).app;
if (app.bundleName !== target || app.versionCode <= 1000101 || !/^\d+\.\d+\.\d+$/.test(app.versionName)) {
  throw Error("Expected full Cantor application newer than the push companion");
}
const cfg = await checkedConfig();
const material = cfg.signingConfigs[0].material;
const original = {profile:material.profile, certpath:material.certpath};
const profile = await readFile(resolve(args[0] || original.profile));
const chain = await readFile(resolve(args[1] || original.certpath));
profileInfo(profile, target, chain);
const pin = sha256(profile);
const dir = join(pushFolder(),"build",pin);
material.profile = join(dir,"debug.p7b");
material.certpath = join(dir,"debug.cer");
await writeOnce(material.profile,profile);
await writeOnce(material.certpath,chain);

let receiver = await loadSecret("receiver").catch(e=>{if(e.code!=="ENOENT")throw e;});
if (!receiver) {
  const { privateKey } = generateKeyPairSync("rsa",{modulusLength:2048});
  await storeSecret("receiver",{key:privateKey.export({type:"pkcs8",format:"pem"})});
  receiver = await loadSecret("receiver");
}
const pub = createPublicKey(receiver.key).export({format:"der", type:"spki"}).toString("base64");
const { hap, validUntil } = await compileHarmony(source, cfg, pub);
const hash = sha256(hap);
const file = "Cantor-harmony7-v"+app.versionName+"-"+hash.slice(0,10)+".hap";
await writeOnce(join(root,"dist",file),hap);
await writeAtomic(join(root,"dist","Cantor-harmony7-signed.hap"),hap);
await writeOnce(join(source,pubResource),pub);
if (original.profile !== material.profile || original.certpath !== material.certpath) {
  // Only preserve the original public paths; do not copy signing passwords.
  const stamp = sha256(JSON.stringify(original));
  await writeOnce(join(pushFolder(),"build","previous-"+stamp+".json"), JSON.stringify(original));
  const current = await checkedConfig();
  const m = current.signingConfigs[0].material;
  if (m.profile !== original.profile || m.certpath !== original.certpath) throw Error("DevEco signing changed during build");
  m.profile = material.profile;
  m.certpath = material.certpath;
  await writeAtomic(signingPath, JSON.stringify(current,null,2)+"\n");
}
const receipt = {file, bundle:target, version:app.versionCode, sha256:hash,
  profileHash:pin, validUntil:new Date(validUntil).toISOString()};
await writeAtomic(join(source,".sign","cantor-push.json"),JSON.stringify(receipt,null,2));
console.log(JSON.stringify(receipt));
