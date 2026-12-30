import { createHash, createPublicKey } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function phoneKey(encoded) {
  if (typeof encoded!=="string" || !/^[A-Za-z0-9+/]{122}==$/.test(encoded)) throw Error("Invalid phone key");
  const key=createPublicKey({key:Buffer.from(encoded,"base64"),format:"der",type:"spki"});
  if (key.asymmetricKeyType!=="ec" || key.asymmetricKeyDetails?.namedCurve!=="prime256v1" ||
      key.export({type:"spki",format:"der"}).toString("base64")!==encoded) throw Error("Invalid phone key");
  return key;
}

// One trusted phone per Cantor instance and explicitly selected Dot. The
// native host never learns the tab URL. No PIN, session key or chat on disk.
export function dotTrust(dir, instanceId, scope) {
  if (!/^[a-f0-9]{64}$/.test(scope) || !instanceId) throw Error("Invalid Dot scope");
  const hash=createHash("sha256").update(JSON.stringify(["dot-trust-v1",instanceId,scope])).digest("hex");
  const file=join(dir,hash+".json");
  let record;
  try { record=JSON.parse(readFileSync(file,"utf8")); }
  catch (err) { if (err.code!=="ENOENT") throw Error("Cannot read trusted phone"); }
  if (record!==undefined) {
    if (record?.v!==1 || record.scope!==hash || !/^cantor-dot-[a-f0-9]{24}$/.test(record.id))
      throw Error("Invalid trusted phone");
    phoneKey(record.device);
  }
  return {
    get saved(){return record;},
    enroll(id,device){
      if (record || !/^cantor-dot-[a-f0-9]{24}$/.test(id)) throw Error("Already enrolled");
      phoneKey(device);
      mkdirSync(dir,{recursive:true,mode:0o700});
      const data={v:1,scope:hash,id,device};
      writeFileSync(file,JSON.stringify(data),{flag:"wx",mode:0o600,flush:true});
      record=data;
    },
    revoke(){
      if (!record) return;
      const current=JSON.parse(readFileSync(file,"utf8"));
      if (current.id!==record.id || current.device!==record.device || current.scope!==hash)
        throw Error("Trust changed");
      unlinkSync(file);
      record=undefined;
    }
  };
}
