import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import type { CrawlResult } from '@/lib/crawler/crawl-site';
import { createSupabaseStore } from '@/lib/crawler/supabase-store';
import { cleanup, sql } from './helpers';
import { localServiceClient } from './service-client';

const store = createSupabaseStore(localServiceClient(), () => Date.now());
const domain = () => `test-${randomUUID()}.example.com`;
const result = (status: CrawlResult['status'] = 'ok'): CrawlResult => ({
  status,
  pages: [{ url: 'https://a.example/', status: 200, contentType: 'text/html', body: '<p>hi</p>', truncated: false }],
  failures: [{ url: 'https://a.example/x', code: 'http_404' }],
  fetchedAt: new Date().toISOString(),
});

afterAll(async () => {
  await sql`delete from public.domain_crawls where domain like 'test-%'`;
  await cleanup();
});

describe('supabase domain cache store', () => {
  it('round trips claim, store and get', async () => {
    const d = domain();
    expect(await store.get(d)).toBeNull();
    const token = await store.claim(d, 120);
    expect(token).toBeTruthy();
    expect(await store.claim(d, 120)).toBeNull();
    expect(await store.get(d)).toBeNull(); // crawling rows are not hits
    expect(await store.store(d, token!, result())).toBe(true);
    const hit = await store.get(d);
    expect(hit?.status).toBe('ok');
    expect(hit?.result.pages).toEqual(result().pages);
    expect(hit?.result.failures).toEqual(result().failures);
    const secs = (Date.parse(hit!.expiresAt) - Date.parse(hit!.fetchedAt)) / 1000;
    expect(secs).toBeCloseTo(30 * 86400, -1);
    expect(await store.store(d, token!, result('error'))).toBe(false);
    expect(await store.claim(d, 120)).toBeNull();
  });

  it('uses the 3 day ttl for blocked and misses after expiry', async () => {
    const d = domain();
    await store.store(d, (await store.claim(d, 120))!, result('blocked'));
    const hit = await store.get(d);
    expect(hit?.status).toBe('blocked');
    expect((Date.parse(hit!.expiresAt) - Date.parse(hit!.fetchedAt)) / 1000).toBeCloseTo(3 * 86400, -1);
    await sql`update public.domain_crawls set expires_at = now() - interval '1 second' where domain = ${d}`;
    expect(await store.get(d)).toBeNull();
  });
});
