import { monitorAttention,setAttentionRecovery,setDesktopRecovery } from "../src/attention-uptime.mjs";
const args=process.argv.slice(2);
try {
  if (args[0]==="enable" || args[0]==="disable") {
    await setAttentionRecovery(args[0]==="enable",{tunnel:args.includes("--installed-tunnel"),desktop:args.includes("--chatgpt-desktop"),
      dns:args.includes("--public-dns-fallback")?"cloudflare":null});
  } else if (["desktop-on","desktop-off"].includes(args[0])) {
    await setDesktopRecovery(args[0]==="desktop-on");
  } else if (!["check","watch-legacy"].includes(args[0])) throw Error();
  const status=await monitorAttention({legacy:args[0]==="watch-legacy",inspect:args[0]!=="watch-legacy"});
  console.log(JSON.stringify(status));
} catch {
  console.error("无法核对当前 Cantor 安装，请检查主机和置顶关注配置。");
  process.exitCode=1;
}
