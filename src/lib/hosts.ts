/**
 * Host allow-lists. These are the SSRF guard: the server only ever talks to
 * Pinterest page hosts and Pinterest's media CDN.
 */

// pinterest.com, www.pinterest.com, in.pinterest.com, pinterest.co.uk, pinterest.com.au, pinterest.de, ...
const PINTEREST_PAGE = /^(?:[a-z0-9-]+\.)*pinterest\.(?:com(?:\.[a-z]{2})?|co\.[a-z]{2}|[a-z]{2})$/i;
const SHORT_LINK = /^(?:www\.)?pin\.it$/i;
// i.pinimg.com, v1.pinimg.com, v.pinimg.com, ...
const MEDIA_CDN = /^(?:[a-z0-9-]+\.)*pinimg\.com$/i;

/** Extra hosts (host:port) for local tests only. Ignored in production builds. */
function testHosts(): string[] {
  if (process.env.NODE_ENV === "production") return [];
  return (process.env.RIZ_TEST_ALLOWED_HOSTS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isTestHost(u: URL): boolean {
  return testHosts().includes(u.host.toLowerCase());
}

export function isShortLinkHost(u: URL): boolean {
  if (SHORT_LINK.test(u.hostname)) return true;
  // test-only: the local stand-in server exposes short links under /short/
  return isTestHost(u) && u.pathname.startsWith("/short/");
}

export function isPinterestPageHost(u: URL): boolean {
  if (isTestHost(u)) return true;
  return u.protocol === "https:" && (PINTEREST_PAGE.test(u.hostname) || SHORT_LINK.test(u.hostname));
}

export function isMediaHost(u: URL): boolean {
  if (isTestHost(u)) return true;
  return u.protocol === "https:" && MEDIA_CDN.test(u.hostname);
}
