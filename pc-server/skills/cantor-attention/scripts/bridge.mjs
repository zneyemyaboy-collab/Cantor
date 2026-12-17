import { AttentionService } from "../../../src/attention-service.mjs";
import { defaultDataDir } from "../../../src/instance-identity.mjs";
import { waitForAttention } from "../../../src/attention-wait.mjs";
import { configuredTunnelHealth } from "../../../src/attention-tunnel-status.mjs";
import { dispatchCloudAlert, pushStatus } from "../../../src/huawei-relay.mjs";

const [command, id] = process.argv.slice(2);
const service = new AttentionService({ dataDir:defaultDataDir(), start:false });
const { store } = service;
async function status() {
  return { ...store.status(), cloudPush:pushStatus(store), tunnel:await configuredTunnelHealth(store.folder) };
}
async function main() {
  switch (command) {
    case "status": return status();
    case "sync": return { result:await service.tick(), status:await status() };
    case "inbox": return { now:Date.now(), items:store.inbox() };
    case "wait": return waitForAttention(store,Number(id ?? 60)*1000);
    case "event": return {item:store.readSignal(id)};
    case "context": return { items:store.context(id) };
    case "decide": {
      let text = "";
      process.stdin.setEncoding("utf8");
      for await (const chunk of process.stdin) {
        text += chunk;
        if (text.length > 4096) throw new Error();
      }
      const result=store.decide(JSON.parse(text));
      if(result.state==="notify") {
        const out=await dispatchCloudAlert(store,result.id+"-"+result.revision).catch(()=>({accepted:false}));
        if(!out.skipped)result.cloudAccepted=out.accepted===true;
      }
      return result;
    }
    default: throw new Error();
  }
}
try {
  console.log(JSON.stringify(await main()));
} catch (error) {
  console.error(error.status ? error.message : "操作失败，请检查命令、输入格式和本地存储。");
  process.exitCode = 1;
} finally {
  await service.close();
}
