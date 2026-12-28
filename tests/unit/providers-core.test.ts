import { describe, expect, it, vi } from 'vitest';
import { InMemoryBudget, estimateCostUsd, withBudget, type BudgetPort } from '@/lib/providers/budget';
import { ProviderError } from '@/lib/providers/errors';
import { FakeProvider } from '@/lib/providers/fake';
import { createProvider, readProviderEnv } from '@/lib/providers';
import { dedupeBusinesses, normalizeDomain, normalizeWebsite } from '@/lib/providers/normalize';
import type { Provider, ProviderSearchInput, ProviderSearchResult } from '@/lib/providers/types';
import fixture from '../fixtures/dataforseo-maps.json';

const austin = { id: 4671654, name: 'Austin', regionName: 'Texas', countryCode: 'US' as const };
const input = (over: Partial<ProviderSearchInput> = {}): ProviderSearchInput => ({ keyword: 'plumber', depth: 100, location: austin, ...over });

describe('normalize', () => {
  it.each([
    ['https://www.Example.com/path?q=1', 'example.com'],
    ['www.example.com', 'example.com'],
    ['example.co.uk', 'example.co.uk'],
    ['localhost', null],
    ['', null],
    [null, null],
  ])('normalizeDomain(%s) = %s', (value, expected) => {
    expect(normalizeDomain(value)).toBe(expected);
  });

  it.each([
    ['https://example.com/a', 'https://example.com/a'],
    ['http://example.com', 'http://example.com/'],
    ['javascript:alert(1)', null],
    ['tel:+15125550100', null],
    ['ftp://example.com', null],
    ['not a url', null],
    [`https://example.com/${'a'.repeat(3000)}`, null],
  ])('normalizeWebsite(%s)', (value, expected) => {
    expect(normalizeWebsite(value)).toBe(expected);
  });

  it('dedupes by cid or place id, keeping the first', async () => {
    const { businesses } = await new FakeProvider({ total: 3 }).search(input());
    const copy = { ...businesses[0], name: 'Copy by cid', placeId: 'other' };
    const copy2 = { ...businesses[1], name: 'Copy by place', cid: 'other' };
    expect(dedupeBusinesses([...businesses, copy, copy2]).map((b) => b.name)).toEqual(businesses.map((b) => b.name));
  });
});

describe('FakeProvider', () => {
  it('is deterministic and varies by keyword and location', async () => {
    const fake = new FakeProvider();
    const a = await fake.search(input());
    const b = await fake.search(input());
    expect(b.businesses).toEqual(a.businesses);
    const other = await fake.search(input({ location: { ...austin, id: 999 } }));
    expect(other.businesses.map((x) => x.name)).not.toEqual(a.businesses.map((x) => x.name));
    const roofer = await fake.search(input({ keyword: 'roofer' }));
    expect(roofer.businesses[0].category).toBe('Roofer');
  });

  it('respects the depth limit and returns ranked, unique, safe businesses', async () => {
    const { businesses } = await new FakeProvider({ total: 250 }).search(input({ depth: 100 }));
    expect(businesses).toHaveLength(100);
    expect(businesses.map((b) => b.rank)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
    expect(new Set(businesses.map((b) => b.cid)).size).toBe(100);
    expect(new Set(businesses.map((b) => b.name)).size).toBe(100);
    for (const b of businesses) {
      expect(b.website === null || new URL(b.website).hostname.endsWith('.example')).toBe(true);
      expect(b.city).toBe('Austin');
    }
  });

  it('produces a realistic mix of missing data', async () => {
    const { businesses } = await new FakeProvider({ total: 60 }).search(input());
    expect(businesses.some((b) => b.website === null)).toBe(true);
    expect(businesses.some((b) => b.website !== null)).toBe(true);
    expect(businesses.some((b) => b.phone === null)).toBe(true);
  });

  it('can fail on demand and rejects bad input', async () => {
    const error = new ProviderError('upstream', 'boom');
    await expect(new FakeProvider({ failWith: error }).search(input())).rejects.toBe(error);
    await expect(new FakeProvider().search(input({ keyword: '' }))).rejects.toMatchObject({ kind: 'bad_request' });
  });
});

describe('withBudget', () => {
  const okResult = (costUsd: number | null): ProviderSearchResult => ({ businesses: [], rawCount: 0, droppedCount: 0, costUsd });
  const stub = (impl: () => Promise<ProviderSearchResult>): Provider & { search: ReturnType<typeof vi.fn> } => ({ name: 'stub', search: vi.fn(impl) });

  it('estimates by pages of 100', () => {
    expect(estimateCostUsd(100, 0.01)).toBeCloseTo(0.01);
    expect(estimateCostUsd(700, 0.01)).toBeCloseTo(0.07);
  });

  it('refuses when the cap would be passed, without calling the provider', async () => {
    const inner = stub(async () => okResult(0.01));
    const budget = new InMemoryBudget();
    const provider = withBudget(inner, budget, { capUsd: 0.05, costPer100Usd: 0.01 });
    await expect(provider.search(input({ depth: 700 }))).rejects.toMatchObject({ kind: 'budget_exceeded', retryable: false });
    expect(inner.search).not.toHaveBeenCalled();
    expect(budget.total('stub')).toBe(0);
  });

  it('corrects the reservation to the real cost', async () => {
    const budget = new InMemoryBudget();
    const provider = withBudget(stub(async () => okResult(0.002)), budget, { capUsd: 1, costPer100Usd: 0.01 });
    const result = await provider.search(input());
    expect(result.costUsd).toBe(0.002);
    expect(budget.total('stub')).toBeCloseTo(0.002);
  });

  it('keeps the estimate when the provider does not report a cost', async () => {
    const budget = new InMemoryBudget();
    const provider = withBudget(stub(async () => okResult(null)), budget, { capUsd: 1, costPer100Usd: 0.01 });
    expect((await provider.search(input())).costUsd).toBeCloseTo(0.01);
    expect(budget.total('stub')).toBeCloseTo(0.01);
  });

  it('gives the reservation back when the call fails cleanly', async () => {
    const budget = new InMemoryBudget();
    const provider = withBudget(stub(async () => Promise.reject(new ProviderError('auth', 'no'))), budget, { capUsd: 1, costPer100Usd: 0.01 });
    await expect(provider.search(input())).rejects.toMatchObject({ kind: 'auth' });
    expect(budget.total('stub')).toBe(0);
  });

  it('keeps the reservation after a timeout, because the call may have been billed', async () => {
    const budget = new InMemoryBudget();
    const provider = withBudget(stub(async () => Promise.reject(new ProviderError('timeout', 'slow'))), budget, { capUsd: 1, costPer100Usd: 0.01 });
    await expect(provider.search(input())).rejects.toMatchObject({ kind: 'timeout' });
    expect(budget.total('stub')).toBeCloseTo(0.01);
  });

  it('does not let a failing budget correction hide the real result or error', async () => {
    const flaky: BudgetPort = { tryReserve: async () => true, adjust: async () => Promise.reject(new Error('db down')) };
    await expect(withBudget(stub(async () => okResult(0.5)), flaky, { capUsd: 1, costPer100Usd: 0.01 }).search(input())).resolves.toMatchObject({ costUsd: 0.5 });
    await expect(
      withBudget(stub(async () => Promise.reject(new ProviderError('upstream', 'x'))), flaky, { capUsd: 1, costPer100Usd: 0.01 }).search(input())
    ).rejects.toMatchObject({ kind: 'upstream' });
  });

  it('rejects a cap of zero', () => {
    expect(() => withBudget(stub(async () => okResult(0)), new InMemoryBudget(), { capUsd: 0, costPer100Usd: 0.01 })).toThrowError(expect.objectContaining({ kind: 'config' }));
  });
});

describe('createProvider', () => {
  const paid = { PROVIDER: 'dataforseo', DATAFORSEO_LOGIN: 'me@example.com', DATAFORSEO_PASSWORD: 'secret', PROVIDER_DAILY_SPEND_CAP_USD: '5' };

  it('defaults to the fake provider', () => {
    expect(createProvider({}).name).toBe('fake');
    expect(createProvider({ PROVIDER: 'fake' }).name).toBe('fake');
  });

  it.each([
    ['unknown provider', { PROVIDER: 'serpapi' }, undefined],
    ['missing credentials', { ...paid, DATAFORSEO_PASSWORD: undefined }, new InMemoryBudget()],
    ['missing spend cap', { ...paid, PROVIDER_DAILY_SPEND_CAP_USD: undefined }, new InMemoryBudget()],
    ['zero spend cap', { ...paid, PROVIDER_DAILY_SPEND_CAP_USD: '0' }, new InMemoryBudget()],
    ['no budget port', paid, undefined],
  ])('refuses a paid provider with %s', (_label, env, budget) => {
    expect(() => createProvider(env, { budget })).toThrowError(expect.objectContaining({ kind: 'config' }));
  });

  it('builds a capped paid provider that charges the budget', async () => {
    const budget = new InMemoryBudget();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(fixture), { status: 200 }));
    const provider = createProvider(paid, { budget, fetch: fetchMock as unknown as typeof fetch });
    expect(provider.name).toBe('dataforseo');
    const result = await provider.search(input());
    expect(result.businesses.length).toBeGreaterThan(0);
    expect(budget.total('dataforseo')).toBeCloseTo(0.0006);
  });

  it('reads settings from process.env', () => {
    const previous = process.env.PROVIDER;
    process.env.PROVIDER = 'fake';
    try {
      expect(readProviderEnv().PROVIDER).toBe('fake');
    } finally {
      if (previous === undefined) delete process.env.PROVIDER;
      else process.env.PROVIDER = previous;
    }
  });
});
