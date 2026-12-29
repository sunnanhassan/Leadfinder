import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { asRole, cleanup, committedAs, createUser, sql } from './helpers';

const domain = () => `test-${randomUUID()}.example.com`;
const claim = (d: string, secs = 120) =>
  committedAs('service_role', null, (tx) => tx`select public.crawl_claim(${d}, ${secs}) as token`).then((r) => r[0].token as string | null);
const store = (d: string, token: string, status = 'ok', ttl = 3600) =>
  committedAs(
    'service_role',
    null,
    (tx) => tx`select public.crawl_store(${d}, ${token}, ${status}, ${JSON.stringify([{ url: 'https://x/' }])}::text::jsonb, '[]'::jsonb, ${ttl}) as ok`
  ).then((r) => r[0].ok as boolean);
const row = async (d: string) => (await sql`select * from public.domain_crawls where domain = ${d}`)[0];

afterAll(async () => {
  await sql`delete from public.domain_crawls where domain like 'test-%'`;
  await cleanup();
});

describe('domain_crawls access', () => {
  it('denies anon and authenticated on the table and both functions', async () => {
    const user = await createUser();
    const d = domain();
    const token = randomUUID();
    for (const [role, uid] of [
      ['anon', null],
      ['authenticated', user]
    ] as const) {
      await expect(asRole(role, uid, (tx) => tx`select * from public.domain_crawls`)).rejects.toMatchObject({ code: '42501' });
      await expect(asRole(role, uid, (tx) => tx`insert into public.domain_crawls (domain, status) values (${d}, 'ok')`)).rejects.toMatchObject({ code: '42501' });
      await expect(asRole(role, uid, (tx) => tx`select public.crawl_claim(${d}, 60)`)).rejects.toMatchObject({ code: '42501' });
      await expect(
        asRole(role, uid, (tx) => tx`select public.crawl_store(${d}, ${token}, 'ok', '[]'::jsonb, '[]'::jsonb, 60)`)
      ).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('has row level security enabled', async () => {
    const r = await sql`select relrowsecurity from pg_class where oid = 'public.domain_crawls'::regclass`;
    expect(r[0].relrowsecurity).toBe(true);
  });
});

describe('crawl_claim', () => {
  it('yields exactly one token under parallel calls', async () => {
    const d = domain();
    const results = await Promise.all(Array.from({ length: 12 }, () => claim(d)));
    expect(results.filter(Boolean)).toHaveLength(1);
    const r = await row(d);
    expect(r.status).toBe('crawling');
    expect(r.lease_token).toBe(results.find(Boolean));
  });

  it('blocks others while the lease is active', async () => {
    const d = domain();
    expect(await claim(d)).toBeTruthy();
    expect(await claim(d)).toBeNull();
  });

  it('lets another caller reclaim an expired lease, invalidating the old token', async () => {
    const d = domain();
    const first = await claim(d);
    await sql`update public.domain_crawls set lease_until = now() - interval '1 second' where domain = ${d}`;
    const second = await claim(d);
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    expect(await store(d, first!)).toBe(false);
    expect(await store(d, second!)).toBe(true);
  });

  it('does not grant a lease on an unexpired cached entry, and does after expiry', async () => {
    const d = domain();
    await store(d, (await claim(d))!);
    expect(await claim(d)).toBeNull();
    await sql`update public.domain_crawls set expires_at = now() - interval '1 second' where domain = ${d}`;
    expect(await claim(d)).toBeTruthy();
  });

  it('sets the lease from the passed seconds and rejects invalid input', async () => {
    const d = domain();
    await claim(d, 90);
    const r = await sql`select extract(epoch from lease_until - now())::float as secs from public.domain_crawls where domain = ${d}`;
    expect(r[0].secs).toBeGreaterThan(80);
    expect(r[0].secs).toBeLessThanOrEqual(90);
    await expect(claim(d, 0)).rejects.toMatchObject({ code: '22023' });
  });
});

describe('crawl_store', () => {
  it('stores the result, releases the lease and sets expiry from the passed ttl', async () => {
    const d = domain();
    const token = (await claim(d))!;
    expect(await store(d, token, 'ok', 1000)).toBe(true);
    const r = await row(d);
    expect(r.status).toBe('ok');
    expect(r.pages).toEqual([{ url: 'https://x/' }]);
    expect(r.lease_token).toBeNull();
    expect(r.lease_until).toBeNull();
    expect(r.fetched_at).not.toBeNull();
    const diff = await sql`select extract(epoch from expires_at - fetched_at)::float as secs from public.domain_crawls where domain = ${d}`;
    expect(diff[0].secs).toBeCloseTo(1000, 0);
  });

  it('uses the ttl for blocked and error statuses too', async () => {
    const d = domain();
    await store(d, (await claim(d))!, 'blocked', 259200);
    const diff = await sql`select extract(epoch from expires_at - fetched_at)::float as secs from public.domain_crawls where domain = ${d}`;
    expect(diff[0].secs).toBeCloseTo(259200, 0);
    expect((await row(d)).status).toBe('blocked');
  });

  it('is a no-op when repeated with the same token', async () => {
    const d = domain();
    const token = (await claim(d))!;
    expect(await store(d, token, 'ok', 3600)).toBe(true);
    const before = await row(d);
    expect(await store(d, token, 'error', 10)).toBe(false);
    expect(await row(d)).toEqual(before);
  });

  it('rejects a wrong token and leaves the lease intact', async () => {
    const d = domain();
    const token = (await claim(d))!;
    expect(await store(d, randomUUID())).toBe(false);
    const r = await row(d);
    expect(r.status).toBe('crawling');
    expect(r.lease_token).toBe(token);
  });

  it('rejects invalid input', async () => {
    const d = domain();
    const token = (await claim(d))!;
    await expect(store(d, token, 'crawling')).rejects.toMatchObject({ code: '22023' });
    await expect(store(d, token, 'ok', 0)).rejects.toMatchObject({ code: '22023' });
  });
});
