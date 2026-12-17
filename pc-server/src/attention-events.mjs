import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { callbackUrl, equalText, signedRequest, signingKey, sendSigned } from "./attention-webhook.mjs";

const eventName="cantor.preview.changed";
const lifetime=24*3600*1000;
const empty={type:"object", properties:{},additionalProperties:false};
const eventDef={
  name:eventName,description:"An enabled pinned conversation preview changed in Cantor. Only an opaque event ID is delivered.",
  delivery:["webhook"],inputSchema:empty,
  payloadSchema:{type:"object",properties:{id:{type:"string",description:"Local Cantor event identifier"}},
    required:["id"],additionalProperties:false}
};
function fail(code,message,reason) {
  throw Object.assign(new Error(message),{code,data:reason?{reason}:undefined});
}
function protect(key,id,payload) {
  const nonce=randomBytes(12);
  const box=createCipheriv("aes-256-gcm",key,nonce);
  box.setAAD(Buffer.from(id));
  const bytes=Buffer.concat([box.update(JSON.stringify(payload)),box.final()]);
  return Buffer.concat([nonce,box.getAuthTag(),bytes]).toString("base64");
}
function reveal(key,id,value) {
  const bytes=Buffer.from(value,"base64");
  const box=createDecipheriv("aes-256-gcm",key,bytes.subarray(0,12));
  box.setAAD(Buffer.from(id));
  box.setAuthTag(bytes.subarray(12,28));
  return JSON.parse(Buffer.concat([box.update(bytes.subarray(28)),box.final()]).toString());
}

// One personal installation, one authenticated owner, one active destination.
// The event queue is filled in the same transaction as an incoming preview,
// including when the legacy host writes through another SQLite connection.
export class AttentionEvents {
  constructor({store,key,send=sendSigned}) {
    if (!Buffer.isBuffer(key) || key.length!==32) throw new Error("invalid key");
    this.store=store;
    this.key=key;
    this.send=send;
    this.busy=false;
    this.db=store.db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS dot_queue(
        event TEXT PRIMARY KEY, subscription TEXT NOT NULL,
        attempts INTEGER DEFAULT 0, next INTEGER NOT NULL, result TEXT DEFAULT 'queued');
      CREATE TRIGGER IF NOT EXISTS dot_insert AFTER INSERT ON events WHEN NEW.state='pending'
        BEGIN
          INSERT OR IGNORE INTO dot_queue(event,subscription,next)
          SELECT NEW.id,json_extract(v,'$.id'),NEW.created FROM prefs WHERE k='dotSub'
            AND json_extract(v,'$.expires')>NEW.created;
        END;
      CREATE TRIGGER IF NOT EXISTS dot_remove AFTER DELETE ON events
        BEGIN DELETE FROM dot_queue WHERE event=OLD.id; END;
      CREATE TRIGGER IF NOT EXISTS dot_cancel AFTER UPDATE OF state ON events WHEN NEW.state!='pending'
        BEGIN DELETE FROM dot_queue WHERE event=NEW.id AND result='queued'; END;
      CREATE TRIGGER IF NOT EXISTS dot_pause AFTER INSERT ON prefs WHEN NEW.k='config'
        BEGIN DELETE FROM dot_queue WHERE event IN (SELECT id FROM events
          WHERE (source='wechat' AND NOT json_extract(NEW.v,'$.wechat')) OR
                (source='qq' AND NOT json_extract(NEW.v,'$.qq'))); END;
    `);
  }
  status() {
    return this.store.eventStatus();
  }
  clear(id) {
    this.store.write(()=>{
      if (this.store.get("dotSub")?.id!==id) return;
      this.db.exec("DELETE FROM prefs WHERE k='dotSub'; DELETE FROM dot_queue;");
      this.controller?.abort();
    });
  }
  async post(record,payload) {
    const signal=AbortSignal.timeout(10000);
    const packet=signedRequest(record,payload,this.store.now());
    return this.send(callbackUrl(record.url),packet,this.controller?AbortSignal.any([signal,this.controller.signal]):signal);
  }
  async subscription(params,remove) {
    const delivery=params?.delivery;
    if (params?.name!==eventName || delivery?.mode!=="webhook" || typeof delivery.url!=="string" ||
        !params.arguments || typeof params.arguments!=="object" || Array.isArray(params.arguments) ||
        Object.keys(params.arguments).length) fail(-32602,"Invalid event or filter");
    let url;
    try { url=callbackUrl(delivery.url).href; } catch { fail(-32015,"CallbackEndpointError","invalid_url"); }
    const id="sub_"+createHmac("sha256",this.key).update(eventName+"\n"+url).digest("hex").slice(0,32);
    if (remove) { this.epoch=(this.epoch||0)+1;this.clear(id);return {}; }
    if (this.subscribing) fail(-32000,"Subscription pending");
    const old=this.store.get("dotSub");
    const now=this.store.now();
    if (old && old.expires>now && old.id!==id) fail(-32602,"Disconnect the existing personal subscription first");
    const ttl=params.ttlMs ?? lifetime;
    if (!Number.isSafeInteger(ttl) || ttl<1) fail(-32602,"Invalid lifetime");
    const secret=delivery.secret;
    try { signingKey(secret); } catch { fail(-32602,"Invalid signing secret"); }
    const record={id,url,secret};
    let verified=false;
    if (old?.id===id && old.expires>now) {
      const prior=reveal(this.key,id,old.cipher);
      if (prior.secret!==secret) Object.assign(record,{previous:prior.secret,rotateUntil:now+300000});
      else {
        verified=prior.verifiedAt<=now && now-prior.verifiedAt<300000;
        if (verified) record.verifiedAt=prior.verifiedAt;
        if (prior.rotateUntil>now) Object.assign(record,{previous:prior.previous,rotateUntil:prior.rotateUntil});
      }
    }
    const challenge=randomBytes(32).toString("base64url");
    const epoch=this.epoch;
    const generation=this.store.config().generation;
    this.subscribing=true;
    try {
      if (!verified) {
        const response=await this.post(record,{type:"verification",challenge});
        if (response.status<200 || response.status>=300 || !equalText(challenge,response.challenge))
          fail(-32015,"CallbackEndpointError","challenge_failed");
        record.verifiedAt=this.store.now();
      }
      if (epoch!==this.epoch || generation!==this.store.config().generation) fail(-32000,"Settings changed");
      const expires=this.store.now()+Math.min(ttl,lifetime);
      this.store.write(()=>{
        if (!old || old.expires<=now) this.db.exec("DELETE FROM dot_queue;DELETE FROM prefs WHERE k='dotDelivery'");
        this.store.set("dotSub",{id,expires,cipher:protect(this.key,id,record)});
      });
      return {id,refreshBefore:new Date(expires).toISOString(),cursor:null,truncated:false};
    } catch(e) {
      if (Number.isInteger(e.code)) throw e;
      fail(-32015,"CallbackEndpointError",e.name==="TimeoutError"?"timeout":"challenge_failed");
    } finally { this.subscribing=false; }
  }
  async rpc(method,params={}) {
    const capabilities={tools:{},events:{}};
    switch(method) {
      case "initialize":return {protocolVersion:["2025-03-26","2025-06-18","2025-11-25"].includes(params.protocolVersion)?
        params.protocolVersion:"2025-03-26",capabilities,serverInfo:{name:"cantor-attention",version:"1.0.0"}};
      case "server/discover":return {resultType:"complete",supportedVersions:["2026-07-28"],capabilities};
      case "ping":return {};
      case "tools/list":return {tools:[{name:"cantor_connection",description:"Check event subscription only. No chat content.",
        inputSchema:empty,annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}}]};
      case "tools/call":
        if (params.name!=="cantor_connection") fail(-32602,"Unknown tool");
        return {content:[{type:"text",text:JSON.stringify({subscribed:this.status().subscribed})}]};
      case "events/list":return {events:[eventDef]};
      case "events/subscribe":return this.subscription(params,false);
      case "events/unsubscribe":return this.subscription(params,true);
      default:fail(-32601,"Method not found");
    }
  }
  async flush() {
    if (this.busy) return;
    this.busy=true;
    this.controller=new AbortController();
    try {
      for (let n=0;n<30;n++) {
        const now=this.store.now();
        const sub=this.store.get("dotSub");
        if (!sub) return;
        if (sub.expires<=now) { this.clear(sub.id);return; }
        const item=this.db.prepare(`SELECT q.event,q.attempts,e.source,e.created FROM dot_queue q JOIN events e ON e.id=q.event
          WHERE q.subscription=? AND q.result='queued' AND q.next<=? AND e.state='pending'
          AND e.created>=? ORDER BY q.next,q.rowid LIMIT 1`).get(sub.id,now,now-7*lifetime);
        if (!item) return;
        if (!this.store.enabled(item.source)) {
          this.db.prepare("DELETE FROM dot_queue WHERE event=?").run(item.event); continue;
        }
        const record=reveal(this.key,sub.id,sub.cipher);
        const payload={eventId:"evt_"+item.event,name:eventName,timestamp:new Date(item.created).toISOString(),
          data:{id:item.event},cursor:null};
        let status=0;
        try { status=(await this.post(record,payload)).status; } catch {}
        if (this.controller.signal.aborted || this.store.get("dotSub")?.id!==sub.id) return;
        const accepted=status>=200 && status<300;
        const transient=!status || status===408 || status===429 || status>=500;
        const result=accepted?"accepted":transient && item.attempts<5?"queued":"failed";
        this.store.write(()=>{
          this.db.prepare("UPDATE dot_queue SET result=?, attempts=attempts+1,next=? WHERE event=? AND subscription=?")
            .run(result,this.store.now()+2000*2**item.attempts,item.event,sub.id);
          this.store.set("dotDelivery",{at:this.store.now(),result,status});
        });
        if (status===410) {this.clear(sub.id);return;}
        if (transient) return;
      }
    } finally {this.busy=false;this.controller=null;}
  }
}
