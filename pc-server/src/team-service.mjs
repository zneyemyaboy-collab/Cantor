import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { enabledProfile,accountId,modelRows,teamError,clip } from "../public/mobile-team-policy.js";
import { newTeam,controlTeam,tickTeam,runningTeam,inFlight,viewJob } from "../public/mobile-team-run.js";
import { TeamFiles } from "./team-files.mjs";
import { isInternalSubagentThread } from "./thread-access.mjs";

function persistKey(j) {
  return JSON.stringify([j.state,j.revision,j.batch,j.calls,j.statusText,
    j.members.map(m=>[m.state,m.threadId,m.turnId,m.errors])]);
}

export class TeamService {
  #db;
  #closed=false;
  #jobs=new Map();
  #locked=new Set();
  #opening=new Set();
  #clock;
  #catalog;
  #forced=0;

  constructor({hub,dataDir,notify=()=>{},interval=2200}) {
    this.hub=hub;
    this.file=join(dataDir,"team-jobs.sqlite");
    this.files=new TeamFiles(dataDir);
    this.notify=notify;
    this.interval=interval;
  }

  get busy() {
    return this.#locked.size>0 || this.#opening.size>0 || [...this.#jobs.values()].some(j=>j.state==="running");
  }

  #open(create=false) {
    if(this.#closed)throw teamError("电脑服务正在关闭");
    if(this.#db || (!create && !existsSync(this.file)))return;
    const db=new DatabaseSync(this.file);
    try{
      db.exec("PRAGMA busy_timeout=500; CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, stamp INTEGER NOT NULL, snapshot TEXT NOT NULL)");
      // A restart cannot determine whether a call crossed the provider boundary.
      // Recover history for review, never automatically replay a prior run.
      for(const row of db.prepare("SELECT snapshot FROM teams ORDER BY stamp DESC LIMIT 40").all()){
        const job=JSON.parse(row.snapshot);
        if(!job) continue;
        if(runningTeam(job)){
          job.state="interrupted";
          job.statusText="服务重启，未重新派发。请先查看原会话。";
        }
        this.#jobs.set(job.id,job);
      }
      this.#db=db;
    }catch(e){db.close();throw e;}
  }
  #record(j) {
    if(this.#closed)return;
    j.updatedAt=Date.now();
    this.#db.prepare("INSERT OR REPLACE INTO teams(id,stamp,snapshot) VALUES(?,?,?)").run(j.id,j.updatedAt,JSON.stringify(j));
    if(["stopped","done"].includes(j.state))this.files.release(j.id);
    try{this.notify({id:j.id,state:j.state,statusText:j.statusText,threadId:j.sourceThreadId});}catch{}
  }
  list() {
    this.#open();
    return [...this.#jobs.values()].sort((a,b)=>b.updatedAt-a.updatedAt).map(viewJob);
  }
  async catalog(accounts) {
    const key=[...accounts].sort().join(",");
    if(this.#catalog?.key===key && Date.now()-this.#catalog.at<15000)return this.#catalog.job;
    const job=(async()=>{
      const profiles=(await this.hub.listProvidersAndProfiles()).profiles.filter(p=>enabledProfile(p)&&accounts.includes(accountId(p)));
      const items=await Promise.allSettled(profiles.map(async p=>{
        const data=await this.hub.listModels({provider:p.provider,profileId:p.id||"default"});
        return modelRows(p,data?.data||[]);
      }));
      return items.flatMap(item=>item.status==="fulfilled"?item.value:[]);
    })();
    this.#catalog={key,job,at:Date.now()};
    return job;
  }

  async command(input) {
    this.#open(true);
    const id=input?.id;
    if(typeof id!=="string" || !/^[A-Za-z0-9_-]{12,80}$/.test(id))throw teamError("团队编号无效");
    if(input.action!=="start"){
      const j=this.#jobs.get(id);
      if(!j)throw teamError("没有找到这次调度");
      if (input.action==="accept" && j.cfg.files && j.state==="review") {
        const final=j.members.find(m=>m.key===j.finalKey);
        if (!final?.proof || (await this.files.proof(j,final)).signature!==final.proof.signature) {
          throw teamError("文件在验收后已变化，请重新核对");
        }
      }
      controlTeam(j,input);
      this.#record(j);
      this.#wake();
      return {ok:true,teamId:id,threadId:j.sourceThreadId};
    }
    if(this.#opening.has(id) || this.#db.prepare("SELECT id FROM teams WHERE id=?").get(id))throw teamError("已有同编号调度，请先核对工作台");
    if(this.#opening.size+[...this.#jobs.values()].filter(runningTeam).length>=3)throw teamError("最多同时跟踪三个团队，请先完成其中一个");
    const accounts=input.accounts;
    if(!Array.isArray(accounts) || !accounts.length || accounts.length>8 || accounts.some(k=>typeof k!=="string"||k.length>100)) throw teamError("请指定允许参与的账号");
    if(typeof input.sourceThreadId!=="string" || !/^(codex|antigravity|deepseek):/.test(input.sourceThreadId))throw teamError("请选择工作区");
    this.#opening.add(id);
    try{
      const data=await this.hub.readThread(input.sourceThreadId,{limit:1,detail:"auto",passive:true});
      if(isInternalSubagentThread(data?.thread))throw teamError("不能使用内部会话");
      const job=newTeam(input,await this.catalog(accounts),data.thread);
      if(input.expectedCwd!==job.cwd)throw teamError("项目目录已变化，请重新核对");
      await this.files.init(job);
      if(this.#closed)throw teamError("服务正在停止");
      this.#record(job);
      this.#jobs.set(id,job);
      const stale=[...this.#jobs.values()].filter(x=>!runningTeam(x)).sort((a,b)=>b.updatedAt-a.updatedAt).slice(30);
      for (const x of stale){
        this.#jobs.delete(x.id);
        this.files.release(x.id);
        // Drop the old job text, keep the ID reservation to reject old retries.
        this.#db.prepare("UPDATE teams SET snapshot='null',stamp=0 WHERE id=?").run(x.id);
      }
      this.#wake();
      return {ok:true,teamId:id,threadId:job.sourceThreadId};
    }finally{this.#opening.delete(id);}
  }
  #wake() {
    if(this.#closed)return;
    if(!this.#clock){
      this.#clock=setInterval(()=>this.pulse(),this.interval);
      this.#clock.unref?.();
    }
    clearTimeout(this.#forced);
    this.#forced=setTimeout(()=>this.pulse(),15);
    this.#forced.unref?.();
  }
  async pulse() {
    if(this.#closed)return;
    const jobs=[...this.#jobs.values()].filter(runningTeam);
    if(!jobs.length){
      clearInterval(this.#clock);this.#clock=undefined;
      return;
    }
    // Conservatively count all reservations on the host, including other jobs.
    let capacity=Math.max(0,6-jobs.reduce((n,j)=>n+j.members.filter(inFlight).length,0));
    await Promise.all(jobs.map(async j=>{
      if(this.#locked.has(j.id))return;
      this.#locked.add(j.id);
      const before=persistKey(j);
      const slots=Math.min(capacity,Math.max(0,j.cfg.parallel-j.members.filter(inFlight).length));
      if(j.state==="running")capacity-=slots;
      try {
        await tickTeam(j,{
          allowed:()=>!this.#closed,
          slots:()=>slots,
          catalog:job=>this.catalog(job.cfg.accounts),
          reserve:job=>this.#record(job),
          prepare:async(job,m)=>{m.cwd=await this.files.prepare(job,m);},
          proof:(job,m)=>this.files.proof(job,m),
          start:async(job,m,text)=>{
            const {provider,profileId,model,effort}=m.pick;
            const result=await this.hub.startThread({
              provider,profileId,model,effort,text,cwd:m.cwd,teamMode:true,
              memoryBrief:false,permissionMode:m.writable?"workspace":provider==="codex"?"safe":"plan",
            });
            return result;
          },
          read:async(job,m)=>{
            const data=await this.hub.readThread(m.threadId,{detail:"auto",limit:2,passive:true});
            if(data.thread?.cwd && m.cwd && data.thread.cwd!==m.cwd)throw teamError("成员工作区发生变化");
            return data;
          },
        });
        if(!this.#closed && before!==persistKey(j))this.#record(j);
      }catch {
        j.state="blocked";j.statusText="本机记录异常，已停止新增任务";
      }finally{this.#locked.delete(j.id);}
    }));
  }
  close() {
    if (this.#closed) return;
    this.#closed=true;
    clearTimeout(this.#forced);clearInterval(this.#clock);
    this.#db?.close();
  }
}
