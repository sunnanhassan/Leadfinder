import { crawlSite, type CrawlDeps, type CrawlResult } from './crawl-site';
import { normalizeDomain } from './domain';
import { ttlFor, type CachedCrawl, type DomainCacheStore } from './store';

export type EnsureOutcome =
  | { kind: 'hit'; cached: CachedCrawl }
  | { kind: 'crawled'; cached: CachedCrawl }
  | { kind: 'pending' };

export interface ServiceDeps {
  store: DomainCacheStore;
  /** A crawl function, or the CrawlDeps to hand to `crawlSite`. */
  crawl: ((domain: string) => Promise<CrawlResult>) | CrawlDeps;
  /** Clock in epoch milliseconds. */
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

export const LEASE_SECONDS = 120;
export const WAIT_MS = 20_000;
export const POLL_MS = 1_000;

async function runCrawl(domain: string, crawl: ServiceDeps['crawl']): Promise<CrawlResult> {
  return typeof crawl === 'function' ? crawl(domain) : crawlSite(domain, crawl);
}

export async function ensureCrawled(rawDomain: string, deps: ServiceDeps): Promise<EnsureOutcome> {
  const domain = normalizeDomain(rawDomain);
  const { store, now, sleep } = deps;

  const hit = await store.get(domain);
  if (hit) return { kind: 'hit', cached: hit };

  const token = await store.claim(domain, LEASE_SECONDS);
  if (token === null) {
    // Another caller holds the lease. Poll the store only; no outbound request.
    const deadline = now() + WAIT_MS;
    for (let i = 0; i < WAIT_MS / POLL_MS; i += 1) {
      await sleep(POLL_MS);
      const found = await store.get(domain);
      if (found) return { kind: 'hit', cached: found };
      if (now() >= deadline) break;
    }
    return { kind: 'pending' };
  }

  let result: CrawlResult;
  try {
    result = await runCrawl(domain, deps.crawl);
  } catch {
    // Store a negative entry so the lease is released and the next caller does not retry at once.
    result = {
      status: 'error',
      pages: [],
      failures: [{ url: domain, code: 'crawler_exception' }],
      fetchedAt: new Date(now()).toISOString(),
    };
  }

  await store.store(domain, token, result);
  const stored = await store.get(domain);
  const t = now();
  const cached: CachedCrawl = stored ?? {
    status: result.status,
    result,
    fetchedAt: new Date(t).toISOString(),
    expiresAt: new Date(t + ttlFor(result.status)).toISOString(),
  };
  return { kind: 'crawled', cached };
}
