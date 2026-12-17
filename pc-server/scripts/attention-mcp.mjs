import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { defaultDataDir } from "../src/instance-identity.mjs";
import { AttentionStore } from "../src/attention-store.mjs";
import { serveAttentionMcp } from "../src/attention-mcp.mjs";

const store=new AttentionStore(defaultDataDir());
const file=join(store.folder,"mcp-owner.key");
try {await writeFile(file,randomBytes(32),{flag:"wx",mode:0o600});}
catch(e) {if (e.code!=="EEXIST") throw e;}
const key=await readFile(file);
const port=Number(process.env.CANTOR_EVENT_PORT || 43319);
const mcp=await serveAttentionMcp({store,key,port});
const base=process.env.CANTOR_EVENT_ORIGIN;
const url=base ? new URL(base) : null;
if (url && (url.protocol!=="https:" || url.username || url.password || url.search || url.hash || url.pathname!=="/"))
  throw new Error("Expected dedicated HTTPS origin");
const path=join(store.folder,"mcp-address.txt");
await writeFile(path,(url?.origin || mcp.origin)+mcp.endpoint,{mode:0o600});
console.log("Cantor MCP listening on 127.0.0.1:"+port+". Private address saved in the local attention folder.");
async function stop() {
  await mcp.close();
  store.close();
}
process.once("SIGINT",stop);
process.once("SIGTERM",stop);
