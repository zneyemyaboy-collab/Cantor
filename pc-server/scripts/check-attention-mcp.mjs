// Run locally only. Never print the private path or the endpoint's response.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { defaultDataDir } from "../src/instance-identity.mjs";

try {
  const base="http://127.0.0.1:"+Number(process.env.CANTOR_EVENT_PORT || 43319);
  const address=new URL(await readFile(join(defaultDataDir(),"attention","mcp-address.txt"),"utf8"));
  if (address.origin!==base || address.username || address.password || address.search || address.hash ||
      !/^\/[A-Za-z0-9_-]{43}\/mcp$/.test(address.pathname)) throw new Error();
  async function check(method) {
    const response=await fetch(address,{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({jsonrpc:"2.0",id:1,method,params:{}}),redirect:"error",signal:AbortSignal.timeout(2500)});
    if (!response.ok) throw new Error();
    return (await response.json()).result;
  }
  const server=await check("initialize");
  const {events}=await check("events/list");
  const {tools}=await check("tools/list");
  if (server.serverInfo.name!=="cantor-attention" || !server.capabilities.events ||
      events.length!==1 || events[0].name!=="cantor.preview.changed" ||
      tools.length!==1 || tools[0].name!=="cantor_connection") throw new Error();
  console.log("Cantor MCP local event endpoint OK");
} catch {
  console.error("Cantor MCP local endpoint unavailable");
  process.exitCode=1;
}
