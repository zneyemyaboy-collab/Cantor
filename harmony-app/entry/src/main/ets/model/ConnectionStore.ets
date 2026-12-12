import { preferences } from '@kit.ArkData';
import { common } from '@kit.AbilityKit';

export type ConnectionKind = 'lan' | 'tunnel' | 'custom';

export interface ConnectionProfile {
  id: string;
  label: string;
  kind: ConnectionKind;
  origin: string;
  pairUrl: string;
  lastUsedAt: number;
}

export interface ParsedEndpoint {
  valid: boolean;
  origin: string;
  pairUrl: string;
  host: string;
  kind: ConnectionKind;
  label: string;
}

const PREF_FILE_NAME = 'agent_remote_store';
const KEY_PROFILES = 'saved_profiles_v1';
const KEY_ACTIVE_ID = 'active_profile_id_v1';
const MAX_PROFILES = 8;

// Direct pairing has one component after /connect. Relay pairing has
// two. Only the instance id belongs in URLs for health and mobile pages.
export function relayPrefix(raw: string): string {
  const path = raw.split(/[?#]/)[0].replace(/^https?:\/\/[^/]+/i, '');
  const pair = /^\/connect\/([A-Za-z0-9_-]{1,48})\/[^/]+\/?$/.exec(path);
  if (pair !== null) {
    return '/i/' + pair[1];
  }
  const page = /^\/i\/([A-Za-z0-9_-]{1,48})(?:\/.*)?$/.exec(path);
  return page !== null ? '/i/' + page[1] : '';
}

export function profileBase(profile: ConnectionProfile): string {
  return profile.origin + relayPrefix(profile.pairUrl);
}

export function matchesProfile(profile: ConnectionProfile, url: string): boolean {
  const parsed = parseEndpointUrl(url);
  return parsed.valid && profile.origin === parsed.origin &&
    relayPrefix(profile.pairUrl) === relayPrefix(parsed.pairUrl);
}

export function parseEndpointUrl(rawInput: string): ParsedEndpoint {
  const trimmed = rawInput.trim();
  const emptyResult: ParsedEndpoint = {
    valid: false,
    origin: '',
    pairUrl: '',
    host: '',
    kind: 'custom',
    label: ''
  };
  if (!trimmed) {
    return emptyResult;
  }

  let normalized = trimmed;
  if (!/^https?:\/\//i.test(normalized)) {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(normalized)) {
      return emptyResult;
    }
    const bareHost = normalized.split(/[\/:?#]/)[0].toLowerCase();
    normalized = (isPrivateLanHost(bareHost) ? 'http://' : 'https://') + normalized;
  }

  const protoIdx = normalized.indexOf('://');
  if (protoIdx <= 0) {
    return emptyResult;
  }
  const scheme = normalized.substring(0, protoIdx).toLowerCase();
  if (scheme !== 'http' && scheme !== 'https') {
    return emptyResult;
  }

  const afterProto = normalized.substring(protoIdx + 3);
  if (!afterProto || afterProto.startsWith('/')) {
    return emptyResult;
  }
  const slashIdx = afterProto.indexOf('/');
  const queryIdx = afterProto.indexOf('?');
  let authorityEnd = afterProto.length;
  if (slashIdx >= 0 && slashIdx < authorityEnd) {
    authorityEnd = slashIdx;
  }
  if (queryIdx >= 0 && queryIdx < authorityEnd) {
    authorityEnd = queryIdx;
  }
  const fragmentIdx = afterProto.indexOf('#');
  if (fragmentIdx >= 0 && fragmentIdx < authorityEnd) {
    authorityEnd = fragmentIdx;
  }
  let authority = afterProto.substring(0, authorityEnd).trim().toLowerCase();
  if (!authority || /[\s\\@]/.test(authority)) {
    return emptyResult;
  }

  const parts = /^(\[[a-f0-9:]+\]|[^:]+)(?::([0-9]{1,5}))?$/.exec(authority);
  if (parts === null || (parts[2] && (Number(parts[2]) > 65535 || Number(parts[2]) < 1))) {
    return emptyResult;
  }
  const host = parts[1];
  if ((scheme === 'http' && parts[2] === '80') || (scheme === 'https' && parts[2] === '443')) {
    authority = host;
  }
  const origin = scheme + '://' + authority;

  let kind: ConnectionKind = 'custom';
  if (isPrivateLanHost(host)) {
    kind = 'lan';
  } else if (host.endsWith('.trycloudflare.com') || scheme === 'https') {
    kind = 'tunnel';
  }

  let label = authority;
  if (kind === 'lan') {
    label = '局域网 · ' + authority;
  } else if (host.endsWith('.trycloudflare.com')) {
    const shortSub = host.split('.')[0];
    label = 'Cloudflare 隧道 · ' + shortSub;
  } else if (kind === 'tunnel') {
    label = '公网线路 · ' + host;
  } else {
    label = '自定义 · ' + authority;
  }

  const cleanPairUrl = origin + afterProto.substring(authorityEnd).replace(/\/+$/, '');
  const prefix = relayPrefix(cleanPairUrl);
  if (prefix.length > 0) {
    label = '中继 · ' + host + ' · ' + prefix.substring(3, 9);
  }
  return {
    valid: true,
    origin: origin,
    pairUrl: cleanPairUrl,
    host: host,
    kind: kind,
    label: label
  };
}

function isPrivateLanHost(host: string): boolean {
  if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local')) {
    return true;
  }
  if (host === '[::1]') {
    return true;
  }
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    return false;
  }
  const octets = host.split('.');
  if (octets.some((part: string) => Number(part) > 255)) {
    return false;
  }
  if (host.startsWith('192.168.') || host.startsWith('10.') ||
    (octets[0] === '100' && Number(octets[1]) >= 64 && Number(octets[1]) <= 127)) {
    return true;
  }
  if (host.startsWith('172.')) {
    const parts = host.split('.');
    if (parts.length >= 2) {
      const second = Number(parts[1]);
      if (second >= 16 && second <= 31) {
        return true;
      }
    }
  }
  return false;
}

export class ConnectionStore {
  private pref: preferences.Preferences | null = null;

  init(context: common.UIAbilityContext): void {
    if (this.pref !== null) {
      return;
    }
    try {
      const opts: preferences.Options = { name: PREF_FILE_NAME };
      this.pref = preferences.getPreferencesSync(context, opts);
    } catch {
      this.pref = null;
    }
  }

  loadProfiles(): ConnectionProfile[] {
    if (this.pref === null) {
      return [];
    }
    try {
      const raw = this.pref.getSync(KEY_PROFILES, '[]') as string;
      const parsed = JSON.parse(raw) as ConnectionProfile[];
      if (Array.isArray(parsed)) {
        return parsed.filter((item: ConnectionProfile) => Boolean(item && item.origin));
      }
      return [];
    } catch {
      return [];
    }
  }

  getLineId(profileId: string): string {
    try {
      return (this.pref?.getSync('line_id_' + profileId, '') as string) || '';
    } catch {
      return '';
    }
  }

  rememberLineId(profileId: string, lineId: string): void {
    if (this.pref === null || this.getLineId(profileId) === lineId) {
      return;
    }
    try {
      this.pref.putSync('line_id_' + profileId, lineId);
      this.pref.flush().catch(() => {});
    } catch {
      // A later successful probe can retry saving the identity.
    }
  }

  getActiveProfileId(): string {
    if (this.pref === null) {
      return '';
    }
    try {
      return this.pref.getSync(KEY_ACTIVE_ID, '') as string;
    } catch {
      return '';
    }
  }

  saveProfiles(profiles: ConnectionProfile[], activeId: string): void {
    if (this.pref === null) {
      return;
    }
    const trimmed = profiles.slice(0, MAX_PROFILES);
    try {
      this.pref.putSync(KEY_PROFILES, JSON.stringify(trimmed));
      this.pref.putSync(KEY_ACTIVE_ID, activeId);
      this.pref.flush().catch(() => {});
    } catch {
      // Ignore storage flush errors.
    }
  }

  upsertFromInput(rawUrl: string): ConnectionProfile | null {
    const parsed = parseEndpointUrl(rawUrl);
    if (!parsed.valid) {
      return null;
    }
    const now = Date.now();
    const list = this.loadProfiles();
    let existingIdx = -1;
    for (let i = 0; i < list.length; i++) {
      if (matchesProfile(list[i], parsed.pairUrl)) {
        existingIdx = i;
        break;
      }
    }

    let id = 'p_' + now.toString();
    while (list.some((item: ConnectionProfile) => item.id === id)) {
      id += '_';
    }
    const profile: ConnectionProfile = {
      id: existingIdx >= 0 ? list[existingIdx].id : id,
      label: parsed.label,
      kind: parsed.kind,
      origin: parsed.origin,
      pairUrl: parsed.pairUrl,
      lastUsedAt: now
    };

    const nextList: ConnectionProfile[] = [profile];
    for (let i = 0; i < list.length; i++) {
      if (i !== existingIdx) {
        nextList.push(list[i]);
      }
    }
    this.saveProfiles(nextList, profile.id);
    return profile;
  }

  removeProfile(profileId: string): ConnectionProfile[] {
    const list = this.loadProfiles();
    const nextList: ConnectionProfile[] = [];
    for (let i = 0; i < list.length; i++) {
      if (list[i].id !== profileId) {
        nextList.push(list[i]);
      }
    }
    let nextActive = this.getActiveProfileId();
    if (nextActive === profileId) {
      nextActive = nextList.length > 0 ? nextList[0].id : '';
    }
    this.saveProfiles(nextList, nextActive);
    return nextList;
  }

  setActiveProfile(profileId: string): ConnectionProfile | null {
    const list = this.loadProfiles();
    let target: ConnectionProfile | null = null;
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === profileId) {
        list[i].lastUsedAt = Date.now();
        target = list[i];
        break;
      }
    }
    if (target !== null) {
      this.saveProfiles(list, target.id);
    }
    return target;
  }
}
