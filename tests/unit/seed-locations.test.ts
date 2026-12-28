import { describe, expect, it } from 'vitest';
import { buildSeedSql, parseCities, parseRegions } from '../../scripts/seed-locations.mjs';

const ADMIN1 = [
  'US.TX\tTexas\tTexas\t4736286',
  'US.ID\tIdaho\tIdaho\t5596512',
  'CA.08\tOntario\tOntario\t6093943',
  'CA.99\tUnknown province\tUnknown province\t1',
  'GB.ENG\tEngland\tEngland\t6269131',
].join('\n');

/** cities5000.txt columns: id, name, ascii, alt, lat, lng, class, code, country, cc2, admin1, admin2, admin3, admin4, population */
const city = (id: number, name: string, ascii: string, code: string, country: string, admin1: string, pop: number) =>
  [id, name, ascii, '', '30.1', '-97.2', 'P', code, country, '', admin1, '', '', '', pop, '', '', 'America/Chicago', '2020-01-01'].join('\t');

describe('parseRegions', () => {
  it('keeps US and Canadian regions, maps Canadian numeric codes, ignores other countries', () => {
    const regions = parseRegions(ADMIN1);
    expect(regions.map((r) => `${r.country}.${r.code}`)).toEqual(['US.TX', 'US.ID', 'CA.ON']);
    expect(regions.find((r) => r.key === 'CA.08')).toMatchObject({ code: 'ON', name: 'Ontario' });
    expect(regions.some((r) => r.key === 'CA.99')).toBe(false);
    expect(regions.some((r) => r.country === 'GB')).toBe(false);
  });
});

describe('parseCities', () => {
  const regions = parseRegions(ADMIN1);
  const text = [
    city(4671654, 'Austin', 'Austin', 'PPLA', 'US', 'TX', 961855),
    city(5589173, "Coeur d'Alene", "Coeur d'Alene", 'PPL', 'US', 'ID', 54628),
    city(111, 'Old Town', 'Old Town', 'PPLH', 'US', 'TX', 6000),
    city(222, 'Some Neighborhood', 'Some Neighborhood', 'PPLX', 'US', 'TX', 9000),
    city(333, 'Nowhere', 'Nowhere', 'PPL', 'US', 'ZZ', 9000),
    city(6167865, 'Toronto', 'Toronto', 'PPLA', 'CA', '08', 4612191),
    'too\tfew\tcolumns',
  ].join('\n');

  it('keeps populated places with a known region and sorts by id', () => {
    const cities = parseCities(text, regions);
    expect(cities.map((c) => c.name)).toEqual(['Austin', "Coeur d'Alene", 'Toronto']);
    expect(cities[2]).toMatchObject({ country: 'CA', population: 4612191 });
    expect(cities[2].region.code).toBe('ON');
  });

  it('builds SQL that doubles quotes, credits GeoNames and upserts', () => {
    const sql = buildSeedSql(regions, parseCities(text, regions));
    expect(sql).toContain("'Coeur d''Alene'");
    expect(sql).toContain('GeoNames');
    expect(sql).toContain('CC BY 4.0');
    expect(sql).toContain('on conflict (id) do update');
    expect(sql).not.toMatch(/Old Town|Some Neighborhood|Nowhere/);
  });
});