import {createServer} from "node:http";
import {once} from "node:events";
import {watch} from "node:fs";
import {createHmac} from "node:crypto";
import {AttentionEvents} from "./attention-events.mjs";
import {equalText} from "./attention-webhook.mjs";

// Separate listener and capability from the paired Cantor host. No chat read/write
// tools, admin operations or desktop proxy are mounted on this server.
export async function serveAttentionMcp({store,key,port=0,send,autoFlush=true}) {
  const events=new AttentionEvents({store,key,send});
  const endpoint="/"+createHmac("sha256",key).update("cantor-mcp-path-v1").digest("base64url")+"/mcp";
  let closed=false, timer, watcher, pumping, closing;
  const kick=()=>{
    if (closed || pumping) return;
    pumping=events.flush().catch(()=>{}).finally(()=>{pumping=null;});
  };
  const server=createServer(async(req,res)=>{
    function reply(status,payload) {
      res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",
        "X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'"});
      res.end(payload===undefined ? undefined : JSON.stringify(payload));
    }
    let id=null;
    try {
      if (closed || !equalText(req.url,endpoint) || req.headers.origin || req.headers["sec-fetch-site"]==="cross-site")
        return reply(404);
      if (req.method!=="POST") {res.setHeader("Allow","POST");return reply(405);}
      if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) return reply(415);
      const chunks=[];
      let size=0;
      for await (const bytes of req) {
        size+=bytes.length;
        if (size>65536) return reply(413);
        chunks.push(bytes);
      }
      let rpc;
      try { rpc=JSON.parse(Buffer.concat(chunks).toString("utf8")); }
      catch {return reply(400,{jsonrpc:"2.0",id,error:{code:-32700,message:"Parse error"}});}
      if (rpc?.jsonrpc!=="2.0" || typeof rpc.method!=="string") return reply(400,{jsonrpc:"2.0",id,error:{code:-32600,message:"Invalid request"}});
      if (rpc.id===undefined && rpc.method.startsWith("notifications/")) return reply(202);
      if (!["string","number"].includes(typeof rpc.id)) return reply(400);
      id=rpc.id;
      const result=await events.rpc(rpc.method,rpc.params);
      reply(200,{jsonrpc:"2.0",id,result});
    } catch(e) {
      const error=[-32015,-32602,-32000,-32601].includes(e.code) ? {code:e.code,message:e.message,data:e.data} :
        {code:-32603,message:"Internal error"};
      if (!res.headersSent) reply(200,{jsonrpc:"2.0",id,error});
    }
  });
  server.headersTimeout=10000;
  server.requestTimeout=20000;
  server.maxConnections=24;
  server.listen(port,"127.0.0.1");
  await once(server,"listening");
  if (autoFlush) {
    watcher=watch(store.folder,(_kind,name)=>{if(!name || name.startsWith("inbox.sqlite")) kick();});
    watcher.on("error",()=>watcher.close());
    timer=setInterval(kick,2000);
    timer.unref();
    kick();
  }
  return {events,endpoint,origin:"http://127.0.0.1:"+server.address().port,
    close(){
      if (closing) return closing;
      closing=(async()=>{
        closed=true;
        clearInterval(timer);
        watcher?.close();
        events.controller?.abort();
        const drained=new Promise(resolve=>server.close(resolve));
        server.closeIdleConnections();
        await Promise.all([drained,pumping]);
      })();
      return closing;
    }};
}
