import { DatabaseSync } from "node:sqlite";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";

export const sources = ["wechat", "qq"];
const day = 86_400_000;
const hash = value => createHash("sha256").update(value).digest("hex");
const clean = (s, length) => typeof s === "string" ? Array.from(s.replace(/[\x00-\x20\x7f]+/g, " ").trim()).slice(0, length).join("") : "";
function check(valid, message, status = 400) {
  if (!valid) throw Object.assign(new Error(message), { status });
}

// The local skill and server share one private, bounded store. No chat content in public assets.
export class AttentionStore {
  constructor(dataDir, now = Date.now, { readOnly=false }={}) {
    this.now = now;
    const folder = join(dataDir, "attention");
    if (!readOnly) mkdirSync(folder, { recursive: true, mode: 0o700 });
    // libuv directory notifications on Windows require a canonical long path.
    this.folder = realpathSync.native(folder);
    this.db = new DatabaseSync(join(folder, "inbox.sqlite"),{readOnly});
    if (readOnly) { this.db.exec("PRAGMA busy_timeout=2000"); return; }
    this.db.exec(`
      PRAGMA busy_timeout=2000;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS prefs(k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS heads(source TEXT, subject TEXT, digest TEXT, PRIMARY KEY(source,subject));
      CREATE TABLE IF NOT EXISTS events(
        id TEXT PRIMARY KEY, source TEXT NOT NULL, subject TEXT NOT NULL, name TEXT NOT NULL, preview TEXT NOT NULL,
        created INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'pending', summary TEXT NOT NULL DEFAULT '',
        due INTEGER, revision INTEGER NOT NULL DEFAULT 0, alerted INTEGER, updated INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS event_subject ON events(subject, created);
      CREATE INDEX IF NOT EXISTS event_state ON events(state, due);
      CREATE TABLE IF NOT EXISTS schedule_watches(
        event TEXT PRIMARY KEY, label TEXT NOT NULL, started INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS schedule_matches(
        event TEXT PRIMARY KEY, revision INTEGER NOT NULL, watch TEXT NOT NULL);
      CREATE TRIGGER IF NOT EXISTS schedule_removed AFTER DELETE ON events BEGIN
        DELETE FROM schedule_watches WHERE event=OLD.id;
        DELETE FROM schedule_matches WHERE event=OLD.id OR watch=OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS schedule_unpinned AFTER DELETE ON heads BEGIN
        DELETE FROM schedule_watches WHERE event IN
          (SELECT id FROM events WHERE source=OLD.source AND subject=OLD.subject);
      END;
      CREATE TRIGGER IF NOT EXISTS schedule_revoked AFTER DELETE ON schedule_watches BEGIN
        DELETE FROM schedule_matches WHERE watch=OLD.event;
      END;
    `);
    this.prune();
  }
  close() { this.db.close(); }
  get(key, fallback = null) {
    const row = this.db.prepare("SELECT v FROM prefs WHERE k=?").get(key);
    return row ? JSON.parse(row.v) : fallback;
  }
  set(key, value) {
    this.db.prepare("INSERT OR REPLACE INTO prefs VALUES(?,?)").run(key, JSON.stringify(value));
  }
  write(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  config() {
    return {wechatKeepOpen:false,wechatReturnTop:false,...this.get("config", { wechat:false, qq:false, tray:false, generation:0 })};
  }
  configure(body) {
    return this.write(() => {
      const current = this.config();
      check(body?.generation === current.generation, "设置已变化，请刷新", 409);
      for (const k of [...sources, "tray"]) {
        check(typeof body[k] === "boolean", "设置必须是开关");
        if (sources.includes(k) && current[k] !== body[k]) {
          this.db.prepare("DELETE FROM heads WHERE source=?").run(k);
          this.set(k, null);
        }
      }
      if ("wechatKeepOpen" in body) check(typeof body.wechatKeepOpen==="boolean","微信窗口设置必须是开关");
      if ("wechatReturnTop" in body) check(typeof body.wechatReturnTop==="boolean","微信列表设置必须是开关");
      const next = { wechat:body.wechat, qq:body.qq, tray:body.qq && body.tray,
        wechatKeepOpen:body.wechat && (body.wechatKeepOpen ?? current.wechatKeepOpen) === true,
        wechatReturnTop:body.wechat && (body.wechatReturnTop ?? current.wechatReturnTop) === true,
        generation:current.generation + 1 };
      this.set("config", next);
      return next;
    });
  }
  purge(generation) {
    return this.write(() => {
      check(generation === this.config().generation, "请刷新后重试", 409);
      this.db.exec("DELETE FROM heads; DELETE FROM events; DELETE FROM prefs;");
      this.set("config", { wechat:false, qq:false, tray:false, generation:generation+1 });
    });
  }
  prune() {
    this.db.prepare("DELETE FROM events WHERE created < ?").run(this.now()-7*day);
    this.db.exec("DELETE FROM events WHERE id IN (SELECT id FROM events ORDER BY created DESC,rowid DESC LIMIT -1 OFFSET 1000)");
    this.lastPrune = this.now();
  }
  scan(report, generation) {
    return this.write(() => {
      const config = this.config();
      if (config.generation !== generation) return { discarded:true };
      const now = this.now();
      let added = 0;
      for (const source of sources) {
        const item = report[source];
        if (!config[source] || !item) continue;
        const last = this.get(source, {}) || {};
        if (item.unchanged && last.signature) {
          this.set(source, { ...last, checked:now, success:now });
          continue;
        }
        const valid = ["ok","partial","no_pins"].includes(item.status);
        const stats = { status:clean(item.status,32), count:item.count || 0, recognized:item.recognized || 0,
          readable:item.readable || 0, checked:now, success:valid ? now : last.success || null,
          signature:valid ? item.signature || "" : "" };
        this.set(source, stats);
        if (!valid) continue;
        const seen = new Set();
        const rows = Array.isArray(item.rows) ? item.rows.slice(0,40) : [];
        for (const raw of rows) {
          const name = clean(raw.name,80);
          const preview = clean(raw.preview,300);
          if (!name || !preview || rows.filter(r => clean(r.name,80) === name).length !== 1) continue;
          const subject = hash(source + "\n" + name);
          seen.add(subject);
          // Keep the previous baseline when OCR cannot read a preview. A
          // temporary loss of contrast is not a new message.
          if (raw.uncertain === true || preview==="[预览无法辨认]") continue;
          const digest = hash(preview);
          const old = this.db.prepare("SELECT digest FROM heads WHERE source=? AND subject=?").get(source, subject);
          if (old?.digest === digest) continue;
          this.db.prepare("INSERT OR REPLACE INTO heads VALUES(?,?,?)").run(source, subject, digest);
          if (!old || old.digest===hash("[预览无法辨认]")) continue;
          this.db.prepare("INSERT INTO events(id,source,subject,name,preview,created,updated) VALUES(?,?,?,?,?,?,?)")
            .run(randomUUID(), source, subject, name, preview, now, now);
          added++;
        }
        if (item.status !== "partial" || item.recognized === item.count) {
          for (const {subject} of this.db.prepare("SELECT subject FROM heads WHERE source=?").all(source)) {
            if (!seen.has(subject)) {
              this.db.prepare("DELETE FROM heads WHERE subject=?").run(subject);
              this.db.prepare("UPDATE events SET state='archive',revision=revision+1,updated=? WHERE subject=? AND state IN ('pending','follow')").run(now,subject);
            }
          }
        }
      }
      this.prune();
      return { added };
    });
  }
  status() {
    const config = this.config();
    const health = {};
    for (const source of sources) {
      const { signature, ...stats } = this.get(source) || {};
      health[source] = stats;
    }
    const counts = Object.fromEntries(this.db.prepare("SELECT state,COUNT(*) AS n FROM events WHERE created>=? GROUP BY state")
      .all(this.now()-7*day).map(r => [r.state,r.n]));
    return { config, health, counts, lastRead:this.get("lastRead"), lastDecision:this.get("lastDecision"),
      dot:this.eventStatus() };
  }
  eventStatus() {
    const sub=this.get("dotSub");
    const last=this.get("dotDelivery");
    // A manual inbox read or a decision on an older item is not evidence that
    // a newly delivered event was handled. Count only this subscription's rows.
    const progress={queued:0,accepted:0,pendingAfterDelivery:0,
      acceptedBySource:Object.fromEntries(sources.map(s=>[s,0])),statesAfterDelivery:{}};
    if (sub) {
      const rows=this.db.prepare(`SELECT e.source,e.state,q.result,count(*) AS n
        FROM dot_queue q JOIN events e ON e.id=q.event
        WHERE q.subscription=? AND e.created>=? GROUP BY e.source,e.state,q.result`)
        .all(sub.id,this.now()-7*day);
      for (const {source,state,result,n} of rows) {
        if (result==="queued") progress.queued+=n;
        if (result!=="accepted" || !sources.includes(source)) continue;
        progress.accepted+=n;
        progress.acceptedBySource[source]+=n;
        if (state==="pending") progress.pendingAfterDelivery+=n;
        if (["pending","notify","follow","archive","done","snooze"].includes(state)) {
          progress.statesAfterDelivery[state]=(progress.statesAfterDelivery[state]||0)+n;
        }
      }
    }
    return { subscribed:Boolean(sub && sub.expires>this.now()), expires:sub?.expires || null, ...progress,
      delivery:last ? {at:last.at,result:last.result,status:last.status} : null };
  }
  enabled(source) { return sources.includes(source) && this.config()[source]; }
  // Owner-selected anchors are scoped to one pinned conversation. No
  // notification content, model output or keyword can create a watch.
  scheduleChoice(body) {
    return this.write(()=>{
      const item=this.event(body?.id);
      check(body.revision===item.revision,"事项已变化，请刷新",409);
      if(body.remove===true){
        this.db.prepare("DELETE FROM schedule_watches WHERE event=?").run(item.id);
      } else {
        const label=clean(body.label,60);
        check(label && label===body.label.trim(),"请填写要跟进的具体日程或会议名称");
        check(this.enabled(item.source) && !!this.db.prepare("SELECT 1 FROM heads WHERE source=? AND subject=?")
          .get(item.source,item.subject),"请先确认来源仍然置顶",409);
        check(this.db.prepare("SELECT count(*) n FROM schedule_watches").get().n<40,"已达关注上限",409);
        this.db.prepare("INSERT OR REPLACE INTO schedule_watches VALUES (?,?,?)").run(item.id,label,this.now());
      }
      return {ok:true};
    });
  }
  scheduleOptions(item) {
    return this.db.prepare(`SELECT w.event AS id, w.label FROM schedule_watches w
      JOIN events anchor ON anchor.id=w.event
      WHERE anchor.source=? AND anchor.subject=? AND anchor.created>=? AND w.started<=?
        AND w.event!=? ORDER BY w.started DESC LIMIT 40`)
      .all(item.source,item.subject,this.now()-7*day,item.created,item.id);
  }
  // Read one already collected item for the explicitly paired Dot phone.
  // No scan, history listing, read receipt, UI activation or model decision.
  lookupPreview(query) {
    const now=this.now();
    if (query?.kind==="alert") {
      const match=typeof query.id==="string" && /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})-([0-9]{1,10})$/.exec(query.id);
      if (!match) return {error:"invalid"};
      const item=this.db.prepare(`SELECT source,name,created,summary FROM events
        WHERE id=? AND revision=? AND created>=? AND
         ((state='notify' AND alerted>=?) OR (state='snooze' AND due<=? AND due>=?))`)
        .get(match[1],Number(match[2]),now-7*day,now-day,now,now-day);
      if (!item || !this.enabled(item.source)) return {error:"gone"};
      return {item};
    }
    if (query?.kind!=="latest" || !sources.includes(query.source) ||
        typeof query.name!=="string" || query.name.length>160) return {error:"invalid"};
    const source=query.source, name=clean(query.name,80);
    if (!name || name!==query.name.trim()) return {error:"invalid"};
    if (!this.enabled(source)) return {error:"paused"};
    const subject=hash(source+"\n"+name);
    const item=this.db.prepare(`SELECT e.source,e.name,e.created,e.preview,h.digest FROM events e
      INNER JOIN heads h ON e.source=h.source AND e.subject=h.subject
      WHERE e.source=? AND e.subject=? AND e.name=? AND e.created>=?
      ORDER BY e.created DESC,e.rowid DESC LIMIT 1`).get(source,subject,name,now-7*day);
    if (!item || hash(item.preview)!==item.digest) return {error:"missing"};
    const health=this.get(source);
    return {item:{source,name,created:item.created,preview:item.preview},
      limited:!health?.success || now-health.success>120000 || health.status!=="ok"};
  }
  signal() {
    const now = this.now();
    const config = this.config();
    const enabled = sources.map(s => config[s] ? s : "");
    if (!enabled.some(Boolean)) return { state:"paused" };
    const next = this.db.prepare(`SELECT id,revision FROM events
      WHERE created>=? AND (state='pending' OR (state='follow' AND due<=?))
      AND source IN (?,?) ORDER BY created,rowid LIMIT 1`).get(now-7*day,now,...enabled);
    if (next) return { state:"ready", id:next.id, revision:next.revision };
    const { due } = this.db.prepare(`SELECT MIN(due) AS due FROM events WHERE created>=?
      AND state='follow' AND source IN (?,?)`).get(now-7*day,...enabled);
    return { state:"waiting", due };
  }
  readSignal(id) {
    check(typeof id==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id),"无效事件编号");
    return this.write(()=>{
      const row=this.event(id);
      const { subject,updated,alerted,...item }=row;
      check(this.enabled(item.source), "来源已暂停", 409);
      check(item.state==="pending" || (item.state==="follow" && item.due<=this.now()),"该事件已处理或未到期",409);
      this.set("lastRead",this.now());
      const schedules=this.scheduleOptions(row);
      if(schedules.length)item.schedules=schedules;
      return item;
    });
  }
  inbox() {
    const now = this.now();
    const rows = this.db.prepare(`SELECT id,revision,source,name,preview,created,state,summary,due FROM events
      WHERE created>=? AND (state='pending' OR (state='follow' AND due<=?)) AND source IN (?,?)
      ORDER BY created,rowid LIMIT 30`).all(now-7*day, now, ...sources.map(s => this.enabled(s) ? s : ""));
    this.set("lastRead", now);
    return rows;
  }
  event(id) {
    const row = this.db.prepare("SELECT * FROM events WHERE id=? AND created>=?").get(clean(id,64),this.now()-7*day);
    check(row, "找不到该条记录", 404);
    return row;
  }
  context(id) {
    const row = this.event(id);
    check(this.enabled(row.source), "来源已暂停", 409);
    return this.db.prepare(`SELECT id,revision,source,name,preview,created,state,summary,due FROM events
      WHERE subject=? AND created>=? ORDER BY created DESC,rowid DESC LIMIT 12`).all(row.subject,this.now()-7*day);
  }
  decide(body, owner = false) {
    return this.write(() => {
      const row = this.event(body?.id);
      const action = body.action;
      const now = this.now();
      check(body.revision === row.revision, "事项已有新进展，请刷新", 409);
      if (owner) {
        check(["done","snooze"].includes(action) && !["done","archive"].includes(row.state), "该操作不可用");
      } else {
        check(this.enabled(row.source), "来源已暂停", 409);
        check(["notify","follow","archive","done"].includes(action), "无效判断");
        check(["pending","follow","notify"].includes(row.state), "事项已关闭", 409);
        check(action !== "notify" || row.state !== "notify", "已通知", 409);
      }
      const summary = owner ? row.summary : clean(body.summary,200);
      if (action === "notify" || action === "follow") check(summary, "请提供判断依据");
      const due = action === "snooze" ? now+3600000 : action === "follow" ? body.due : null;
      if (action === "follow" || action === "snooze") {
        check(Number.isSafeInteger(due) && due>now && due<row.created+7*day, "跟进时间需在保留期内且晚于现在");
      }
      const alerted = action === "notify" ? now : null;
      this.db.prepare(`UPDATE events SET state=?, summary=?, due=?, alerted=?, revision=revision+1, updated=? WHERE id=?`)
        .run(action,summary,due,alerted,now,row.id);
      this.db.prepare("DELETE FROM schedule_matches WHERE event=?").run(row.id);
      if (!owner && action==="notify" && body.scheduleChange===true && typeof body.scheduleId==="string"
        && this.scheduleOptions(row).some(x=>x.id===body.scheduleId)) {
        this.db.prepare("INSERT INTO schedule_matches VALUES(?,?,?)").run(row.id,row.revision+1,body.scheduleId);
      }
      if (!owner) this.set("lastDecision",now);
      return { ok:true, id:row.id, revision:row.revision+1, state:action };
    });
  }
  page(filter = "active", offset = 0) {
    const where = filter === "history" ? "state IN ('archive','done')" : "state NOT IN ('archive','done')";
    const items = this.db.prepare(`SELECT id,revision,source,name,preview,created,state,summary,due FROM events
      WHERE ${where} AND created>=? ORDER BY updated DESC,rowid DESC LIMIT 31 OFFSET ?`)
      .all(this.now()-7*day,Math.min(1000,Math.max(0,Number.parseInt(offset,10)||0)));
    const choices=this.db.prepare("SELECT label FROM schedule_watches WHERE event=?");
    return { ...this.status(), items:items.slice(0,30).map(item=>({
      ...item,scheduleLabel:choices.get(item.id)?.label||"",scheduleUntil:item.created+7*day
    })), more:items.length>30 };
  }
  nextSnooze(now) {
    return this.db.prepare("SELECT MIN(due) AS due FROM events WHERE state='snooze' AND due>?").get(now).due;
  }
  alerts(now = this.now()) {
    return this.db.prepare(`SELECT id,revision,source,COALESCE(alerted,due) AS stamp FROM events
      WHERE created>=? AND ((state='notify' AND alerted>=?) OR (state='snooze' AND due<=? AND due>=?))
      AND source IN (?,?) ORDER BY stamp DESC LIMIT 40`)
      .all(now-7*day,now-day,now,now-day,...sources.map(s=>this.enabled(s)?s:""))
      .map(r=>({ id:r.id+"-"+r.revision, createdAtMs:r.stamp,
        title:(r.source==="qq"?"QQ":"微信")+" · 置顶会话", body:"有需要你关注的事项，打开 Cantor 查看。" }));
  }
}
