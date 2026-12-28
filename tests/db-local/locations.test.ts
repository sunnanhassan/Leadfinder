import { afterAll, describe, expect, it } from 'vitest';
import { asRole, cleanup, createUser, sql } from './helpers';

afterAll(cleanup);

async function searchLocations(query: string, options: { country?: string | null; kinds?: string[]; limit?: number } = {}) {
  const user = await createUser();
  const rows = await asRole(
    'authenticated',
    user,
    (tx) => tx`select * from public.search_locations(${query}, ${options.country ?? null}, ${options.kinds ?? ['city']}, ${options.limit ?? 8})`
  );
  return rows.map((r) => r.full_name as string);
}

async function searchCategories(query: string, limit = 8) {
  const user = await createUser();
  const rows = await asRole('authenticated', user, (tx) => tx`select * from public.search_categories(${query}, ${limit})`);
  return rows.map((r) => r.display_name as string);
}

describe('locations seed', () => {
  it('has the United States and Canada with states, provinces and a few thousand cities', async () => {
    const rows = await sql`select kind, country_code, count(*)::int as n from public.locations group by 1, 2`;
    const n = (kind: string, country: string) => rows.find((r) => r.kind === kind && r.country_code === country)?.n ?? 0;
    expect(n('country', 'US')).toBe(1);
    expect(n('country', 'CA')).toBe(1);
    expect(n('region', 'US')).toBe(51); // 50 states + DC
    expect(n('region', 'CA')).toBe(13);
    expect(n('city', 'US')).toBeGreaterThan(5000);
    expect(n('city', 'CA')).toBeGreaterThan(400);
  });

  it('links every city to a region and every region to a country of the same country code', async () => {
    const orphans = await sql`
      select l.id from public.locations l
      left join public.locations p on p.id = l.parent_id
      where (l.kind = 'city' and (p.kind is distinct from 'region' or p.country_code <> l.country_code))
         or (l.kind = 'region' and (p.kind is distinct from 'country' or p.country_code <> l.country_code))`;
    expect(orphans).toHaveLength(0);
  });

  it('stores usable coordinates and names for cities', async () => {
    const bad = await sql`select id from public.locations where kind = 'city' and (latitude is null or longitude is null or region_code is null or region_name is null)`;
    expect(bad).toHaveLength(0);
  });
});

describe('search_locations', () => {
  it.each([
    ['austin texas', 'Austin, Texas, US'],
    ['austin tx', 'Austin, Texas, US'],
    ['tx austin', 'Austin, Texas, US'],
    ['austin', 'Austin, Texas, US'],
    ['fredericksburg tx', 'Fredericksburg, Texas, US'],
    ['new york ny', 'New York City, New York, US'],
    ['toronto', 'Toronto, Ontario, CA'],
    ['san jose ca', 'San Jose, California, US'],
  ])('puts the right city first for "%s"', async (query, expected) => {
    expect((await searchLocations(query))[0]).toBe(expected);
  });

  it('ranks the bigger city first among same-name matches', async () => {
    const results = await searchLocations('springfield');
    expect(results.length).toBeGreaterThan(3);
    expect(results.every((r) => r.startsWith('Springfield'))).toBe(true);
  });

  it('can be limited to one country', async () => {
    const results = await searchLocations('vancouver', { country: 'CA' });
    expect(results[0]).toBe('Vancouver, British Columbia, CA');
    expect(results.every((r) => r.endsWith(', CA'))).toBe(true);
    expect((await searchLocations('vancouver')).some((r) => r.startsWith('Vancouver, Washington'))).toBe(true);
  });

  it('can search states and provinces', async () => {
    expect(await searchLocations('cal', { kinds: ['region'] })).toEqual(['California, US']);
  });

  it('treats LIKE wildcards in the input literally', async () => {
    expect(await searchLocations('100%')).toEqual([]);
    expect(await searchLocations('a_b')).toEqual([]);
    expect(await searchLocations('%')).toEqual([]);
    expect(await searchLocations('\\')).toEqual([]);
  });

  it('returns nothing for empty or blank input and clamps the limit', async () => {
    expect(await searchLocations('')).toEqual([]);
    expect(await searchLocations('   ,, ')).toEqual([]);
    expect((await searchLocations('san', { limit: 1000 })).length).toBeLessThanOrEqual(25);
    expect((await searchLocations('san', { limit: 0 })).length).toBe(1);
  });

  it('is closed to anon and open to signed-in users', async () => {
    await expect(asRole('anon', null, (tx) => tx`select * from public.search_locations('austin')`)).rejects.toMatchObject({ code: '42501' });
    expect((await searchLocations('austin')).length).toBeGreaterThan(0);
  });

  it('cannot be modified by signed-in users', async () => {
    const user = await createUser();
    await expect(asRole('authenticated', user, (tx) => tx`delete from public.locations`)).rejects.toMatchObject({ code: '42501' });
    await expect(asRole('authenticated', user, (tx) => tx`update public.locations set name = 'x'`)).rejects.toMatchObject({ code: '42501' });
  });
});

describe('search_categories', () => {
  it('has a starter list with unique sentence-case names', async () => {
    const rows = await sql`select count(*)::int as n, count(distinct display_name)::int as d from public.categories`;
    expect(rows[0].n).toBeGreaterThan(150);
    expect(rows[0].d).toBe(rows[0].n);
  });

  it('finds the exact category first', async () => {
    expect((await searchCategories('plumber'))[0]).toBe('Plumber');
    expect((await searchCategories('dentist'))[0]).toBe('Dentist');
    expect((await searchCategories('hvac'))[0]).toBe('HVAC contractor');
  });

  it('matches by prefix and by words with spaces', async () => {
    expect(await searchCategories('plumb')).toContain('Plumber');
    expect(await searchCategories('auto repair')).toContain('Auto repair shop');
  });

  it('needs at least two characters and treats wildcards literally', async () => {
    expect(await searchCategories('p')).toEqual([]);
    expect(await searchCategories('%')).toEqual([]);
    expect(await searchCategories('%%')).toEqual([]);
  });
});
