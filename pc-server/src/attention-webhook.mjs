import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP, BlockList } from "node:net";

const blocked = new BlockList();
for (const item of ["0.0.0.0/8","10.0.0.0/8","100.64.0.0/10","127.0.0.0/8","169.254.0.0/16",
  "172.16.0.0/12","192.0.0.0/24","192.0.2.0/24","192.88.99.0/24","192.168.0.0/16",
  "198.18.0.0/15","198.51.100.0/24","203.0.113.0/24","224.0.0.0/3",
  "2001::/23","2001:db8::/32","2002::/16","3fff::/20"]) {
  const [address,bits] = item.split("/");
  blocked.addSubnet(address,Number(bits),isIP(address)===6?"ipv6":"ipv4");
}
export function publicAddress(address) {
  const type = isIP(address);
  return (type===4 || (type===6 && /^[23][0-9a-f]{3}:/i.test(address))) &&
    !blocked.check(address,type===6?"ipv6":"ipv4");
}
export function equalText(a,b) {
  if (typeof a!=="string" || typeof b!=="string") return false;
  const x=Buffer.from(a),y=Buffer.from(b);
  return x.length===y.length && timingSafeEqual(x,y);
}
export function callbackUrl(value) {
  const url=new URL(value);
  if (url.protocol!=="https:" || url.port || url.hash || url.username || url.password ||
      !/(^|\.)(openai\.com|chatgpt\.com)$/.test(url.hostname)) throw new Error("invalid_callback");
  return url;
}
export function signingKey(secret) {
  if (typeof secret!=="string" || !/^whsec_[A-Za-z0-9+/]{32,86}={0,2}$/.test(secret)) throw new Error("invalid_key");
  const key=Buffer.from(secret.slice(6),"base64");
  if (key.length<24 || key.length>64 || key.toString("base64").replace(/=+$/,"")!==secret.slice(6).replace(/=+$/,""))
    throw new Error("invalid_key");
  return key;
}
export function signedRequest(subscription,payload,now) {
  const id=payload.eventId || "check_"+randomBytes(16).toString("hex");
  const timestamp=String(Math.floor(now/1000));
  const body=JSON.stringify(payload);
  const keys=[subscription.secret];
  if (subscription.previous && subscription.rotateUntil>now) keys.push(subscription.previous);
  const signatures=keys.map(secret=>"v1,"+createHmac("sha256",signingKey(secret))
    .update([id,timestamp,body].join(".")).digest("base64"));
  return {body,headers:{"content-type":"application/json","webhook-id":id,"webhook-timestamp":timestamp,
    "webhook-signature":signatures.join(" "),"x-mcp-subscription-id":subscription.id}};
}

// Some local network clients synthesize 198.18.0.0/15 for every name. Never
// connect a callback to those addresses. With explicit opt-in, resolve just
// the validated OpenAI hostname over HTTPS, then pin a checked public address.
export async function resolveCallback(url,signal,{resolve=lookup,query=fetch,dns=process.env.CANTOR_EVENT_DNS}={}) {
  const {hostname}=callbackUrl(url.href);
  let addresses=await resolve(hostname,{all:true});
  if (dns==="cloudflare" && addresses.length && addresses.every(({address})=>/^198\.1[89]\./.test(address))) {
    const endpoint=new URL("https://cloudflare-dns.com/dns-query");
    endpoint.searchParams.set("name",hostname);
    endpoint.searchParams.set("type","A");
    const response=await query(endpoint,{headers:{Accept:"application/dns-json"},signal,redirect:"error"});
    if (!response.ok) throw new Error("invalid_address");
    const answer=await response.json();
    if (answer.Status!==0 || !Array.isArray(answer.Answer)) throw new Error("invalid_address");
    addresses=answer.Answer.filter(i=>i.type===1 && isIP(i.data)===4).map(i=>({address:i.data,family:4}));
  }
  if (!addresses.length || addresses.some(r=>!publicAddress(r.address))) throw new Error("invalid_address");
  signal.throwIfAborted();
  return addresses.find(r=>r.family===4) || addresses[0];
}

export async function sendSigned(url,packet,signal) {
  const target=await resolveCallback(url,signal);
  return new Promise((resolve,reject)=>{
    const req=request({method:"POST",hostname:target.address,port:443,servername:url.hostname,
      path:url.pathname+url.search,agent:false,signal,rejectUnauthorized:true,
      headers:{...packet.headers,host:url.hostname}},res=>{
      let data="";
      res.setEncoding("utf8");
      res.on("data",chunk=>{data+=chunk;if(data.length>8192)res.destroy(new Error("response_too_large"));});
      res.on("error",reject);
      res.on("end",()=>{
        let challenge;
        try {challenge=JSON.parse(data).challenge;} catch {}
        resolve({status:res.statusCode,challenge});
      });
    });
    req.on("error",reject);
    req.end(packet.body);
  });
}
