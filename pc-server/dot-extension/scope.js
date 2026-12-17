export const nativeName = "com.cantor.dot";
export const isDotURL = url => typeof url === "string" &&
  /^https:\/\/chatgpt\.com\/dots\/[a-f0-9]{64}~[a-f0-9]{32}$/.test(url);

export function validateTarget(tab) {
  return !!tab && Number.isInteger(tab.id) && tab.id >= 0 && !tab.incognito &&
    tab.status === "complete" && !tab.discarded && !tab.pendingUrl && isDotURL(tab.url);
}

// A selected, uncovered tab is still reserved for local use when Chrome loses focus.
// Split-screen tabs can both be visible even though only one is active.
export function isBackground(tab, win) {
  return validateTarget(tab) && Number.isInteger(tab.windowId) && tab.windowId >= 0 &&
    win?.id === tab.windowId && win.type === "normal" && !win.incognito &&
    ((win.state === "minimized" && win.focused === false) ||
      (tab.active === false && (tab.splitViewId === undefined || tab.splitViewId === -1)));
}
