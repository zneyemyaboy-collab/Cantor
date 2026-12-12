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

export async function probeLine(profile: ConnectionProfile): Promise<LineHealth | null> {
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

export async function findHealthyAlternate(
  profiles: ConnectionProfile[], current: ConnectionProfile, lineId: string
): Promise<LineHealth | null> {
  if (!lineId) {
    return null;
  }
  const candidates = profiles.filter((profile: ConnectionProfile) => profile.id !== current.id);
  const checks = await Promise.all(candidates.map((profile: ConnectionProfile) => probeLine(profile)));
  let best: LineHealth | null = null;
  for (const result of checks) {
    if (result === null || result.lineId !== lineId ||
      (result.authRequired && result.profile.pairUrl.indexOf('/connect/') < 0)) {
      continue;
    }
    if (best === null || priority(result.profile) < priority(best.profile) ||
      (priority(result.profile) === priority(best.profile) && result.latencyMs < best.latencyMs)) {
      best = result;
    }
  }
  return best;
}
