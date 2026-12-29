import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { crawlSite } from '../../src/lib/crawler/crawl-site';
import { createRateLimiter } from '../../src/lib/crawler/rate-limit';
import { PublicFetchError, type PublicFetchResult } from '../../src/lib/security/public-fetch';

type Outcome = 'ok' | 'http500' | 'throw';
type RobotsMode = 'allow' | 'missing' | 'disallow_all' | 'server_error';

function res(url: string, status: number, body: string, contentType = 'text/html'): PublicFetchResult {
  return { finalUrl: url, status, contentType, body, truncated: false };
}

function setup(robots: RobotsMode, home: Outcome, others: Outcome[]) {
  const paths = others.map((_, i) => `/page-${i}`);
  const outcomeByPath = new Map<string, Outcome>([['/', home]]);
  paths.forEach((p, i) => outcomeByPath.set(p, others[i]!));
  const homeBody = paths.map((p) => `<a href="${p}">x</a>`).join('');
  const fetched: string[] = [];

  const fetchFake = async (url: string): Promise<PublicFetchResult> => {
    const u = new URL(url);
    if (u.pathname === '/robots.txt') {
      if (robots === 'allow') return res(url, 200, 'User-agent: *\nAllow: /\n', 'text/plain');
      if (robots === 'missing') return res(url, 404, '', 'text/plain');
      if (robots === 'server_error') return res(url, 503, '', 'text/plain');
      return res(url, 200, 'User-agent: *\nDisallow: /\n', 'text/plain');
    }
    fetched.push(u.pathname);
    const o = outcomeByPath.get(u.pathname) ?? 'http500';
    if (o === 'throw') throw new PublicFetchError('network', 'boom');
    if (o === 'http500') return res(url, 500, 'SECRET-ERROR-BODY');
    return res(url, 200, u.pathname === '/' ? homeBody : `<p>${u.pathname}</p>`);
  };

  const deps = {
    fetch: fetchFake,
    limiter: createRateLimiter(
      () => 0,
      async () => {},
    ),
    now: () => 0,
  };
  return { deps, fetched, paths };
}

describe('Property 13: Status derivation and partial failure', () => {
  /** **Validates: Requirements 7.1, 7.2, 7.3, 7.4** */
  it('attempts every selected page, records failures without bodies, and derives status', async () => {
    const outcome = fc.constantFrom<Outcome>('ok', 'http500', 'throw');
    const robotsMode = fc.constantFrom<RobotsMode>('allow', 'missing', 'disallow_all', 'server_error');

    await fc.assert(
      fc.asyncProperty(
        robotsMode,
        outcome,
        fc.array(outcome, { minLength: 0, maxLength: 4 }),
        async (robots, home, others) => {
          const { deps, fetched, paths } = setup(robots, home, others);
          const result = await crawlSite('example.com', deps);

          if (robots === 'disallow_all' || robots === 'server_error') {
            expect(result.status).toBe('blocked');
            expect(result.pages).toEqual([]);
            expect(fetched).toEqual([]);
            return;
          }

          // Home page is always attempted first.
          expect(fetched[0]).toBe('/');

          const homeOk = home === 'ok';
          // Other pages are only discovered through a successful home page.
          const selected = homeOk ? paths : [];
          for (const p of selected) expect(fetched).toContain(p);
          const attemptedOthers = fetched.filter((p) => p !== '/');
          expect([...attemptedOthers].sort()).toEqual([...selected].sort());

          // Failures: each failed attempt recorded once, with no body.
          const outcomes = [home, ...(homeOk ? others : [])];
          const expectedFailures = outcomes.filter((o) => o !== 'ok').length;
          const expectedPages = outcomes.filter((o) => o === 'ok').length;
          expect(result.failures).toHaveLength(expectedFailures);
          expect(result.pages).toHaveLength(expectedPages);
          for (const f of result.failures) {
            expect(Object.keys(f).sort()).toEqual(['code', 'url']);
          }
          expect(JSON.stringify(result)).not.toContain('SECRET-ERROR-BODY');

          expect(result.status).toBe(expectedPages > 0 ? 'ok' : 'error');
        },
      ),
      { numRuns: 100 },
    );
  });
});
