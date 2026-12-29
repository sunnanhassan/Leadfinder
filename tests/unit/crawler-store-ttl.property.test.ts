import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { createInMemoryStore, ttlFor } from '../../src/lib/crawler/store';
import type { CrawlResult } from '../../src/lib/crawler/crawl-site';

const DAY_MS = 24 * 60 * 60 * 1000;
const statusArb = fc.constantFrom<CrawlResult['status']>('ok', 'blocked', 'error');
// Keep t + 30 days within the valid Date range.
const timeArb = fc.integer({ min: 0, max: 4_000_000_000_000 });

describe('Property 14: TTL', () => {
  // **Validates: Requirements 8.2, 8.3**
  it('ttlFor is 30 days for ok and 3 days for blocked and error', () => {
    fc.assert(
      fc.property(statusArb, (status) => {
        expect(ttlFor(status)).toBe(status === 'ok' ? 30 * DAY_MS : 3 * DAY_MS);
      }),
      { numRuns: 100 },
    );
  });

  // **Validates: Requirements 8.2, 8.3**
  it('stored expiry is fetch time plus the status TTL', async () => {
    await fc.assert(
      fc.asyncProperty(timeArb, statusArb, async (t, status) => {
        const store = createInMemoryStore(() => t);
        const token = await store.claim('example.com', 60);
        expect(token).not.toBeNull();
        const result: CrawlResult = {
          status,
          pages: [],
          failures: [],
          fetchedAt: new Date(t).toISOString(),
        };
        expect(await store.store('example.com', token!, result)).toBe(true);
        const row = await store.get('example.com');
        expect(row).not.toBeNull();
        expect(Date.parse(row!.fetchedAt)).toBe(t);
        expect(Date.parse(row!.expiresAt)).toBe(t + (status === 'ok' ? 30 * DAY_MS : 3 * DAY_MS));
      }),
      { numRuns: 100 },
    );
  });
});
