import { readFile } from "node:fs/promises";
import { dirname,join } from "node:path";
import { sendRegistered } from "./huawei-push.mjs";

// Only opted-in, freshly eligible reminders. A profile change or an
// application restart must never replay the user's retained chat history.
const freshMs=600000;
const key="huaweiPush";
export function pushStatus(store) {
  const config=store.get(key);
  const last=store.get("huaweiLast");
  return {
    enabled:config?.enabled===true,category:"MARKETING",workApproved:config?.workApproved===true,
    since:config?.since||null, last:last?{time:last.time,accepted:last.accepted,code:last.code,status:last.status}:null
  };
}
export function setCloudPush(store,enabled,category="MARKETING"){
  if(typeof enabled!=="boolean"||category!=="MARKETING") throw Error("Invalid push mode");
  return store.write(()=>{
    const old=store.get(key);
    if(old?.enabled!==enabled||old.category!==category) {
      store.set(key,{enabled,category,workApproved:old?.workApproved===true,
        workSince:old?.workSince||null,since:store.now()});
      store.set("huaweiLast",null);
    }
    return pushStatus(store);
  });
}
export function setWorkApproval(store,approved){
  if(typeof approved!=="boolean") throw Error("Invalid approval status");
  return store.write(()=>{
    const cfg=store.get(key);
    if(!cfg?.enabled)throw Error("Cloud push is disabled");
    store.set(key,{...cfg,category:"MARKETING",workApproved:approved,workSince:store.now()});
    return pushStatus(store);
  });
}
async function systemAlertsEnabled(dir){
  try {
    const saved=JSON.parse(await readFile(join(dir,"mobile-notifications.json"),"utf8"));
    return saved?.enabled===true;
  } catch { return false; }
}
function reserve(store,id,version){
  return store.write(()=>{
    const now=store.now();
    const policy=store.get(key);
    if(!policy?.enabled||policy.since!==version)return false;
    const target=store.alerts(now).find(r=>r.id===id);
    if(!target||target.createdAtMs<version||target.createdAtMs<now-freshMs||target.createdAtMs>now)return false;
    store.db.exec(`CREATE TABLE IF NOT EXISTS huawei_delivery(
      id TEXT PRIMARY KEY, stamp INTEGER NOT NULL, status TEXT NOT NULL);
      CREATE TRIGGER IF NOT EXISTS huawei_remove AFTER DELETE ON events
      BEGIN DELETE FROM huawei_delivery WHERE substr(id,1,36)=OLD.id; END;`);
    store.db.prepare("DELETE FROM huawei_delivery WHERE stamp<?").run(now-86400000);
    if(!store.db.prepare("INSERT OR IGNORE INTO huawei_delivery VALUES(?,?,'claimed')").run(id,now).changes)return false;
    if(policy.workApproved===true && Number.isSafeInteger(policy.workSince) && target.createdAtMs>=policy.workSince){
      const match=store.db.prepare(`SELECT 1 FROM schedule_matches m
        JOIN schedule_watches w ON w.event=m.watch
        JOIN events original ON original.id=w.event JOIN events newer ON newer.id=m.event
        WHERE m.event||'-'||m.revision=? AND m.revision=newer.revision AND newer.state='notify'
        AND original.source=newer.source AND original.subject=newer.subject
        AND w.started<=newer.created AND original.created>=?`).get(id,now-7*86400000);
      if(match)return "WORK";
    }
    return "MARKETING";
  });
}

export async function dispatchCloudAlert(store,id,{send=sendRegistered,allowed=systemAlertsEnabled}={}){
  const policy=store.get(key);
  if (!policy?.enabled)return {skipped:true};
  const dir=dirname(store.folder);
  if(!await allowed(dir))return {skipped:true};
  const category=reserve(store,id,policy.since);
  if(!category)return {skipped:true};
  // A timeout leaves the outcome uncertain. Do not send another copy behind
  // the user's back. The paired SSE and foreground checks remain available.
  let result;
  try {
    result=await send({id,category,test:false},dir);
  } catch {result={accepted:false,status:0,code:null};}
  const outcome={time:store.now(),accepted:result?.accepted===true,
    status:Number.isInteger(result?.status)?result.status:0,
    code:/^\d{8}$/.test(String(result?.code))?String(result.code):null};
  store.write(()=>{
    store.db.prepare("UPDATE huawei_delivery SET status=? WHERE id=?").run(outcome.accepted?'accepted':'unconfirmed',id);
    if(store.get(key)?.since===policy.since)store.set("huaweiLast",outcome);
  });
  return outcome;
}

// The skill and the live host race safely through the same atomic reservation.
// The host also handles snoozes while no web page or SSE client is running.
export async function checkCloudAlerts(store,options){
  const cfg=store.get(key);
  if(!cfg?.enabled)return;
  const since=Math.max(cfg.since,store.now()-freshMs);
  for(const row of store.alerts().reverse()){
    if(row.createdAtMs<since)continue;
    const table=store.db.prepare("SELECT 1 FROM sqlite_master WHERE name='huawei_delivery' AND type='table'").get();
    if(table && store.db.prepare("SELECT 1 FROM huawei_delivery WHERE id=?").get(row.id))continue;
    await dispatchCloudAlert(store,row.id,options);
  }
}
