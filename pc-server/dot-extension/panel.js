import { validateTarget } from "./scope.js";
const el = name => document.getElementById(name);
const panelVersion = 5;
const errors = {
  target: "请先切换到已登录的 ChatGPT Dot 对话页。",
  layout: "未找到匹配的 Dot 对话、作者和发送区。等页面加载完，再试一次。",
  host: "电脑连接程序未就绪。请检查 Cantor 主机和本机连接程序。",
  changed: "页面已刷新、切换或不再符合要求。请重新绑定。",
  locked: "配对失败次数过多。请重新绑定。",
  expired: "本次连接已过期。请重新绑定。",
  lost: "网页或电脑离线。请检查 Cantor 后重新绑定。"
};
let sending = false;
async function update(action = "status") {
  if (sending) return;
  sending = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const data = await chrome.runtime.sendMessage({ action, tabId: tab?.id });
    const canBind = !data.bound && !data.starting && validateTarget(tab);
    const seconds = Math.max(0, Math.ceil((data.pairUntil - Date.now()) / 1000));
    const show = data.bound && !data.paired && !!data.pin && seconds > 0;
    const reload = !data.bound && !data.starting && data.panelVersion !== panelVersion;
    const minutes = Math.max(0, Math.ceil(((data.reservedUntil || 0) - Date.now()) / 60000));
    el("bind").hidden = !canBind || reload;
    el("reserve").hidden = !canBind || reload;
    el("shortcut").hidden = !!data.bound || reload || !el("keys").textContent;
    el("issue").hidden = !minutes;
    el("reload").hidden = !reload;
    el("hide").hidden = !data.bound || data.local || !["foreground","manual"].includes(data.state);
    el("local").hidden = !data.paired || !!data.local || data.panelVersion !== panelVersion;
    el("return").hidden = !data.paired || !data.local;
    el("stop").hidden = !data.bound;
    el("stop").textContent=data.permanent?"断开本次连接，保留配对":"断开并清除临时对话";
    el("forget").hidden=!data.permanent;
    el("pair").hidden = !show;
    el("pin").textContent = show ? data.pin.slice(0,4) + " " + data.pin.slice(4) : "";
    el("remaining").textContent = show ? seconds + " 秒内有效" : "";
    el("title").textContent = data.bound ? data.label : "连接当前 Dot";
    el("detail").textContent = reload ? "窗口和配对功能已更新。请重新加载扩展，再打开此面板绑定。" :
      data.warning ? "没有改变窗口。也可以直接切换到其他标签页。" :
      data.starting ? "正在检查页面…" :
      !data.bound ? errors[data.problem] || (canBind ? "只授权当前页面。配对后，手机进入对话会自动收起 Dot。" : errors.target) :
      data.panelVersion !== panelVersion ? "当前仍使用旧版。请先保存手机草稿，再断开并重新加载扩展。" :
      minutes ? "已绑定，等待手机配对。请在 " + minutes + " 分钟内点下方按钮，生成 3 分钟有效的配对码。可从其他 Chrome 窗口打开此面板。" :
      data.revokeFailed ? "未能解除配对，请检查电脑存储后重试。" :
      data.permanent && !data.paired ? "已信任原手机。打开手机 Cantor 的 Dot 即可恢复。换手机请先解除长期配对。" :
      data.local ? "电脑已接管。手机暂停发送，电脑窗口不会自动收起。处理好草稿后可交回手机。" :
      data.state === "uncertain" ? "请在原网页核对最近的消息。扩展不会自动重发。" :
      data.paired && data.state === "draft" ? "网页上有未发送的草稿。可以先点「电脑接管」再处理。" :
      data.manual ? "未移动窗口。请切到同一窗口的其他普通标签页。" :
      data.paired ? (data.permanent?"长期配对 · ":"")+(data.mobile ? "手机正查看 Dot。自动收起已开启，点「电脑接管」即可暂停。" : "手机已配对。进入 Cantor 的 Dot 对话时会自动收起此页。") :
      show ? "在已配对的 Cantor 首页点 Dot，输入下方数字。请勿转发配对码。" : "正在连接本机 Cantor…";
    if (action === "hide" && !data.warning) window.close();
  } catch {
    el("pin").textContent = "";
    el("pair").hidden = true;
    el("detail").textContent = errors.host;
  } finally { sending = false; }
}
for (const [id, action] of [["bind","bind"],["reserve","reserve"],["issue","issue"],["hide","hide"],["stop","disconnect"],["local","local"],["return","return"]])
  el(id).addEventListener("click", () => void update(action));
el("forget").addEventListener("click",()=>{
  if (confirm("解除此 Dot 的长期配对？手机需要重新输入配对码，未发草稿请先保存。")) void update("revoke");
});
el("reload").addEventListener("click", async () => {
  const current = await chrome.runtime.sendMessage({ action: "status" });
  if (!current.bound && !current.starting && current.panelVersion !== panelVersion) chrome.runtime.reload();
});
void chrome.commands?.getAll().then(items => {
  el("keys").textContent = items.find(item => item.name === "reserve-current-dot")?.shortcut || "";
}).catch(() => {});
void update();
setInterval(() => void update(), 1000);
