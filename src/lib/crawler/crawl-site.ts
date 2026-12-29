import { PublicFetchError, type PublicFetchResult } from '../security/public-fetch';
import { extractLinks, selectPages } from './pages';
import type { RateLimiter } from './rate-limit';
import { loadRobots, type GuardedFetch, type RobotsPolicy } from './robots';

export interface PageSnapshot {
  url: string;
  status: number;
  contentType: string;
  body: string;
  truncated: boolean;
}

export interface CrawlFailure {
  url: string;
  code: string;
}

export interface CrawlResult {
  status: 'ok' | 'blocked' | 'error';
  pages: PageSnapshot[];
  failures: CrawlFailure[];
  fetchedAt: string;
}

/** Injected dependencies. `fetch` is the guarded fetch; the global `fetch` is never used. */
export interface CrawlDeps {
  fetch: GuardedFetch;
  limiter: RateLimiter;
  /** Clock in epoch milliseconds. */
  now: () => number;
  /** Optional sink for log lines. Receives only domain, status and counts. */
  log?: (line: string) => void;
}

/** Combined stored body limit for one crawl result. */
export const MAX_TOTAL_BODY_BYTES = 1024 * 1024;
const MAX_PAGES = 5;
const encoder = new TextEncoder();

/** Cuts `body` to at most `maxBytes` UTF-8 bytes without splitting the budget accounting. */
function trimToBytes(body: string, maxBytes: number): { body: string; truncated: boolean } {
  if (maxBytes <= 0) return { body: '', truncated: body.length > 0 };
  if (encoder.encode(body).length <= maxBytes) return { body, truncated: false };
  // Each UTF-16 unit takes at least 1 byte, so maxBytes chars is an upper bound to shrink from.
  let out = body.slice(0, maxBytes);
  while (out.length > 0 && encoder.encode(out).length > maxBytes) {
    out = out.slice(0, Math.max(0, out.length - Math.max(1, Math.ceil(out.length / 16))));
  }
  return { body: out, truncated: true };
}

function failureCode(err: unknown): string {
  return err instanceof PublicFetchError ? err.code : 'network';
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

interface Attempt {
  origin: string;
  robots: RobotsPolicy;
  /** True when the home page was fetched or robots gave a definite answer. */
  settled: boolean;
  blocked: boolean;
  home?: PublicFetchResult;
  homeFailure?: CrawlFailure;
}

export async function crawlSite(domain: string, deps: CrawlDeps): Promise<CrawlResult> {
  const result = await run(domain, deps);
  deps.log?.(
    `crawl domain=${domain} status=${result.status} pages=${result.pages.length} failures=${result.failures.length}`
  );
  return result;
}

async function run(domain: string, deps: CrawlDeps): Promise<CrawlResult> {
  const finish = (
    status: CrawlResult['status'],
    pages: PageSnapshot[],
    failures: CrawlFailure[]
  ): CrawlResult => ({
    status,
    pages,
    failures,
    fetchedAt: new Date(deps.now()).toISOString(),
  });

  let last: Attempt | undefined;
  for (const scheme of ['https', 'http'] as const) {
    last = await attempt(`${scheme}://${domain}`, deps);
    if (last.settled) break;
  }
  const a = last as Attempt;

  if (a.blocked) return finish('blocked', [], []);
  if (!a.home) {
    return finish('error', [], a.homeFailure ? [a.homeFailure] : []);
  }

  const pages: PageSnapshot[] = [];
  const failures: CrawlFailure[] = [];
  let remaining = MAX_TOTAL_BODY_BYTES;

  const keep = (r: PublicFetchResult): void => {
    const t = trimToBytes(r.body, remaining);
    remaining -= encoder.encode(t.body).length;
    pages.push({
      url: r.finalUrl,
      status: r.status,
      contentType: r.contentType,
      body: t.body,
      truncated: r.truncated || t.truncated,
    });
  };

  // Home page. Use the final URL as the home for selection so www/apex redirects still match.
  const homeRes = a.home;
  const homeUrl = homeRes.finalUrl;
  if (homeRes.status >= 200 && homeRes.status < 300) keep(homeRes);
  else failures.push({ url: homeUrl, code: `http_${homeRes.status}` });

  const links =
    homeRes.status >= 200 && homeRes.status < 300 ? extractLinks(homeRes.body, homeUrl) : [];
  const selected = selectPages(homeUrl, links, a.robots, MAX_PAGES);

  for (const url of selected.slice(1)) {
    // Only the guarded fetch is used; every URL here already passed robots in selectPages.
    if (remaining <= 0) {
      failures.push({ url, code: 'budget_exhausted' });
      continue;
    }
    try {
      await deps.limiter.wait(hostOf(url), a.robots.crawlDelayMs);
      const r = await deps.fetch(url);
      if (r.status >= 200 && r.status < 300) keep(r);
      else failures.push({ url, code: `http_${r.status}` });
    } catch (err) {
      failures.push({ url, code: failureCode(err) });
    }
  }

  return finish(pages.length > 0 ? 'ok' : 'error', pages, failures);
}

async function attempt(origin: string, deps: CrawlDeps): Promise<Attempt> {
  const host = hostOf(origin);
  let robotsFetchFailed = false;
  const robotsFetch: GuardedFetch = async (url) => {
    try {
      await deps.limiter.wait(host, 1000);
      return await deps.fetch(url);
    } catch (err) {
      robotsFetchFailed = true;
      throw err;
    }
  };
  const robots = await loadRobots(origin, robotsFetch);
  const base: Attempt = { origin, robots, settled: false, blocked: false };

  const homeUrl = `${origin}/`;
  if (!robots.isAllowed(homeUrl)) {
    // Robots fetch failure is network-level: let the caller try the other scheme.
    if (robotsFetchFailed)
      return { ...base, homeFailure: { url: homeUrl, code: 'robots_unreachable' } };
    return { ...base, settled: true, blocked: true };
  }

  try {
    await deps.limiter.wait(host, robots.crawlDelayMs);
    const home = await deps.fetch(homeUrl);
    return { ...base, settled: true, home };
  } catch (err) {
    return { ...base, homeFailure: { url: homeUrl, code: failureCode(err) } };
  }
}
