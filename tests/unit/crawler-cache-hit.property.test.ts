import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { ensureCrawled } from '../../src/lib/crawler/service';
import { normalizeDomain } from '../../src/lib/crawler/domain';
import { createInMemoryStore, ttlFor } from '../../src/lib/crawler/store';
import type { CrawlDeps, CrawlResult } from '../../src/lib/crawler/crawl-site';

const label = fc.stringMatching(/^[a-z][a-z0-9]{0,10}$/);
const domainArb = fc
  .tuple(label, fc.constantFrom('com', 'net', 'org', 'ca', 'io'))
  .map(([l, tld]) => `${l}.${tld}`);
const statusArb = fc.constantFrom<CrawlResult['status']>('ok', 'blocked', 'error');
const startArb = fc.integer({ min: 0, max: 1_000_000_000_000 });

describe('Property 16: Cache hit makes no outbound request', () => {
  // **Validates: Requirements 10.1**
  it('Property 16: Cache hit makes no outbound request', async () => {
    await fc.assert(
      fc.asyncProperty(
        domainArb,
        statusArb,
        startArb,
        fc.double({ min: 0, max: 0.99, noNaN: true }),
        async (domain, status, t0, fraction) => {
          let clock = t0;
          const store = createInMemoryStore(() => clock);
          const token = await store.claim(domain, 60);
          expect(token).not.toBeNull();
          await store.store(domain, token!, {
            status,
            pages: [],
            failures: [],
            fetchedAt: new Date(t0).toISOString(),
          });

          // Move the clock to a point strictly before expiry.
          clock = t0 + Math.floor(ttlFor(status) * fraction);

          let claimCalls = 0;
          let fetchCalls = 0;
          const countingStore = {
            ...store,
            claim: async (d: string, s: number) => {
              claimCalls += 1;
              return store.claim(d, s);
            },
          };
          const crawl = {
            fetch: async () => {
              fetchCalls += 1;
              throw new Error('unexpected outbound request');
            },
            limiter: {},
            now: () => clock,
          } as unknown as CrawlDeps;

          const expected = await store.get(domain);
          expect(expected).not.toBeNull();

          const outcome = await ensureCrawled(domain.toUpperCase(), {
            store: countingStore,
            crawl,
            now: () => clock,
            sleep: async () => {},
          });

          expect(normalizeDomain(domain.toUpperCase())).toBe(domain);
          expect(outcome).toEqual({ kind: 'hit', cached: expected });
          expect(fetchCalls).toBe(0);
          expect(claimCalls).toBe(0);
        },
      ),
      { numRuns: 100 },
    );
  });
});
