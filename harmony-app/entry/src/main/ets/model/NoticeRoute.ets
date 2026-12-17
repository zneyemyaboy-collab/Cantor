export function trustedDotRoute(value: string): boolean {
  return /^cantor-dot(:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}-[1-9][0-9]{0,9})?$/.test(value);
}

// Dot routes are deliberately narrower than the PC's regular thread IDs.
// A notification can navigate within the paired session, never reconfigure it.
export function noticeRoute(value: string): string {
  const route = value.trim();
  if (!route || route.length > 1024 || /[\x00-\x1f\x7f]/.test(route)) return '';
  if (route.startsWith('cantor-dot') && !trustedDotRoute(route)) return '';
  return route;
}
