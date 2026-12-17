import { watch } from "node:fs";

// The skill commits decisions from another process. Observe the same private
// inbox as /alerts, with a deadline for snoozes that mature without a write.
export function watchAttentionAlerts(store, send) {
  let watcher, wake, settle, previous, closed = false;

  function inspect() {
    if (closed) return;
    clearTimeout(wake);
    clearTimeout(settle);
    settle = undefined;
    let delay = 5000; // also covers lost or unavailable directory notifications
    try {
      const now = store.now();
      const due = store.nextSnooze(now);
      const alerts = store.alerts(now);
      const current = new Set(alerts.map(a => a.id));
      // On subscribe the phone fetches the current list once. Never broadcast
      // old items to every connected phone just because another one joined.
      if (previous) {
        for (const {id, createdAtMs} of alerts.reverse()) {
          if (!previous.has(id)) send({id, createdAtMs});
        }
      }
      previous = current;
      if (due != null) delay = Math.min(delay, Math.max(1, due - store.now()));
    } catch {
      // A transient busy database must not break the host or clear the baseline.
      delay = 1000;
    }
    if (!closed) wake = setTimeout(inspect, delay).unref();
  }

  try {
    watcher = watch(store.folder, {persistent:false}, (_event, file) => {
      if (closed || settle || (file && !file.startsWith("inbox.sqlite"))) return;
      settle = setTimeout(inspect, 35).unref();
    });
    watcher.on("error", () => watcher.close());
  } catch { /* The bounded timer remains active without fs.watch. */ }
  inspect();
  return () => {
    closed = true;
    clearTimeout(wake);
    clearTimeout(settle);
    watcher?.close();
  };
}
