// Build the full checked-in HarmonyOS project in a private, fresh directory.
// Never mix an old compiled module, signing file or resource into a new HAP.
import { spawn } from "node:child_process";
import { X509Certificate, createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, writeFile, rm, unlink, rename } from "node:fs/promises";
import { dirname, join, resolve, isAbsolute, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../../", import.meta.url));
export const source = join(root, "harmony-app");
export const target = "com.agentremote.cantor";
export const sha256 = data => createHash("sha256").update(data).digest("hex");
export const readJson = async path => JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
export const signingPath = join(source, ".sign", "sign-config.json5");
export const pubResource = "entry/src/main/resources/rawfile/cantor-push.pub";

export async function writeOnce(path, data) {
  await mkdir(dirname(path), { recursive:true, mode:0o700 });
  try { await writeFile(path, data, { flag:"wx", mode:0o600 }); }
  catch (e) { if (e.code !== "EEXIST") throw e; }
  if (!(await readFile(path)).equals(Buffer.from(data))) throw Error("Existing file differs. No overwrite performed.");
}

export async function writeAtomic(path, data) {
  const tmp = path + "." + process.pid + ".tmp";
  await writeFile(tmp, data, {flag:"wx", mode:0o600});
  try { await rename(tmp, path); }
  finally { await unlink(tmp).catch(()=>{}); }
}

export function profileInfo(bytes, bundle, chain, now = Date.now()) {
  // Read only the embedded provisioning data. Hvigor and verify-app must
  // separately verify the signatures on the generated package.
  let info;
  try {
    const s = bytes.toString("utf8");
    const at = s.search(/\{\s*"version-name"\s*:/);
    if (at < 0) throw Error();
    let quote = false, depth = 0;
    for (let i = at; i < s.length; ++i) {
      if (quote && s[i] === "\\") { i++; continue; }
      if (s[i] === '"') { quote = !quote; continue; }
      if (quote) continue;
      if (s[i] === "{") depth++;
      if (s[i] === "}" && --depth === 0) { info = JSON.parse(s.slice(at, i+1)); break; }
    }
  } catch { throw Error("Invalid provisioning profile"); }
  const details = info?.["bundle-info"], devices = info?.["debug-info"]?.["device-ids"];
  if (info?.type !== "debug" || details?.["bundle-name"] !== bundle || !Array.isArray(devices) ||
      !devices.length || !devices.every(id => typeof id === "string" && /^[a-f0-9]{64}$/i.test(id))) {
    throw Error("Expected a matching, device-bound debug profile");
  }
  const from = Number(info.validity?.["not-before"]) * 1000;
  const to = Number(info.validity?.["not-after"]) * 1000;
  const leaf = new X509Certificate(details["development-certificate"]);
  if (leaf.ca || !(from <= now && now < to && Date.parse(leaf.validFrom) <= now && now < Date.parse(leaf.validTo))) {
    throw Error("Debug profile or certificate is outside its validity period");
  }
  const certs = Array.from(chain.toString().matchAll(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g),
    m => new X509Certificate(m[0]));
  if (!certs.some(c => c.raw.equals(leaf.raw))) throw Error("Profile and signing certificate do not match");
  return {devices:devices.map(id=>id.toUpperCase()), fingerprint:leaf.fingerprint256.replaceAll(":",""),
    validUntil:Math.min(to, Date.parse(leaf.validTo))};
}

export async function checkedConfig(path = signingPath) {
  const cfg = await readJson(path);
  const items = cfg.signingConfigs;
  if (items?.length !== 1 || items[0].name !== "default" || !isAbsolute(items[0].material.storeFile)) {
    throw Error("Review local DevEco signing configuration");
  }
  return cfg;
}

async function runBuild(command, args, cwd, env) {
  const job = spawn(command, args, { cwd, env, stdio:["ignore","pipe","pipe"], windowsHide:true });
  const report = chunk => {
    for (const msg of chunk.toString().replace(/\x1b\[[\d;]*m/g,"").split(/\r?\n/)) {
      if (/(ERROR|BUILD SUCCESS|BUILD FAILED|Finished .*SignHap|Finished .*CompileArkTS|cannot find module|[Ee]rror:)/.test(msg)
          && !/(keyPassword|storePassword|storeFile|keyAlias|PRIVATE KEY|\.p12|\.pfx|credential)/i.test(msg)) {
        console.log(msg.replace(/[A-Za-z0-9+_=/-]{45,}/g,"[masked]").slice(0,230));
      }
    }
  };
  job.stdout.on("data",report);
  job.stderr.on("data",report);
  const code = await new Promise((done,fail)=>{job.once("error",fail);job.once("close",done);});
  if (code !== 0) throw Error("HarmonyOS build or signature check failed: " + code);
}

export async function compileHarmony(project, signing, pub = null) {
  const app = (await readJson(join(project, "AppScope/app.json5"))).app;
  const material = signing.signingConfigs[0].material;
  const profile = await readFile(material.profile);
  const pin = profileInfo(profile, app.bundleName, await readFile(material.certpath));
  const sdk = process.env.DEVECO_STUDIO_HOME || join(process.env.ProgramFiles,"Huawei","DevEco Studio");
  const base = resolve(process.env.LOCALAPPDATA, "Cantor", "hap-builds");
  await mkdir(base, {recursive:true, mode:0o700});
  const work = await mkdtemp(join(base, "stage-"));
  try {
    for (const path of ["AppScope","hvigor","hvigorfile.ts","oh-package.json5","oh-package-lock.json5",
      "entry/src/main","entry/hvigorfile.ts","entry/build-profile.json5","entry/oh-package.json5","build-profile.json5"]) {
      await cp(join(project,path),join(work,path),{recursive:true});
    }
    if (pub) await writeOnce(join(work,pubResource), pub);
    await writeOnce(join(work,".sign/sign-config.json5"), JSON.stringify(signing));
    const env = {...process.env, JAVA_HOME:join(sdk,"jbr"), DEVECO_SDK_HOME:join(sdk,"sdk")};
    env.PATH = [join(sdk,"jbr","bin"),join(sdk,"tools","node"),process.env.PATH].join(";");
    await runBuild(join(sdk,"tools/node/node.exe"), [join(sdk,"tools/hvigor/bin/hvigorw.js"),
      "assembleHap","--mode","module","-p","product=default","--no-daemon","--no-parallel"],work,env);
    const signed = join(work, "entry/build/default/outputs/default/entry-default-signed.hap");
    const hap = await readFile(signed);
    if (!hap.includes(profile)) throw Error("Unexpected provisioning profile in HAP");
    await runBuild(join(sdk,"jbr/bin/java.exe"),["-jar",join(sdk,"sdk/default/openharmony/toolchains/lib/hap-sign-tool.jar"),
      "verify-app","-inFile",signed,"-outCertChain",join(work,"verify.cer"),"-outProfile",join(work,"verify.p7b")],work,env);
    const check = profileInfo(await readFile(join(work,"verify.p7b")), app.bundleName, await readFile(join(work,"verify.cer")));
    if (pin.fingerprint !== check.fingerprint) throw Error("Unexpected package signature");
    return {hap, app, validUntil:pin.validUntil};
  } finally {
    if (dirname(work) === base && /^stage-[\w-]{6}$/.test(relative(base, work))) {
      await rm(work,{recursive:true,force:true,maxRetries:3,retryDelay:250});
    }
  }
}
