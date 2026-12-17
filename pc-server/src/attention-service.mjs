import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { AttentionStore, sources } from "./attention-store.mjs";
import { watchAttentionAlerts } from "./attention-alerts.mjs";
import { checkCloudAlerts, pushStatus } from "./huawei-relay.mjs";
import { configuredTunnelHealth } from "./attention-tunnel-status.mjs";

const script = fileURLToPath(new URL("../../scripts/capture-attention.py", import.meta.url));

// The collector never schedules its own work. One in-flight read per host,
// bounded IPC, and an immediate exit on pause, parent exit or timeout.
export class PreviewWorker {
  constructor(launch=()=>spawn("python",["-B",script,"--stream"],{
    windowsHide:true, stdio:["pipe","pipe","ignore"]
  })) {
    this.launch=launch;
  }
  close() {
    const child=this.child;
    this.child=null;
    if (child) {
      child.stdin.end();
      child.kill();
    }
    this.finish?.(null);
  }
  open() {
    const child=this.child=this.launch();
    const stop=()=>{if (this.child===child) this.close();};
    child.once("error",stop);
    child.once("close",stop);
    child.stdin.on("error",stop);
    child.stdout.on("error",stop);
    child.stdout.setEncoding("utf8");
    let buffer="";
    child.stdout.on("data",chunk=>{
      if (this.child!==child) return;
      buffer+=chunk;
      if (buffer.length>100000 || !this.finish) return stop();
      if (!buffer.includes("\n")) return;
      try {
        const report=JSON.parse(buffer);
        buffer="";
        if (!report || typeof report!=="object" || Array.isArray(report)) return stop();
        this.finish(report);
      } catch { stop(); }
    });
  }
  read(config,previous,signal) {
    if (this.finish || signal.aborted) return Promise.resolve({});
    if (!this.child) this.open();
    return new Promise(resolve=>{
      let status="unavailable";
      const stop=()=>this.close();
      const timer=setTimeout(()=>{status="timeout";stop();},25000);
      this.finish=report=>{
        clearTimeout(timer);
        signal.removeEventListener("abort",stop);
        this.finish=null;
        resolve(report || Object.fromEntries(sources.filter(s=>config[s]).map(s=>[s,{status}])));
      };
      signal.addEventListener("abort",stop,{once:true});
      const {wechat,qq,tray}=config;
      const wechatKeepOpen=wechat === true && config.wechatKeepOpen === true;
      const wechatReturnTop=wechat === true && config.wechatReturnTop === true;
      this.child.stdin.write(JSON.stringify({wechat,qq,tray,wechatKeepOpen,wechatReturnTop,previous})+"\n");
    });
  }
}

export function capturePreviews(config, previous, signal) {
  const selected = sources.filter(s => config[s]);
  const failed = status => Object.fromEntries(selected.map(s=>[s,{status}]));
  if (process.platform !== "win32") return Promise.resolve(failed("unsupported"));
  return new Promise(resolve => {
    const args = ["-B",script,"--pipe", ...selected.flatMap(s=>["--source",s])];
    if (config.tray && config.qq) args.push("--tray");
    if (config.wechat && config.wechatKeepOpen === true) args.push("--keep-wechat-open");
    const child = spawn("python",args,{ windowsHide:true, stdio:["pipe","pipe","ignore"],signal });
    let output = "";
    const timeout = setTimeout(()=>child.kill(), 25000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data",chunk=>{
      output += chunk;
      if (output.length>100000) child.kill();
    });
    child.stdin.on("error",()=>{});
    child.on("error",()=>resolve(failed("unavailable")));
    child.on("close",(code, sig)=>{
      clearTimeout(timeout);
      if (!code && !sig) {
        try { return resolve(JSON.parse(output)); } catch {}
      }
      resolve(failed(sig ? "timeout" : "unavailable"));
    });
    child.stdin.end(JSON.stringify(previous));
  });
}

export class AttentionService {
  constructor({dataDir, capture=capturePreviews, now=Date.now, start=true}) {
    this.store = new AttentionStore(dataDir,now);
    this.capture = capture;
    this.now = now;
    if (start) {
      if (capture===capturePreviews && process.platform==="win32") {
        this.worker=new PreviewWorker();
        this.capture=this.worker.read.bind(this.worker);
      }
      this.timer = setInterval(()=>this.scheduledCheck().catch(()=>{}),this.worker ? 4000 : 45000);
      this.timer.unref();
      if (sources.some(s=>this.store.enabled(s))) void this.tick().catch(()=>{});
    }
  }
  async scheduledCheck() {
    if (!this.cloudCheck && this.store.get("huaweiPush")?.enabled) {
      this.cloudCheck=checkCloudAlerts(this.store).catch(()=>{}).finally(()=>{this.cloudCheck=null;});
    }
    const elapsed=this.now()-this.store.get("scanStart",0);
    return this.tick(Boolean(this.worker && elapsed>=0 && elapsed<45000));
  }
  setAlertSink(send) {
    if (send) this.stopAlerts ??= watchAttentionAlerts(this.store, send);
    else {
      this.stopAlerts?.();
      this.stopAlerts = null;
    }
  }
  async tick(visibleOnly=false) {
    if (this.running) return this.running;
    if (this.now()-this.store.lastPrune >= 3600000) this.store.prune();
    const config = this.store.config();
    if (!sources.some(s=>config[s])) {
      this.worker?.close();
      return { paused:true };
    }
    // Coordinate one-shot skill reads and the long-lived server without a second port.
    const claimed = visibleOnly || this.store.write(()=>{
      const last = this.store.get("scanStart",0);
      if (last && this.now()-last < 30000 && this.now()>=last) return false;
      this.store.set("scanStart",this.now());
      return true;
    });
    if (!claimed) return { recent:true };
    const previous = Object.fromEntries(sources.map(s=>[s,this.store.get(s)?.signature || ""]));
    this.controller = new AbortController();
    const signal = this.controller.signal;
    // Quick checks never show a tray window or replace a valid observation
    // with a transient layout error. Full checks report all health counters.
    this.running = this.capture(visibleOnly ? {...config,tray:false} : config,previous,signal).then(result=>{
      if (signal.aborted) return { discarded:true };
      if (visibleOnly) {
        result=Object.fromEntries(sources.filter(s=>config[s] && result[s] && !result[s].unchanged &&
          ["ok","no_pins","partial"].includes(result[s].status) &&
          !(result[s].status==="no_pins" && this.store.get(s)?.status==="no_pins")).map(s=>[s,result[s]]));
        if (!Object.keys(result).length) return { added:0 };
      }
      return this.store.scan(result,config.generation);
    }).finally(()=>{this.running=null;this.controller=null;});
    return this.running;
  }
  change(body) {
    if (body?.operation==="clear") this.store.purge(body.generation);
    else this.store.configure(body);
    this.controller?.abort();
    this.worker?.close();
    this.store.set("scanStart",0);
    return this.store.status();
  }
  async request(operation, input = {}) {
    switch (operation) {
      case "page": {
        const page=this.store.page(input.filter,input.offset);
        page.cloudPush=pushStatus(this.store);
        page.tunnel=await configuredTunnelHealth(this.store.folder);
        return page;
      }
      case "alerts": return { alerts:this.store.alerts() };
      case "schedule": return this.store.scheduleChoice(input);
      case "owner": return this.store.decide(input,true);
      case "config": {
        const result = this.change(input);
        void this.tick().catch(()=>{});
        return result;
      }
      case "refresh": return this.tick();
      default: throw Object.assign(new Error("未知关注操作"),{status:404});
    }
  }
  async close() {
    this.setAlertSink(null);
    clearInterval(this.timer);
    this.controller?.abort();
    this.worker?.close();
    await this.running?.catch(()=>{});
    await this.cloudCheck;
    this.store.close();
  }
}
