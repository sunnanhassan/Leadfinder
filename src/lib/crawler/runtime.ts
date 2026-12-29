import { createDohResolver } from '../security/resolver';
import { publicFetch } from '../security/public-fetch';
import { getServiceClient } from '../supabase/service-client';
import type { CrawlDeps } from './crawl-site';
import { createRateLimiter } from './rate-limit';
import type { DomainCacheStore } from './store';
import { createSupabaseStore } from './supabase-store';
import { USER_AGENT } from './user-agent';

/** Everything `ensureCrawled(rawDomain, deps)` needs, wired to real implementations. */
export interface CrawlService {
  store: DomainCacheStore;
  crawl: CrawlDeps;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

/**
 * Wires the service-role store, DoH resolver, guarded fetch, rate limiter and clock.
 * Throws when the server is not configured; callers answer 503.
 * This is the only crawler module that creates the service-role client.
 * Builds fresh state per call, so nothing request-bound lives at module scope.
 */
export function getCrawlService(): CrawlService {
  const now = () => Date.now();
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const resolver = createDohResolver();
  return {
    store: createSupabaseStore(getServiceClient(), now),
    crawl: {
      fetch: (url) => publicFetch(url, { resolver, userAgent: USER_AGENT }),
      limiter: createRateLimiter(now, sleep),
      now,
    },
    now,
    sleep,
  };
}
