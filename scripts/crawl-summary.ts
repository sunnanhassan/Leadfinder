import type { EnsureOutcome } from '../src/lib/crawler/service';

export interface CrawlSummary {
  domain: string;
  outcome: EnsureOutcome['kind'];
  status: 'ok' | 'blocked' | 'error' | null;
  pages: number;
  cacheHit: boolean;
  expiresAt: string | null;
}

/** Pure. Copies only counts and metadata, never page bodies. */
export function summarize(domain: string, outcome: EnsureOutcome): CrawlSummary {
  if (outcome.kind === 'pending') {
    return { domain, outcome: 'pending', status: null, pages: 0, cacheHit: false, expiresAt: null };
  }
  return {
    domain,
    outcome: outcome.kind,
    status: outcome.cached.status,
    pages: outcome.cached.result.pages.length,
    cacheHit: outcome.kind === 'hit',
    expiresAt: outcome.cached.expiresAt,
  };
}
