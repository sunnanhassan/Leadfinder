import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { CrawlResult } from './crawl-site';
import { ttlFor, type CachedCrawl, type DomainCacheStore } from './store';

const pageSchema = z.object({
  url: z.string(),
  status: z.number(),
  contentType: z.string(),
  body: z.string(),
  truncated: z.boolean(),
});
const failureSchema = z.object({ url: z.string(), code: z.string() });

const rowSchema = z.object({
  status: z.enum(['ok', 'blocked', 'error']),
  pages: z.array(pageSchema),
  failures: z.array(failureSchema),
  fetched_at: z.string(),
  expires_at: z.string(),
});

const tokenSchema = z.string().uuid().nullable();

/** Supabase-backed cache on an injected service-role client. Never creates a client itself. */
export function createSupabaseStore(client: SupabaseClient, now: () => number): DomainCacheStore {
  return {
    async get(domain) {
      const { data, error } = await client
        .from('domain_crawls')
        .select('status, pages, failures, fetched_at, expires_at')
        .eq('domain', domain)
        .in('status', ['ok', 'blocked', 'error'])
        .gt('expires_at', new Date(now()).toISOString())
        .maybeSingle();
      if (error) throw new Error(`crawl_get_failed: ${error.message}`);
      if (!data) return null;
      const row = rowSchema.parse(data);
      const cached: CachedCrawl = {
        status: row.status,
        result: {
          status: row.status,
          pages: row.pages,
          failures: row.failures,
          fetchedAt: row.fetched_at,
        },
        fetchedAt: row.fetched_at,
        expiresAt: row.expires_at,
      };
      return cached;
    },

    async claim(domain, leaseSeconds) {
      const { data, error } = await client.rpc('crawl_claim', {
        p_domain: domain,
        p_lease_seconds: leaseSeconds,
      });
      if (error) throw new Error(`crawl_claim_failed: ${error.message}`);
      return tokenSchema.parse(data ?? null);
    },

    async store(domain, token, result: CrawlResult) {
      const { data, error } = await client.rpc('crawl_store', {
        p_domain: domain,
        p_token: token,
        p_status: result.status,
        p_pages: result.pages,
        p_failures: result.failures,
        p_ttl_seconds: Math.round(ttlFor(result.status) / 1000),
      });
      if (error) throw new Error(`crawl_store_failed: ${error.message}`);
      return z.boolean().parse(data);
    },
  };
}
