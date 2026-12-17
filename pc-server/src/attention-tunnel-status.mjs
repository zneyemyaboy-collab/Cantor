import { get } from "node:http";
import { existsSync } from "node:fs";
import { join } from "node:path";

// The client may be ready before it has ever received a control-plane reply.
// Display only these three aggregate metrics, never profile contents, logs,
// tunnel IDs, callback details or raw metrics from other services.
export function summarizeTunnelMetrics(text, now=Date.now()) {
  const values=new Map();
  for (const line of text.split(/\r?\n/)) {
    const hit=/^(liveness|readiness|commands_poll_last_successful_timestamp_seconds)(?:\{[^\r\n]*\})?\s+([0-9.eE+-]+)\s*$/.exec(line);
    if (hit) values.set(hit[1],Number(hit[2]));
  }
  if (values.get("liveness")!==1) return {state:"unknown"};
  if (values.get("readiness")===0) return {state:"starting"};
  if (values.get("readiness")!==1) return {state:"unknown"};
  const last=Math.round(values.get("commands_poll_last_successful_timestamp_seconds")*1000);
  if (!Number.isSafeInteger(last) || last<0 || last>now+30000) return {state:"unknown"};
  if (!last) return {state:"waiting"};
  return {state:now-last<=120000 ? "responding" : "stale", last};
}

function probe(port,path,maxBytes) {
  // The loopback port comes from the local integration, never an HTTP request.
  if (!Number.isInteger(port) || port<1 || port>65535) return Promise.resolve(null);
  return new Promise(resolve=>{
    const req=get({hostname:"127.0.0.1",port,path,agent:false,signal:AbortSignal.timeout(1200)},res=>{
      const invalid=()=>resolve(null);
      res.on("error",invalid);
      if (res.statusCode!==200) {invalid();res.destroy();return;}
      const parts=[];
      let size=0;
      res.on("data",part=>{
        size+=part.length;
        if (size>maxBytes) {invalid();res.destroy();return;}
        parts.push(part);
      });
      res.on("end",()=>resolve(Buffer.concat(parts).toString("utf8")));
    });
    req.on("error",err=>resolve(err.code==="ECONNREFUSED"?false:null));
  });
}

export async function readTunnelHealth(port=43320) {
  const body=await probe(port,"/metrics",524288);
  if (typeof body!=="string") return {state:body===false?"offline":"unknown"};
  return summarizeTunnelMetrics(body);
}

// Successful empty polls are normal. Only count actual commands enqueued by
// this process. Neither the caller's identity nor a subscription follows from this.
export async function readTunnelProgress(port=43320) {
  const [health,body]=await Promise.all([readTunnelHealth(port),probe(port,"/health/queue",16384)]);
  if (health.state!=="responding" || typeof body!=="string") return health;
  try {
    const snapshot=JSON.parse(body);
    const count=snapshot?.details?.enqueued;
    if (snapshot?.schema_version===1 && snapshot.component==="queue" && snapshot.status==="ok" &&
        Number.isSafeInteger(count) && count>=0) return {...health,receivedCommand:count>0};
  } catch {} // Unsupported clients still have the ordinary poll check.
  return health;
}

export function configuredTunnelHealth(folder) {
  // Only the dedicated Windows profile created according to the setup guide
  // uses this health port. HTTPS installations do not have a tunnel client.
  if (process.platform!=="win32" || !process.env.APPDATA ||
      !existsSync(join(folder,"mcp-address.txt")) ||
      !existsSync(join(process.env.APPDATA,"tunnel-client","cantor-attention.yaml"))) return null;
  return readTunnelProgress();
}
