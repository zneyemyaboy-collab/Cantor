// A retained WebView can keep executing the previous document after an
// update. Check the HTML entry point, not a cached, immutable JS resource.
const versionPattern = /^[a-f0-9]{12}$/i;
export function mobileRevision(html) {
  const entry = /<script\b[^>]*\bsrc=["']\.\/mobile\.js\?v=([a-f0-9]{12})["'][^>]*>/i.exec(html);
  return entry && /\btype=["']module["']/i.test(entry[0]) ? entry[1] : "";
}

export function createRevisionCheck({
  base, current, safe, replace, fetchImpl = fetch, now = Date.now,
  storage = () => sessionStorage,
}) {
  const key = "cantor-ui-replaced:" + base;
  let flight, last = -Infinity, interaction = 0, available = "";
  function touched() { interaction++; }

  async function readVersion() {
    const abort = new AbortController();
    let timer;
    const timeout = new Promise(resolve => {
      timer = setTimeout(() => { abort.abort(); resolve(""); }, 4000);
    });
    const read = async () => {
      const reply = await fetchImpl(base + "/m?checkUi=" + current, {
        cache: "no-store", credentials: "same-origin", redirect: "error", priority: "low", signal: abort.signal,
      });
      if (!reply.ok || !reply.headers.get("content-type")?.includes("text/html")) return "";
      return mobileRevision(await reply.text());
    };
    try { return await Promise.race([read(), timeout]); }
    catch { return ""; }
    finally { clearTimeout(timer); }
  }

  async function check(manual = false) {
    if (!versionPattern.test(current)) return false;
    if (!manual && !safe(false)) return false;
    const before = interaction;
    if (!available || manual) {
      if (!manual && !flight && now() - last < 60000) return false;
      last = now();
      flight ??= readVersion().finally(() => { flight = null; });
      const next = await flight;
      if (!next) return false;
      available = next === current ? "" : next;
    }
    if (!available || before !== interaction || !safe(manual)) return false;
    // Avoid bouncing between two edge caches. If storage isn't available,
    // keep working and require an explicit refresh.
    try {
      const stamp = Number(storage().getItem(key));
      if (!manual && stamp > 0 && now() - stamp < 180000) return false;
      storage().setItem(key, String(now()));
    } catch { if (!manual) return false; }
    const target = available;
    available = "";
    touched();
    replace(base + "/m?ui=" + target);
    return true;
  }
  return { check, touched };
}
