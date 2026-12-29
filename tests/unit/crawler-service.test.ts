import { describe, expect, it, vi } from 'vitest';
import type { CrawlResult } from '../../src/lib/crawler/crawl-site';
import { ensureCrawled, LEASE_SECONDS } from '../../src/lib/crawler/service';
import { createInMemoryStore } from '../../src/lib/crawler/store';

const START = Date.UTC(2026, 0, 1);

function okResult(): CrawlResult {
  return {
    status: 'ok',
    pages: [{ url: 'https://example.com/', status: 200, contentType: 'text/html', body: 'x', truncated: false }],
    failures: [],
    fetchedAt: new Date(START).toISOString(),
  };
}

function fakeClock() {
  let t = START;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
    sleep: async (ms: number) => {
      t += ms;
    },
  };
}

describe('ensureCrawled', () => {
  it('crawls and stores on a miss (Req 10.2)', async () => {
    const clock = fakeClock();
    const store = createInMemoryStore(clock.now);
    const crawl = vi.fn(async () => okResult());

    const out = await ensureCrawled('https://www.Example.com/about', { store, crawl, ...clock });

    expect(out.kind).toBe('crawled');
    expect(crawl).toHaveBeenCalledTimes(1);
    expect(crawl).toHaveBeenCalledWith('example.com');
    const cached = await store.get('example.com');
    expect(cached?.status).toBe('ok');
  });

  it('serves a second customer from cache with no fetch (Req 10.2)', async () => {
    const clock = fakeClock();
    const store = createInMemoryStore(clock.now);
    const crawl = vi.fn(async () => okResult());
    await ensureCrawled('example.com', { store, crawl, ...clock });

    const out = await ensureCrawled('EXAMPLE.com', { store, crawl, ...clock });

    expect(out.kind).toBe('hit');
    expect(crawl).toHaveBeenCalledTimes(1);
  });

  it('waiter receives the holder result (Req 10.3)', async () => {
    const clock = fakeClock();
    const store = createInMemoryStore(clock.now);
    const token = await store.claim('example.com', LEASE_SECONDS);
    expect(token).not.toBeNull();
    const crawl = vi.fn(async () => okResult());
    let sleeps = 0;
    const sleep = async (ms: number) => {
      await clock.sleep(ms);
      sleeps += 1;
      if (sleeps === 3) await store.store('example.com', token as string, okResult());
    };

    const out = await ensureCrawled('example.com', { store, crawl, now: clock.now, sleep });

    expect(out.kind).toBe('hit');
    expect(sleeps).toBe(3);
    expect(crawl).not.toHaveBeenCalled();
  });

  it('returns pending after 20 s with no fetch (Req 10.4)', async () => {
    const clock = fakeClock();
    const store = createInMemoryStore(clock.now);
    await store.claim('example.com', LEASE_SECONDS);
    const crawl = vi.fn(async () => okResult());

    const out = await ensureCrawled('example.com', { store, crawl, ...clock });

    expect(out).toEqual({ kind: 'pending' });
    expect(clock.now() - START).toBe(20_000);
    expect(crawl).not.toHaveBeenCalled();
  });

  it('stores an error entry and releases the lease when the crawler throws (Req 10.5)', async () => {
    const clock = fakeClock();
    const store = createInMemoryStore(clock.now);
    const crawl = vi.fn(async () => {
      throw new Error('boom');
    });

    const out = await ensureCrawled('example.com', { store, crawl, ...clock });

    expect(out.kind).toBe('crawled');
    if (out.kind === 'crawled') expect(out.cached.status).toBe('error');
    const cached = await store.get('example.com');
    expect(cached?.status).toBe('error');
    // Lease released: stored entry is fresh, and after expiry a new claim succeeds.
    clock.advance(3 * 24 * 60 * 60 * 1000 + 1);
    expect(await store.claim('example.com', LEASE_SECONDS)).not.toBeNull();
  });
});
