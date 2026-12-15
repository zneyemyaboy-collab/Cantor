// Resolved web colors only. Never accept a CSS expression or an arbitrary
// platform resource from a page. Older pages only provide the dark-mode flag.
export class LinePalette {
  bg: string;
  surface: string;
  subtle: string;
  border: string;
  accent: string;
  accentText: string;
  text: string;
  muted: string;
  danger: string;

  constructor(dark: boolean, encoded: string = '') {
    const valid = encoded.length === 47 && /^(#[a-fA-F0-9]{6},){5}#[a-fA-F0-9]{6}$/.test(encoded);
    const colors = valid ? encoded.split(',') : (dark ?
      ['#171816', '#222320', '#2B2C29', '#30312E', '#F4A179', '#341C10'] :
      ['#FAF9F5', '#FFFFFF', '#F3F2ED', '#E9E8E2', '#B94D23', '#FFFFFF']);
    this.bg = colors[0];
    this.surface = colors[1];
    this.subtle = colors[2];
    this.border = colors[3];
    this.accent = colors[4];
    this.accentText = colors[5];
    this.text = dark ? '#ECEAE4' : '#1F1E1C';
    this.muted = dark ? '#BEBDB6' : '#64645F';
    this.danger = dark ? '#FF9288' : '#B1332B';
  }
}

// Origins are already validated by ConnectionStore. Keep ports and distinguish
// relay instances on one host, without rendering a pairing URL.
export function lineTitle(origin: string): string {
  return origin.replace(/^https?:\/\//i, '').split(/[/?#]/)[0];
}

export function lineDescription(kind: string, origin: string, label: string, latency: number): string {
  const suffix = kind === '中继' ? label.split(' · ')[2] : '';
  const protocol = origin.startsWith('https://') ? 'HTTPS' : 'HTTP';
  const relay = suffix && /^[a-zA-Z0-9_-]{1,6}$/.test(suffix) ? ' · ' + suffix : '';
  return kind + relay + ' · ' + protocol + (latency >= 0 ? ' · ' + latency.toString() + ' ms' : '');
}
