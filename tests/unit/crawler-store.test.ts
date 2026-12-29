import { describe, expect, it } from 'vitest';
import type { CrawlResult } from '../../src/lib/crawler/crawl-site';
import { createInMemoryStore, ttlFor } from '../../src/lib/crawler/store';

const DAY = 24 * 60 * 60 * 1000;

function result(status: CrawlResult['status']): CrawlResult {
  return { status, pages: [], failures: [], fetchedAt: '2026-01-01T00:00:00.000Z' };
}

describe('ttlFor', () => {
  it('uses 30 days for ok and 3 days otherwise', () => {
    expect(ttlFor('ok')).toBe(30 * DAY);
    expect(ttlFor('blocked')).toBe(3 * DAY);
    expect(ttlFor('error')).toBe(3 * DAY);
  });
});

describe('in-memory domain cache store', () => {
  it('grants one lease and refuses a second while active', async () => {
    const store = createInMemoryStore(() => 1000);
    expect(await store.claim('a.com', 120)).toBeTruthy();
    expect(await store.claim('a.com', 120)).toBeNull();
  });

  it('reclaims after the lease expires', async () => {
    let t = 0;
    const store = createInMemoryStore(() => t);
    const first = await store.claim('a.com', 120);
    t = 120_000;
    const second = await store.claim('a.com', 120);
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    expect(await store.store('a.com', first!, result('ok'))).toBe(false);
  });

  it('returns nothing while crawling', async () => {
    const store = createInMemoryStore(() => 0);
    await store.claim('a.com', 120);
    expect(await store.get('a.com')).toBeNull();
  });

  it('stores with the right token, sets expiry, releases the lease, and is idempotent', async () => {
    let t = 5000;
    const store = createInMemoryStore(() => t);
    const token = (await store.claim('a.com', 120))!;
    expect(await store.store('a.com', 'wrong', result('ok'))).toBe(false);
    expect(await store.store('a.com', token, result('ok'))).toBe(true);
    expect(await store.store('a.com', token, result('error'))).toBe(false);
    const hit = await store.get('a.com');
    expect(hit?.status).toBe('ok');
    expect(hit?.expiresAt).toBe(new Date(5000 + 30 * DAY).toISOString());
    expect(await store.claim('a.com', 120)).toBeNull();
    t = 5000 + 30 * DAY;
    expect(await store.get('a.com')).toBeNull();
    expect(await store.claim('a.com', 120)).toBeTruthy();
  });

  it('expires blocked entries after 3 days', async () => {
    let t = 0;
    const store = createInMemoryStore(() => t);
    const token = (await store.claim('b.com', 120))!;
    await store.store('b.com', token, result('blocked'));
    t = 3 * DAY - 1;
    expect(await store.get('b.com')).not.toBeNull();
    t = 3 * DAY;
    expect(await store.get('b.com')).toBeNull();
  });
});
