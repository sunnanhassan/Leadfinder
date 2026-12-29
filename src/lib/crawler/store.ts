import type { CrawlResult } from './crawl-site';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CachedCrawl {
  status: 'ok' | 'blocked' | 'error';
  result: CrawlResult;
  fetchedAt: string;
  expiresAt: string;
}

export interface DomainCacheStore {
  /** Only unexpired, non-crawling rows. */
  get(domain: string): Promise<CachedCrawl | null>;
  /** Lease token, or null when a fresh entry or an active lease exists. */
  claim(domain: string, leaseSeconds: number): Promise<string | null>;
  /** True only when the token matches the current lease. Repeated calls are no-ops. */
  store(domain: string, token: string, result: CrawlResult): Promise<boolean>;
}

/** Cache lifetime in milliseconds: 30 days for ok, 3 days for blocked and error. */
export function ttlFor(status: CrawlResult['status']): number {
  return status === 'ok' ? 30 * DAY_MS : 3 * DAY_MS;
}

interface Row {
  status: 'crawling' | CrawlResult['status'];
  result: CrawlResult | null;
  fetchedAt: number | null;
  expiresAt: number | null;
  leaseUntil: number | null;
  leaseToken: string | null;
}

/** In-memory store with the same claim and store semantics as the SQL functions. */
export function createInMemoryStore(now: () => number): DomainCacheStore {
  const rows = new Map<string, Row>();
  let counter = 0;

  return {
    async get(domain) {
      const row = rows.get(domain);
      if (!row || row.status === 'crawling' || !row.result) return null;
      if (row.expiresAt === null || row.expiresAt <= now()) return null;
      return {
        status: row.status,
        result: row.result,
        fetchedAt: new Date(row.fetchedAt ?? now()).toISOString(),
        expiresAt: new Date(row.expiresAt).toISOString(),
      };
    },

    async claim(domain, leaseSeconds) {
      if (!domain || !Number.isFinite(leaseSeconds) || leaseSeconds <= 0) {
        throw new Error('invalid_input');
      }
      const t = now();
      const row = rows.get(domain);
      if (row) {
        const expired = row.expiresAt === null || row.expiresAt <= t;
        const leaseFree = row.leaseUntil === null || row.leaseUntil <= t;
        if (!(expired && leaseFree)) return null;
      }
      counter += 1;
      const token = `lease-${counter}`;
      // Like the SQL upsert, an expired row keeps its old data and only gains a lease.
      rows.set(domain, {
        status: 'crawling',
        result: row?.result ?? null,
        fetchedAt: row?.fetchedAt ?? null,
        expiresAt: row?.expiresAt ?? null,
        leaseUntil: t + leaseSeconds * 1000,
        leaseToken: token,
      });
      return token;
    },

    async store(domain, token, result) {
      const row = rows.get(domain);
      if (!row || row.leaseToken === null || row.leaseToken !== token) return false;
      const t = now();
      rows.set(domain, {
        status: result.status,
        result,
        fetchedAt: t,
        expiresAt: t + ttlFor(result.status),
        leaseUntil: null,
        leaseToken: null,
      });
      return true;
    },
  };
}
