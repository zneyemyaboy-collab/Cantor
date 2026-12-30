import { dotResumeProof } from "./dot-wire.js";

const STORE = "bindings";
const duration = 24*60*60*1000;
const asBase64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));

// Only an optional non-exportable, origin-bound signing key is saved. Never
// persist PINs, transport keys, user messages, drafts or notification content.
export function canRememberDevice() {
  try { return !!(globalThis.isSecureContext && globalThis.indexedDB && globalThis.crypto?.subtle); }
  catch { return false; }
}

export function normalizeDotPin(text) {
  return String(text).normalize("NFKC").replace(/[\s-]/gu, "");
}

export function deviceRecord(id, change, indexedDB = globalThis.indexedDB) {
  if (!/^cantor-dot-[a-f0-9]{24}$/.test(id)) return Promise.reject(new Error("invalid binding"));
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open("cantor-dot-devices-v1",1);
    let expired=false, tx;
    const timer=setTimeout(()=>{expired=true;try {tx?.abort();}catch{}reject(new Error("storage unavailable"));},3500);
    const fail=()=>{clearTimeout(timer);reject(new Error("device storage unavailable"));};
    req.onupgradeneeded=()=>req.result.createObjectStore(STORE);
    req.onerror=fail;
    req.onsuccess=()=>{
      const db=req.result;
      if (expired) {db.close();return;}
      try {
        tx=db.transaction(STORE,"readwrite");
        const store=tx.objectStore(STORE);
        const cursor=store.openCursor();
        let saved;
        cursor.onsuccess=()=>{
          const current=cursor.result;
          if (current) {
            const value=current.value;
            if (value?.permanent!==true && (!Number.isFinite(value?.until) || value.until<=Date.now())) current.delete();
            else if (current.key===id) saved=value;
            current.continue();
          } else if (change===null) store.delete(id);
          else if (change) {
            if (change.privateKey?.extractable!==false || change.privateKey.type!=="private" ||
                change.privateKey.algorithm?.name!=="ECDSA") return tx.abort();
            store.add({privateKey:change.privateKey,...(change.permanent===true ? {permanent:true} : {until:Date.now()+duration})},id);
          }
        };
        tx.oncomplete=()=>{clearTimeout(timer);db.close();resolve(saved);};
        tx.onabort=()=>{db.close();fail();};
      } catch { db.close();fail(); }
    };
  });
}

export async function createDevice(subtle=globalThis.crypto.subtle) {
  const pair=await subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
  if (pair.privateKey.extractable) throw new Error("unsupported device");
  return {privateKey:pair.privateKey,device:asBase64(await subtle.exportKey("spki",pair.publicKey))};
}

export async function reconnectDot(app, client, privateKey, subtle=globalThis.crypto.subtle) {
  const host=app.capabilities.find(c=>c.startsWith("dot-v1:"))?.slice(7);
  if (!host || privateKey?.extractable!==false) throw new Error("invalid device");
  const {challenge,needsPin}=await client.call("challenge");
  if (needsPin===true) return {needsPin:true};
  if (typeof challenge!=="string" || !/^[0-9a-f]{64}$/.test(challenge)) throw new Error("invalid challenge");
  const proof=dotResumeProof(app.id,app.enabledInstanceIds[0],host,client.publicKey,challenge);
  const signature=asBase64(await subtle.sign({name:"ECDSA",hash:"SHA-256"},privateKey,proof));
  const state=await client.call("resume",{signature});
  if (!state?.resumable || !Number.isSafeInteger(state.rev)) throw new Error("invalid response");
  return state;
}

// Probe only with the same ephemeral key after an ambiguous reply. A probe
// cannot consume a code attempt, re-pair a phone, or submit a chat message.
export async function pairDot(client, fields) {
  try { return await client.call("pair",fields); }
  catch (error) {
    if (error?.status && error.status<500) throw error;
    try { return await client.call("confirmPair"); } catch { throw error; }
  }
}
