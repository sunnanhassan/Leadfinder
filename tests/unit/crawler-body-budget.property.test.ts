import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { crawlSite, MAX_TOTAL_BODY_BYTES } from '../../src/lib/crawler/crawl-site';
import type { PublicFetchResult } from '../../src/lib/security/public-fetch';

const encoder = new TextEncoder();
const DOMAIN = 'example.com';
const PATHS = ['/contact', '/about', '/team', '/staff'];

// Padding units of 1, 2, 3 and 4 UTF-8 bytes.
const unitArb = fc.constantFrom('a', 'é', '€', '😀');

const bodyArb = fc
  .tuple(unitArb, fc.integer({ min: 0, max: 700_000 }))
  .map(([unit, count]) => unit.repeat(Math.ceil(count / encoder.encode(unit).length)));

const resp = (url: string, status: number, body: string, contentType: string): PublicFetchResult => ({
  finalUrl: url,
  status,
  contentType,
  body,
  truncated: false,
});

describe('crawlSite body budget', () => {
  it('Property 12: Body budget - combined stored body size is at most 1 MiB', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(bodyArb, { minLength: 1, maxLength: 5 }), async (bodies) => {
        const links = PATHS.map((p) => `<a href="${p}">x</a>`).join('');
        const pageBodies = new Map<string, string>();
        pageBodies.set(`https://${DOMAIN}/`, links + bodies[0]);
        PATHS.forEach((p, i) => {
          pageBodies.set(`https://${DOMAIN}${p}`, bodies[i + 1] ?? 'small');
        });

        const result = await crawlSite(DOMAIN, {
          fetch: async (url) => {
            if (url.endsWith('/robots.txt')) return resp(url, 404, '', 'text/plain');
            const body = pageBodies.get(url);
            if (body === undefined) return resp(url, 404, '', 'text/html');
            return resp(url, 200, body, 'text/html');
          },
          limiter: { wait: async () => {} },
          now: () => 0,
        });

        const total = result.pages.reduce((sum, p) => sum + encoder.encode(p.body).length, 0);
        expect(total).toBeLessThanOrEqual(MAX_TOTAL_BODY_BYTES);
      }),
      { numRuns: 100 },
    );
  }, 120_000);
});
