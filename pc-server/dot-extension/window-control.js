import { isBackground, validateTarget } from "./scope.js";

// Never focus a window, select a different site or use the keyboard. Only the
// document previously authorized by the user can be moved. The second tab is
// counted by index; no URL, title or page content from that tab is inspected.
export async function putDotAway(api, target, stillAllowed) {
  const same = tab => validateTarget(tab) && tab.id === target.tabId && tab.url === target.url;
  const initial = await api.tabs.get(target.tabId);
  if (!stillAllowed()) return "cancelled";
  if (!same(initial)) return "changed";
  const windowId = initial.windowId;
  const win = await api.windows.get(windowId);
  if (!stillAllowed()) return "cancelled";
  if (isBackground(initial, win)) return "hidden";
  if (!win || win.id !== windowId || win.type !== "normal" || win.incognito ||
      !["normal", "maximized"].includes(win.state) || initial.active !== true) return "manual";
  if (initial.splitViewId >= 0) return "manual";
  const others = initial.index !== 0 || (await api.tabs.query({windowId, index:1})).length !== 0;
  const check = await api.tabs.get(target.tabId);
  if (!stillAllowed()) return "cancelled";
  if (!same(check)) return "changed";
  if (check.windowId !== windowId || check.index !== initial.index || !check.active) return "cancelled";
  if (check.splitViewId >= 0) return "manual";
  if (others) {
    if (check.pinned || check.groupId >= 0) return "manual";
    const created = await api.windows.create({tabId:target.tabId, focused:false, state:"minimized", type:"normal"});
    // Chrome on Windows can return a normal window after moving an existing
    // tab. Never minimize the source or a newly shared destination as fallback.
    if (!stillAllowed() || !Number.isInteger(created?.id) || created.id === windowId) return "moved";
    const destination = await api.windows.get(created.id);
    if (!stillAllowed() || destination?.id !== created.id || destination.type !== "normal" ||
        destination.incognito || !["normal","maximized"].includes(destination.state)) return "moved";
    if ((await api.tabs.query({windowId:created.id,index:1})).length) return "manual";
    const moved = await api.tabs.get(target.tabId);
    if (!stillAllowed()) return "cancelled";
    if (!same(moved)) return "changed";
    if (moved.windowId !== created.id || moved.index !== 0 || !moved.active || moved.splitViewId >= 0) return "manual";
    await api.windows.update(created.id, {state:"minimized"});
  } else {
    await api.windows.update(windowId, {state:"minimized"});
  }
  return "moved";
}
