// Legacy consoles stored a separate pin. Show one marker and write only
// follow-ups on new clicks. Do not change any record simply by opening it.
export function isFollowing(thread) {
  return Boolean(thread?.followUp || thread?.pinned);
}

// Keep legacy pins behind dated follow-ups, then fall back to conversation activity.
export function compareFollowOrder(a, b) {
  const following = isFollowing(a);
  if (following !== isFollowing(b)) return following ? -1 : 1;
  if (following) {
    const diff = (Number(b.followUpUpdatedAt) || 0) - (Number(a.followUpUpdatedAt) || 0);
    if (diff) return diff;
  }
  return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
}

export async function saveFollow(post, threadId, current, changes) {
  const unpin = changes.followUp === false && current?.id === threadId && current.pinned;
  if (unpin) {
    const ack = await post("pin", { threadId, pinned: false });
    if (!ack?.ok || ack.threadId !== threadId || ack.pinned !== false) {
      throw new Error("旧标记尚未解除，请刷新后重试");
    }
    if (!current.followUp) return { ...ack, followUp: false, followUpNote: "", followUpUpdatedAt: 0 };
  }
  const ack = await post("followup", { ...changes, threadId });
  if (!ack?.ok || ack.threadId !== threadId ||
      (typeof changes.followUp === "boolean" && ack.followUp !== changes.followUp)) {
    throw new Error("待跟进状态未确认，请刷新后重试");
  }
  return unpin ? { ...ack, pinned: false } : ack;
}
