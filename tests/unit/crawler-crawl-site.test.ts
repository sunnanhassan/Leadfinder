import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { crawlSite, type CrawlDeps } from '../../src/lib/crawler/crawl-site';
import { createRateLimiter } from '../../src/lib/crawler/rate-limit';
import type { GuardedFetch } from '../../src/lib/crawler/robots';
import { PublicFetchError, type PublicFetchResult } from '../../src/lib/security/public-fetch';

const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/crawler/${name}`, import.meta.url), 'utf8');

const DOMAIN = 'acme-fixture.test';
const ORIGIN = `https://${DOMAIN}`;

const page = (url: string, body: string, contentType = 'text/html'): PublicFetchResult => ({
  finalUrl: url,
  status: 200,
  contentType,
  body,
  truncated: false,
});

/** Fixture site: url -> response or error. Anything unlisted is a 404. */
type Routes = Record<string, PublicFetchResult | PublicFetchError>;

function siteRoutes(robotsFile = 'robots-allow-all.txt'): Routes {
  return {
    [`${ORIGIN}/robots.txt`]: page(`${ORIGIN}/robots.txt`, fixture(robotsFile), 'text/plain'),
    [`${ORIGIN}/`]: page(`${ORIGIN}/`, fixture('site-home.html')),
    [`${ORIGIN}/about`]: page(`${ORIGIN}/about`, fixture('site-about.html')),
    [`${ORIGIN}/contact`]: page(`${ORIGIN}/contact`, fixture('site-contact.html')),
    [`${ORIGIN}/team`]: page(`${ORIGIN}/team`, fixture('site-team.html')),
    [`${ORIGIN}/services`]: page(`${ORIGIN}/services`, fixture('site-generic.html')),
    [`${ORIGIN}/blog`]: page(`${ORIGIN}/blog`, fixture('site-generic.html')),
    [`${ORIGIN}/pricing`]: page(`${ORIGIN}/pricing`, fixture('site-generic.html')),
  };
}

function harness(routes: Routes) {
  const calls: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const fetch: GuardedFetch = async (url) => {
    calls.push(url);
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      // Yield so overlapping requests would be observable.
      await new Promise((r) => setTimeout(r, 0));
      const hit = routes[url];
      if (hit instanceof PublicFetchError) throw hit;
      return hit ?? { ...page(url, '', 'text/html'), status: 404 };
    } finally {
      inFlight--;
    }
  };

  let clock = 1_000_000;
  const limiter = createRateLimiter(
    () => clock,
    async (ms) => {
      clock += ms;
    }
  );
  const logs: string[] = [];
  const deps: CrawlDeps = { fetch, limiter, now: () => clock, log: (l) => logs.push(l) };
  return { deps, calls, logs, stats: () => ({ maxInFlight }) };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('crawlSite', () => {
  it('fixture site happy path: home, priority pages first, status ok (Req 5.1, 7.1)', async () => {
    const h = harness(siteRoutes());
    const result = await crawlSite(DOMAIN, h.deps);

    expect(result.status).toBe('ok');
    expect(result.failures).toEqual([]);
    expect(result.pages.map((p) => p.url)).toEqual([
      `${ORIGIN}/`,
      `${ORIGIN}/about`,
      `${ORIGIN}/contact`,
      `${ORIGIN}/team`,
      `${ORIGIN}/services`,
    ]);
    expect(result.pages[2]?.body).toContain('Jane Doe');
    expect(Number.isNaN(Date.parse(result.fetchedAt))).toBe(false);
    // robots.txt is fetched first and never counted as a page.
    expect(h.calls[0]).toBe(`${ORIGIN}/robots.txt`);
    expect(result.pages.some((p) => p.url.endsWith('/robots.txt'))).toBe(false);
  });

  it('robots blocks everything: status blocked, no pages, home never fetched (Req 4.6, 7.3)', async () => {
    const h = harness(siteRoutes('robots-block-all.txt'));
    const result = await crawlSite(DOMAIN, h.deps);

    expect(result.status).toBe('blocked');
    expect(result.pages).toEqual([]);
    expect(h.calls).toEqual([`${ORIGIN}/robots.txt`]);
  });

  it('one page times out: failure recorded without body, crawl continues (Req 7.1, 7.4)', async () => {
    const routes = siteRoutes();
    routes[`${ORIGIN}/contact`] = new PublicFetchError('timeout');
    const h = harness(routes);
    const result = await crawlSite(DOMAIN, h.deps);

    expect(result.status).toBe('ok');
    expect(result.failures).toEqual([{ url: `${ORIGIN}/contact`, code: 'timeout' }]);
    expect(Object.keys(result.failures[0] ?? {}).sort()).toEqual(['code', 'url']);
    expect(result.pages.map((p) => p.url)).toEqual([
      `${ORIGIN}/`,
      `${ORIGIN}/about`,
      `${ORIGIN}/team`,
      `${ORIGIN}/services`,
    ]);
  });

  it('never fetches more than 5 pages, robots.txt excluded (Req 5.1)', async () => {
    const h = harness(siteRoutes());
    await crawlSite(DOMAIN, h.deps);

    const pageCalls = h.calls.filter((u) => !u.endsWith('/robots.txt'));
    expect(pageCalls).toHaveLength(5);
    expect(new Set(pageCalls).size).toBe(5);
    // 7 candidate same-host pages exist; the two lowest-priority ones are skipped.
    expect(pageCalls).not.toContain(`${ORIGIN}/blog`);
    expect(pageCalls).not.toContain(`${ORIGIN}/pricing`);
  });

  it('fetches sequentially: at most one request in flight (Req 5.2)', async () => {
    const h = harness(siteRoutes());
    await crawlSite(DOMAIN, h.deps);

    expect(h.calls.length).toBeGreaterThan(1);
    expect(h.stats().maxInFlight).toBe(1);
  });

  it('logs no bodies or contact data (Req 12.3)', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {})
    );
    const routes = siteRoutes();
    routes[`${ORIGIN}/team`] = new PublicFetchError('timeout');
    const h = harness(routes);
    await crawlSite(DOMAIN, h.deps);

    const output = [...h.logs, ...spies.flatMap((s) => s.mock.calls.flat().map(String))].join('\n');
    expect(h.logs.length).toBeGreaterThan(0);
    expect(output).toContain(DOMAIN);
    for (const secret of [
      'secret@acme-fixture.test',
      '555 0100',
      '555 0101',
      'Jane Doe',
      '<html',
      'Family owned',
    ]) {
      expect(output).not.toContain(secret);
    }
  });
});
