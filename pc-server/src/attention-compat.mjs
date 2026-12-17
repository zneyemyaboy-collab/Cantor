// Transitional loopback-only adapter for a paired host that cannot restart mid-session.
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

function registration(id, port, instanceId) {
  return JSON.stringify({id,name:"置顶关注（仅限本人）",origin:"http://127.0.0.1:"+port,enabledInstanceIds:[instanceId],
    description:"仅供已配对的 Cantor 通知中心使用，请勿分享。电脑端完成更新后退出。"});
}

export async function serveAttention({appsDir, instanceId, service}) {
  if (!appsDir || !instanceId || !service) throw new Error("Missing host binding");
  const file=join(appsDir,"cantor-attention.json");
  const previous=await readFile(file,"utf8").catch(e=>{if(e.code!=="ENOENT") throw e;return null;});
  let id="cantor-attention-"+randomBytes(12).toString("hex"), port=0;
  if (previous!==null) {
    // Recover an interrupted process on its original loopback listener. Never
    // remove a live registration or accept an arbitrary file, host or instance.
    const prior=JSON.parse(previous);
    const match=/^http:\/\/127\.0\.0\.1:([1-9][0-9]{3,4})$/.exec(prior?.origin);
    port=Number(match?.[1]);
    if (!/^cantor-attention-[a-f0-9]{24}$/.test(prior?.id) || !Number.isInteger(port) ||
        port<1024 || port>65535 || registration(prior.id,port,instanceId)!==previous)
      throw new Error("Unrecognized attention registration");
    id=prior.id;
  }
  const server = createServer(async (req,res)=>{
    const send = (code,body={error:{message:"无法读取关注服务"}})=>{
      res.writeHead(code,{"Cache-Control":"no-store","Content-Type":"application/json; charset=utf-8",
        "X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'"});
      res.end(JSON.stringify(body));
    };
    try {
      if (req.headers["x-ac-proxied-app"] !== id || req.headers["sec-fetch-site"]==="cross-site") return send(403);
      if (req.method==="GET" && req.url==="/") return send(200,{message:"请从 Cantor 通知中心打开置顶关注。此扩展仅限本人使用，请勿分享。"});
      if (req.method!=="POST" || req.url!=="/api/attention") return send(404);
      if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) return send(415);
      const chunks=[];
      let size=0;
      for await (const chunk of req) {
        size+=chunk.length;
        if (size>4096) return send(413);
        chunks.push(chunk);
      }
      let body;
      try { body=JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch {return send(400);}
      if (body?.instanceId!==instanceId) return send(403);
      send(200,await service.request(body.operation,body.input));
    } catch (e) {
      if (!res.headersSent) send(e.status || 500,e.status ? {error:{message:e.message}} : undefined);
    }
  });
  server.requestTimeout=10000;
  server.headersTimeout=5000;
  server.listen({port,host:"127.0.0.1",exclusive:true});
  await once(server,"listening");
  const origin="http://127.0.0.1:"+server.address().port;
  const record=registration(id,server.address().port,instanceId);
  try {
    if (previous===null) {
      await mkdir(appsDir,{recursive:true});
      await writeFile(file,record,{flag:"wx",mode:0o600});
    } else if (await readFile(file,"utf8")!==record) throw new Error("Attention registration changed");
  } catch(e) { server.close();throw e; }
  return {origin,id,async close(){
    server.close();
    server.closeAllConnections();
    if (await readFile(file,"utf8").catch(()=>"")===record) await unlink(file);
  }};
}
