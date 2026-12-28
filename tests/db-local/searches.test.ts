import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asRole, cleanup, committedAs, createUser, sql } from './helpers';

afterAll(cleanup);

let austin: number;
let toronto: number;
beforeAll(async () => {
  austin = Number((await sql`select id from public.locations where kind = 'city' and name = 'Austin' and region_code = 'TX'`)[0].id);
  toronto = Number((await sql`select id from public.locations where kind = 'city' and name = 'Toronto'`)[0].id);
});

const create = (user: string, location: number, depth = 100, keyword = 'plumber', category: string | null = null) =>
  committedAs('service_role', null, (tx) => tx`select public.search_create(${user}, ${keyword}, ${category}, ${location}, ${depth}, 'fake') as id`).then((r) => r[0].id as string);

const biz = (n: number, extra: Record<string, unknown> = {}) => ({
  cid: `cid-${n}`,
  place_id: `place-${n}`,
  name: `Business ${n}`,
  category: 'Plumber',
  additional_categories: ['Water heater installation service'],
  phone: '+15125550100',
  website: `https://b${n}.example/`,
  domain: `b${n}.example`,
  rating: 4.5,
  review_count: 10 + n,
  rating_distribution: { '5': 10 },
  is_claimed: true,
  rank: n,
  ...extra,
});

const start = (id: string) => sql`update public.searches set status = 'searching' where id = ${id}`;
const store = (id: string, items: unknown[], cost = 0.01) =>
  committedAs('service_role', null, (tx) => tx`select public.search_store_results(${id}, ${tx.json(items as never)}, ${cost}) as n`).then((r) => r[0].n as number);

describe('search_create', () => {
  it('creates a queued search with the given settings', async () => {
    const u = await createUser();
    const id = await create(u, austin, 300, '  roofer ');
    const [row] = await sql`select * from public.searches where id = ${id}`;
    expect(row).toMatchObject({ user_id: u, keyword: 'roofer', depth: 300, status: 'queued', provider: 'fake', attempts: 0, credits_reserved: 0 });
  });

  it('rejects unknown users, non-city locations and bad depths', async () => {
    const u = await createUser();
    await expect(create('00000000-0000-0000-0000-000000000000', austin)).rejects.toMatchObject({ message: 'unknown_user' });
    await expect(create(u, 123)).rejects.toMatchObject({ message: 'unknown_location' });
    const [region] = await sql`select id from public.locations where kind = 'region' limit 1`;
    await expect(create(u, Number(region.id))).rejects.toMatchObject({ message: 'unknown_location' });
    await expect(create(u, austin, 150)).rejects.toMatchObject({ code: '23514' });
  });

  it('allows only 3 active searches per user, even in parallel', async () => {
    const u = await createUser();
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => create(u, toronto)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(failed.every((r) => r.reason.message === 'too_many_active_searches')).toBe(true);
  });

  it('frees a slot when a search finishes', async () => {
    const u = await createUser();
    const ids = await Promise.all([create(u, austin), create(u, austin), create(u, austin)]);
    await expect(create(u, austin)).rejects.toMatchObject({ message: 'too_many_active_searches' });
    await sql`update public.searches set status = 'completed' where id = ${ids[0]}`;
    await expect(create(u, austin)).resolves.toBeTruthy();
  });

  it('is server-only', async () => {
    const u = await createUser();
    await expect(asRole('authenticated', u, (tx) => tx`select public.search_create(${u}, 'x', null, ${austin}, 100, 'fake')`)).rejects.toMatchObject({ code: '42501' });
  });
});

describe('search_store_results', () => {
  it('stores businesses and results, and moves the search to enriching', async () => {
    const u = await createUser();
    const id = await create(u, austin);
    await start(id);
    expect(await store(id, [biz(1), biz(2), biz(3)], 0.0123)).toBe(3);

    const [search] = await sql`select status, results_count, provider_cost_usd from public.searches where id = ${id}`;
    expect(search).toMatchObject({ status: 'enriching', results_count: 3 });
    expect(Number(search.provider_cost_usd)).toBeCloseTo(0.0123);

    const rows = await sql`select b.name, b.identity, b.additional_categories, b.rating, r.rank from public.search_results r join public.businesses b on b.id = r.business_id where r.search_id = ${id} order by r.rank`;
    expect(rows.map((r) => r.name)).toEqual(['Business 1', 'Business 2', 'Business 3']);
    expect(rows[0]).toMatchObject({ identity: 'cid:cid-1', additional_categories: ['Water heater installation service'] });
    expect(Number(rows[0].rating)).toBe(4.5);
  });

  it('can be replayed without changing anything', async () => {
    const u = await createUser();
    const id = await create(u, austin);
    await start(id);
    await store(id, [biz(10), biz(11)]);
    expect(await store(id, [biz(10), biz(11), biz(12)])).toBe(2);
    expect(await sql`select 1 from public.search_results where search_id = ${id}`).toHaveLength(2);
  });

  it('keeps one row per business across searches and refreshes its details', async () => {
    const u = await createUser();
    const a = await create(u, austin);
    await start(a);
    await store(a, [biz(20, { name: 'Old name' })]);
    const b = await create(u, austin, 100, 'drain cleaning');
    await start(b);
    await store(b, [biz(20, { name: 'New name', rating: 3.2 })]);

    const rows = await sql`select name, rating, first_seen_at < updated_at as refreshed from public.businesses where user_id = ${u}`;
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('New name');
    expect(Number(rows[0].rating)).toBe(3.2);
    expect(await sql`select 1 from public.search_results where user_id = ${u}`).toHaveLength(2);
  });

  it('keeps businesses separate between users', async () => {
    const a = await createUser();
    const b = await createUser();
    for (const u of [a, b]) {
      const id = await create(u, austin);
      await start(id);
      await store(id, [biz(30)]);
    }
    expect(await sql`select 1 from public.businesses where identity = 'cid:cid-30'`).toHaveLength(2);
  });

  it('collapses duplicates inside one payload and falls back to the place id', async () => {
    const u = await createUser();
    const id = await create(u, austin);
    await start(id);
    const noCid = biz(41, { cid: null, name: 'Place only' });
    expect(await store(id, [biz(40), biz(40, { name: 'Duplicate', rank: 99 }), noCid])).toBe(2);
    const rows = await sql`select identity, name from public.businesses where user_id = ${u} order by identity`;
    expect(rows.map((r) => r.identity)).toEqual(['cid:cid-40', 'place:place-41']);
    expect(rows.find((r) => r.identity === 'cid:cid-40')?.name).toBe('Business 40');
  });

  it('skips items without any identity', async () => {
    const u = await createUser();
    const id = await create(u, austin);
    await start(id);
    expect(await store(id, [biz(50), biz(51, { cid: null, place_id: null })])).toBe(1);
  });

  it('only stores a search that is being processed', async () => {
    const u = await createUser();
    const id = await create(u, austin);
    await expect(store(id, [biz(60)])).rejects.toMatchObject({ message: 'invalid_state' });
    await expect(store('00000000-0000-0000-0000-000000000000', [biz(60)])).rejects.toMatchObject({ message: 'unknown_search' });
    await start(id);
    await expect(store(id, { not: 'an array' } as unknown as unknown[])).rejects.toMatchObject({ message: 'invalid_input' });
    await expect(store(id, Array.from({ length: 701 }, (_, i) => biz(i)))).rejects.toMatchObject({ message: 'invalid_input' });
  });

  it('is atomic: a bad payload leaves nothing behind', async () => {
    const u = await createUser();
    const id = await create(u, austin);
    await start(id);
    await expect(store(id, [biz(70), biz(71, { rating: 'not a number' })])).rejects.toBeTruthy();
    expect(await sql`select 1 from public.businesses where user_id = ${u}`).toHaveLength(0);
    expect((await sql`select status from public.searches where id = ${id}`)[0].status).toBe('searching');
  });
});

describe('access', () => {
  it('lets users read only their own searches, businesses and results', async () => {
    const a = await createUser();
    const b = await createUser();
    const id = await create(a, austin);
    await start(id);
    await store(id, [biz(80)]);
    for (const table of ['searches', 'businesses', 'search_results']) {
      const own = await asRole('authenticated', a, (tx) => tx.unsafe(`select 1 from public.${table}`));
      const other = await asRole('authenticated', b, (tx) => tx.unsafe(`select 1 from public.${table}`));
      expect(own.length).toBeGreaterThan(0);
      expect(other).toHaveLength(0);
    }
  });

  it('does not let users or anon write', async () => {
    const a = await createUser();
    await expect(asRole('authenticated', a, (tx) => tx`insert into public.searches (user_id, keyword, location_id, depth) values (${a}, 'x', ${austin}, 100)`)).rejects.toMatchObject({ code: '42501' });
    await expect(asRole('authenticated', a, (tx) => tx`update public.searches set status = 'completed'`)).rejects.toMatchObject({ code: '42501' });
    await expect(asRole('authenticated', a, (tx) => tx`delete from public.businesses`)).rejects.toMatchObject({ code: '42501' });
    await expect(asRole('anon', null, (tx) => tx`select * from public.searches`)).rejects.toMatchObject({ code: '42501' });
  });
});
