import { describe, expect, it } from 'vitest';
import { DataForSeoProvider } from '@/lib/providers/dataforseo';

/**
 * One real DataForSEO call (depth 100, a few cents at most) to confirm the adapter matches the live API.
 *
 *   PowerShell:  $env:DATAFORSEO_LOGIN='...'; $env:DATAFORSEO_PASSWORD='...'; npm run test:live
 *
 * It prints counts and cost only (never keys or business data) so the numbers can be checked
 * against the plan: how many results, how many have a website / phone, and what one call costs.
 */
const login = process.env.DATAFORSEO_LOGIN;
const password = process.env.DATAFORSEO_PASSWORD;

describe.skipIf(!login || !password)('DataForSEO live smoke test (spends real money)', () => {
  it('returns normalised businesses for one small-town search', async () => {
    const provider = new DataForSeoProvider({ login: login!, password: password! });
    const result = await provider.search({
      keyword: 'plumber',
      depth: 100,
      location: { id: 4691930, name: 'Fredericksburg', regionName: 'Texas', countryCode: 'US' },
    });

    const withWebsite = result.businesses.filter((b) => b.website).length;
    const withPhone = result.businesses.filter((b) => b.phone).length;
    console.log(
      JSON.stringify({ businesses: result.businesses.length, raw: result.rawCount, dropped: result.droppedCount, withWebsite, withPhone, costUsd: result.costUsd }, null, 2)
    );

    expect(result.businesses.length).toBeGreaterThan(0);
    expect(result.businesses.every((b) => b.name && (b.placeId || b.cid))).toBe(true);
    expect(result.droppedCount).toBeLessThan(result.rawCount);
  });
});