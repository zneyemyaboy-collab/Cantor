import { http } from '@kit.NetworkKit';
import { rcp } from '@kit.RemoteCommunicationKit';
import { webview } from '@kit.ArkWeb';
import { ConnectionProfile, profileBase, relayPrefix } from './ConnectionStore';

interface HealthBody {
  ok: boolean;
  service: string;
  lineId?: string;
  authRequired?: boolean;
}

export interface LineHealth {
  profile: ConnectionProfile;
  latencyMs: number;
  lineId: string;
  authRequired: boolean;
}

const TEMP_HOST = /\.(trycloudflare\.com|(?:(?:run|a\.free|free)\.)?pinggy(?:-free)?\.(?:link|net|io)|lhr\.life|localhost\.run)(?::\d+)?$/i;

export function lineKind(profile: ConnectionProfile): string {
  if (relayPrefix(profile.pairUrl)) {
    return '中继';
  }
  if (profile.kind === 'lan') {
    return '局域网';
  }
  if (TEMP_HOST.test(profile.origin)) {
    return '临时公网';
  }
  return profile.origin.startsWith('https://') ? '固定公网' : '自定义';
}

function priority(profile: ConnectionProfile): number {
  if (profile.kind === 'lan') {
    return 0;
  }
  return TEMP_HOST.test(profile.origin) ? 2 : 1;
}

// Use the WebView's first-party session only for the matching relay path.
// Never follow redirects with a relay session.
async function probeRelay(endpoint: string): Promise<string> {
  let session: rcp.Session | null = null;
  try {
    const cookie = webview.WebCookieManager.fetchCookieSync(endpoint);
    if (!cookie) {
      return '';
    }
    session = rcp.createSession({
      headers: { 'Cookie': cookie, 'Cache-Control': 'no-cache' },
      requestConfiguration: {
        transfer: { autoRedirect: false, timeout: { connectMs: 2500, transferMs: 5000 } }
      }
    });
    const response = await session.get(endpoint);
    return response.statusCode === 200 ? (response.toString() || '') : '';
  } catch {
    return '';
  } finally {
    if (session !== null) {
      try { session.close(); } catch {}
    }
  }
}

async function probeDirect(endpoint: string): Promise<string> {
  const request = http.createHttp();
  try {
    const result = await request.request(endpoint, {
      method: http.RequestMethod.GET,
      expectDataType: http.HttpDataType.STRING,
      usingCache: false,
      connectTimeout: 2500,
      readTimeout: 2500,
      header: { 'X-Pinggy-No-Screen': '1' }
    });
    if (result.responseCode !== 200 || typeof result.result !== 'string') {
      return '';
    }
    return result.result;
  } catch {
    return '';
  } finally {
    request.destroy();
  }
}

// A foreground event or a retry can supersede the UI waiting for a probe.
// Reuse only an identical request and release it as soon as it completes.
const activeProbes = new Map<string, Promise<LineHealth | null>>();

export function probeLine(profile: ConnectionProfile): Promise<LineHealth | null> {
  const key = profile.id + '\n' + profile.pairUrl;
  const existing = activeProbes.get(key);
  if (existing !== undefined) return existing;
  const job = measureLine(profile).finally(() => {
    activeProbes.delete(key);
  });
  activeProbes.set(key, job);
  return job;
}

async function measureLine(profile: ConnectionProfile): Promise<LineHealth | null> {
  const startedAt = Date.now();
  try {
    const base = profileBase(profile);
    const endpoint = base + '/health?lite=1';
    const body = base === profile.origin ? await probeDirect(endpoint) : await probeRelay(endpoint);
    if (!body || body.length > 4096) {
      return null;
    }
    const health = JSON.parse(body) as HealthBody;
    if (!health.ok || health.service !== 'agent-control') {
      return null;
    }
    return {
      profile: profile,
      latencyMs: Date.now() - startedAt,
      lineId: health.lineId || '',
      authRequired: health.authRequired === true
    };
  } catch {
    return null;
  }
}

export function navigationUrl(profile: ConnectionProfile, usePairUrl: boolean): string {
  if (usePairUrl) return profile.pairUrl;
  const mobile = profileBase(profile) + '/m';
  if (profile.pairUrl.indexOf('/connect/') < 0) return mobile;
  // Keep explicit deep links intact. Ordinary revisits can use the previous
  // WebView session. A rejected session is re-paired once by the page owner.
  if (/[?&]thread=/.test(profile.pairUrl)) return profile.pairUrl;
  try {
    if (webview.WebCookieManager.fetchCookieSync(mobile)) return mobile;
  } catch {}
  return profile.pairUrl;
}

export async function findHealthyAlternate(
  profiles: ConnectionProfile[], current: ConnectionProfile, lineId: string,
  check: (profile: ConnectionProfile) => Promise<LineHealth | null> = probeLine
): Promise<LineHealth | null> {
  if (!lineId) {
    return null;
  }
  const candidates = profiles.filter((profile: ConnectionProfile) => profile.id !== current.id);
  if (candidates.length === 0) return null;
  // Launch in preference order for ties, but never wait on a dead route
  // once a healthy, usable route to the same machine has answered.
  candidates.sort((a: ConnectionProfile, b: ConnectionProfile) => priority(a) - priority(b));
  return new Promise<LineHealth | null>((resolve) => {
    let remaining = candidates.length;
    const finish = (result: LineHealth | null): void => {
      if (result !== null && result.lineId === lineId &&
        (!result.authRequired || result.profile.pairUrl.indexOf('/connect/') >= 0)) {
        resolve(result);
      } else if (--remaining === 0) {
        resolve(null);
      }
    };
    for (const profile of candidates) {
      check(profile).then(finish).catch(() => { finish(null); });
    }
  });
}
