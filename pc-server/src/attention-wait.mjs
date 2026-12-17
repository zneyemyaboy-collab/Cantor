import { watch } from "node:fs";

// One scoped wait, no background task. The durable queue is authoritative even
// if Windows coalesces file notifications or a writer commits during setup.
export function waitForAttention(store, timeoutMs = 60000, signal) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300000)
    throw new RangeError("invalid timeout");
  return new Promise((resolve,reject)=>{
    let watcher, timer, settle, finished=false;
    const deadline=Date.now()+timeoutMs;
    function finish(result,error) {
      if (finished) return;
      finished=true;
      clearTimeout(timer);
      clearTimeout(settle);
      watcher?.close();
      signal?.removeEventListener("abort",cancel);
      if (error) reject(error);
      else resolve(result);
    }
    function cancel() { finish({state:"cancelled"}); }
    function inspect() {
      if (finished) return;
      try {
        const value=store.signal();
        if (value.state!=="waiting") return finish(value);
        const remaining=deadline-Date.now();
        if (remaining<=0) return finish({state:"timeout"});
        clearTimeout(timer);
        // Watcher loss recovery is local only. No application or model requests.
        timer=setTimeout(inspect,Math.min(remaining,5000,value.due ? Math.max(1,value.due-store.now()) : Infinity));
      } catch(error) { finish(null,error); }
    }
    if (signal?.aborted) return cancel();
    watcher=watch(store.folder,(_type,file)=>{
      if (file && !file.startsWith("inbox.sqlite")) return;
      clearTimeout(settle);
      settle=setTimeout(inspect,35);
    });
    watcher.once("error",error=>finish(null,error));
    signal?.addEventListener("abort",cancel,{once:true});
    inspect();
  });
}
