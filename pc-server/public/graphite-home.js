// Presentation only. Keep the saved note intact for editing and search.
// A phrase in a sentence such as "待修复的附件" is ordinary prose.
export function homeNote(value) {
  const raw = String(value || "").trim();
  const prefix = /^(?:【(待修复|待跟进)】|\[(待修复|待跟进)\]|(待修复|待跟进)(?=\s*(?:[：:·]|$)))\s*(?:[：:·]\s*)?/u.exec(raw);
  const label = prefix ? (prefix[1] || prefix[2] || prefix[3]) : "";
  return { repair: label === "待修复", text: prefix ? raw.slice(prefix[0].length) : raw };
}

export function homeSignal(thread, key, pending = 0, kind = "") {
  if (key === "waiting") {
    if (pending > 1) return { icon: "approval", label: "待处理 " + pending, count: pending };
    return kind === "userInput" ? { icon: "question", label: "等待回答" }
      : { icon: "approval", label: "待确认" };
  }
  if (key === "running") return { icon: "executing", label: thread.desktopLive ? "桌面运行" : "运行中" };
  if (key === "queued") return { icon: "inQueue", label: "排队中" };
  const failed = (thread.lastTurnStatus || thread.turns?.at(-1)?.status) === "failed";
  if (failed && (key === "paused" || key === "follow")) return { icon: "repair", label: "执行失败" };
  return key === "paused" ? { icon: "halted", label: "已中断" } : null;
}
