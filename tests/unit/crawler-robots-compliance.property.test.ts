import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { crawlSite } from '../../src/lib/crawler/crawl-site';
import { selectPages } from '../../src/lib/crawler/pages';
import type { RobotsPolicy } from '../../src/lib/crawler/robots';
import type { PublicFetchResult } from '../../src/lib/security/public-fetch';

const PATHS = [
  '/contact',
  '/about',
  '/team',
  '/private',
  '/admin/panel',
  '/blog',
  '/services',
  '/pricing',
  '/staff/list',
  '/faq',
  '/our-story',
];
const PREFIXES = ['/contact', '/about', '/team', '/private', '/admin', '/blog', '/staff'];

const prefixesArb = fc.uniqueArray(fc.constantFrom(...PREFIXES), { maxLength: PREFIXES.length });
const linksArb = fc.array(fc.constantFrom(...PATHS), { maxLength: 20 });

const disallowedBy = (prefixes: string[], url: string): boolean => {
  const p = new URL(url).pathname;
  return prefixes.some((x) => p.startsWith(x));
};

const html = (hrefs: string[]) =>
  `<html><body>${hrefs.map((h) => `<a href="${h}">l</a>`).join('')}</body></html>`;

describe('Property 9: Robots compliance', () => {
  it('crawlSite never fetches a disallowed URL other than /robots.txt', async () => {
    await fc.assert(
      fc.asyncProperty(prefixesArb, linksArb, fc.boolean(), async (prefixes, links, absolute) => {
        const robotsBody = ['User-agent: *', ...prefixes.map((p) => `Disallow: ${p}`)].join('\n');
        const hrefs = links.map((l) => (absolute ? `https://example.com${l}` : l));
        const fetched: string[] = [];
        const fetchFake = async (url: string): Promise<PublicFetchResult> => {
          fetched.push(url);
          const path = new URL(url).pathname;
          if (path === '/robots.txt') {
            return { finalUrl: url, status: 200, contentType: 'text/plain', body: robotsBody, truncated: false };
          }
          return {
            finalUrl: url,
            status: 200,
            contentType: 'text/html',
            body: path === '/' ? html(hrefs) : html([]),
            truncated: false,
          };
        };

        await crawlSite('example.com', {
          fetch: fetchFake,
          limiter: { wait: async () => {} },
          now: () => 0,
        });

        for (const url of fetched) {
          if (new URL(url).pathname === '/robots.txt') continue;
          expect(disallowedBy(prefixes, url)).toBe(false);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('selectPages never returns a disallowed URL', () => {
    fc.assert(
      fc.property(prefixesArb, linksArb, (prefixes, links) => {
        const policy: RobotsPolicy = {
          isAllowed: (u) => !disallowedBy(prefixes, u),
          crawlDelayMs: 1000,
        };
        const result = selectPages(
          'https://example.com/',
          links.map((l) => `https://example.com${l}`),
          policy,
          5,
        );
        for (const url of result) expect(policy.isAllowed(url)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});
