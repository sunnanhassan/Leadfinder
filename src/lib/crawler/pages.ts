import type { RobotsPolicy } from './robots';

const MAX_PAGES = 5;
/** Bounds for link extraction: only the first part of a page is scanned. */
const MAX_SCAN_CHARS = 512 * 1024;
const MAX_LINKS = 500;
const PRIORITY_PATH = /(contact|about|team|staff|people|our-story)/i;
const HREF = /(?<=\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

/** Drops the fragment and trailing slashes, lower-cases the host. Throws on an invalid URL. */
export function normalizeUrl(u: string): string {
  const url = new URL(u.trim());
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.protocol}//${url.host}${path}${url.search}`;
}

/** Extracts `href` values only, resolved against `baseUrl`. Bounded, never renders HTML. */
export function extractLinks(html: string, baseUrl: string): string[] {
  const out: string[] = [];
  const scan = html.length > MAX_SCAN_CHARS ? html.slice(0, MAX_SCAN_CHARS) : html;
  HREF.lastIndex = 0;
  let m: RegExpExecArray | null;
  while (out.length < MAX_LINKS && (m = HREF.exec(scan)) !== null) {
    const raw = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!raw) continue;
    try {
      const abs = new URL(raw, baseUrl);
      if (abs.protocol === 'http:' || abs.protocol === 'https:') out.push(abs.href);
    } catch {
      // ignore unparseable hrefs
    }
  }
  return out;
}

/** Home first, then contact/about/team links, then other same-host links. */
export function selectPages(
  home: string,
  links: string[],
  robots: RobotsPolicy,
  max = MAX_PAGES
): string[] {
  const limit = Math.min(Math.max(0, Math.floor(max)), MAX_PAGES);
  let homeUrl: string;
  let host: string;
  try {
    homeUrl = normalizeUrl(home);
    host = new URL(homeUrl).host;
  } catch {
    return [];
  }

  const seen = new Set<string>([homeUrl]);
  const priority: string[] = [];
  const rest: string[] = [];
  for (const link of links) {
    let n: string;
    try {
      n = normalizeUrl(link);
      const parsed = new URL(n);
      if (parsed.host !== host) continue;
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      if (seen.has(n)) continue;
      if (!robots.isAllowed(n)) continue;
      seen.add(n);
      (PRIORITY_PATH.test(parsed.pathname) ? priority : rest).push(n);
    } catch {
      continue;
    }
  }

  const result: string[] = [];
  if (robots.isAllowed(homeUrl)) result.push(homeUrl);
  return [...result, ...priority, ...rest].slice(0, limit);
}
