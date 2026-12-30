// Markdown destinations are URLs, while upload paths and OS paths are
// literal strings. Decode once at the link boundary, on both sides of the API.
export function markdownFileTarget(value) {
  const raw = String(value || "").trim();
  if (!raw.includes("%") || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(raw) && !/^[a-z]:[\\/]/i.test(raw)) {
    return raw; // Includes file://, which already has its own URI decoder.
  }
  const decoded = raw.replace(/(?:%[a-f0-9]{2})+/gi, triplets => {
    try {
      const part = decodeURIComponent(triplets);
      return /[\x00-\x1f\x7f\\/:]/.test(part) ? triplets : part;
    } catch {
      return triplets;
    }
  });
  // Escaping must not change the structure of a path or create a new scheme.
  if (decoded === raw) return raw;
  if (/%2e/i.test(raw) && /(?:^|[\\/])\.{1,2}(?:[\\/]|$)/.test(decoded.replace(/^\.[\\/]/, ""))) return raw;
  if (/^[a-z][\w+.-]*:/i.test(decoded) && !/^[a-z]:[\\/]/i.test(raw)) return raw;
  return decoded;
}
