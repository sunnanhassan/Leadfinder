import { describe, expect, it, vi } from 'vitest';
import fixture from '../fixtures/dataforseo-maps.json';
import { DataForSeoProvider, locationParams, parseMapsResponse } from '@/lib/providers/dataforseo';
import { ProviderError } from '@/lib/providers/errors';
import { filterExactCategory } from '@/lib/providers/normalize';
import type { ProviderSearchInput } from '@/lib/providers/types';

const LOGIN = 'owner@example.com';
const PASSWORD = 'p@ss-secret-123';

const input: ProviderSearchInput = {
  keyword: 'plumber',
  depth: 100,
  location: { id: 4691930, name: 'Fredericksburg', regionName: 'Texas', countryCode: 'US' },
};

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });

function setup(responses: (Response | Error)[]) {
  const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => {
    const next = responses.shift();
    if (!next) throw new Error('unexpected extra request');
    if (next instanceof Error) throw next;
    return next;
  });
  const sleep = vi.fn(async (_ms: number) => {});
  const provider = new DataForSeoProvider({ login: LOGIN, password: PASSWORD, fetch: fetchMock as unknown as typeof fetch, sleep });
  return { provider, fetchMock, sleep };
}

describe('parseMapsResponse (recorded fixture)', () => {
  const result = parseMapsResponse(fixture);

  it('keeps usable businesses, drops malformed and identity-less items, removes duplicates', () => {
    expect(result.rawCount).toBe(7);
    expect(result.businesses.map((b) => b.name)).toEqual(['Hill Country Plumbing', 'JayBird Plumbing', 'Gillis Plumbing Solutions', 'Hill Country AC, Heating, Plumbing']);
    expect(result.droppedCount).toBe(3);
    expect(result.costUsd).toBe(0.0006);
  });

  it('maps every field of a full listing', () => {
    expect(result.businesses[0]).toMatchObject({
      placeId: 'ChIJfixture_hill_country',
      cid: '1111111111111111111',
      category: 'Plumber',
      additionalCategories: ['Water heater installation service'],
      phone: '+1830-555-0101',
      website: 'https://www.hillcountryplumbing.example/',
      domain: 'hillcountryplumbing.example',
      city: 'Fredericksburg',
      region: 'Texas',
      postalCode: '78624',
      countryCode: 'US',
      rating: 4.8,
      reviewCount: 190,
      ratingDistribution: { '1': 3, '2': 1, '3': 4, '4': 12, '5': 170 },
      isClaimed: true,
      rank: 1,
      latitude: 30.2752,
    });
    expect(result.businesses[0].workHours?.currentStatus).toBe('open');
  });

  it('copes with missing fields and unsafe URLs', () => {
    const jay = result.businesses[1];
    expect(jay).toMatchObject({ name: 'JayBird Plumbing', website: null, domain: null, phone: null, additionalCategories: [], isClaimed: false });
    const gillis = result.businesses[2];
    expect(gillis.website).toBeNull(); // javascript: URL is rejected
    expect(gillis.placeId).toBeNull();
    expect(typeof gillis.cid).toBe('string');
    expect(gillis).toMatchObject({ rating: null, reviewCount: null, address: null, isClaimed: null });
  });

  it('supports exact-category filtering on the primary category only', () => {
    const exact = filterExactCategory(result.businesses, 'plumber');
    expect(exact.map((b) => b.name)).not.toContain('Hill Country AC, Heating, Plumbing');
    expect(exact).toHaveLength(3);
  });
});

describe('parseMapsResponse (bad responses)', () => {
  it.each([
    ['not an object', 'nope'],
    ['no tasks', { status_code: 20000 }],
    ['empty tasks', { status_code: 20000, tasks: [] }],
  ])('rejects %s as invalid_response', (_label, body) => {
    expect(() => parseMapsResponse(body)).toThrowError(expect.objectContaining({ kind: 'invalid_response' }));
  });

  it('fails loudly when every item has an unexpected shape', () => {
    const body = { status_code: 20000, tasks: [{ status_code: 20000, result: [{ items: [{ type: 'maps_search' }, { foo: 1 }] }] }] };
    expect(() => parseMapsResponse(body)).toThrowError(expect.objectContaining({ kind: 'invalid_response' }));
  });

  it('returns an empty list when the provider found nothing', () => {
    const body = { status_code: 20000, cost: 0.002, tasks: [{ status_code: 20000, result: [{ items: null }] }] };
    expect(parseMapsResponse(body)).toMatchObject({ businesses: [], rawCount: 0, costUsd: 0.002 });
  });

  it.each([
    [40200, 'quota', false],
    [40202, 'rate_limit', true],
    [40101, 'auth', false],
    [40501, 'bad_request', false],
    [50000, 'upstream', true],
  ])('maps task status %i to %s (retryable: %s)', (status, kind, retryable) => {
    const body = { status_code: 20000, tasks: [{ status_code: status, status_message: 'msg', result: null }] };
    let error: unknown;
    try {
      parseMapsResponse(body);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ kind, retryable });
  });
});

describe('locationParams', () => {
  it('prefers the provider code and otherwise builds the documented name', () => {
    expect(locationParams({ ...input.location, providerCode: 1026403 })).toEqual({ location_code: 1026403 });
    expect(locationParams(input.location)).toEqual({ location_name: 'Fredericksburg,Texas,United States' });
    expect(locationParams({ id: 1, name: 'Toronto', regionName: 'Ontario', countryCode: 'CA' })).toEqual({ location_name: 'Toronto,Ontario,Canada' });
  });
});

describe('DataForSeoProvider.search', () => {
  it('sends the documented request with Basic auth', async () => {
    const { provider, fetchMock } = setup([json(fixture)]);
    await provider.search(input);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.dataforseo.com/v3/serp/google/maps/live/advanced');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe(`Basic ${btoa(`${LOGIN}:${PASSWORD}`)}`);
    expect(JSON.parse(init.body as string)).toEqual([{ keyword: 'plumber', language_code: 'en', depth: 100, location_name: 'Fredericksburg,Texas,United States' }]);
  });

  it('uses location_code when mapped', async () => {
    const { provider, fetchMock } = setup([json(fixture)]);
    await provider.search({ ...input, location: { ...input.location, providerCode: 1026403 } });
    expect(JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)[0]).toMatchObject({ location_code: 1026403 });
  });

  it('retries a server error once and then succeeds', async () => {
    const { provider, fetchMock, sleep } = setup([new Response('oops', { status: 502 }), json(fixture)]);
    const result = await provider.search(input);
    expect(result.businesses.length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(500);
  });

  it('honours Retry-After on 429 and gives up after the last attempt', async () => {
    const limited = () => new Response('', { status: 429, headers: { 'retry-after': '2' } });
    const { provider, fetchMock, sleep } = setup([limited(), limited(), limited()]);
    await expect(provider.search(input)).rejects.toMatchObject({ kind: 'rate_limit' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([2000, 2000]);
  });

  it('retries a task-level rate limit', async () => {
    const limited = json({ status_code: 20000, tasks: [{ status_code: 40202, status_message: 'rate limit', result: null }] });
    const { provider, fetchMock } = setup([limited, json(fixture)]);
    await expect(provider.search(input)).resolves.toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    [401, 'auth'],
    [403, 'auth'],
    [402, 'quota'],
    [400, 'bad_request'],
  ])('does not retry HTTP %i (%s)', async (status, kind) => {
    const { provider, fetchMock } = setup([new Response('', { status })]);
    await expect(provider.search(input)).rejects.toMatchObject({ kind, retryable: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry a timeout, because the call may already be billed', async () => {
    const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    const { provider, fetchMock } = setup([timeout]);
    await expect(provider.search(input)).rejects.toMatchObject({ kind: 'timeout' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('passes on the provider reason for a rejected account (unverified, for example)', async () => {
    const body = { status_code: 40104, status_message: 'Please verify your account before using the API.' };
    const { provider } = setup([json(body, { status: 403 })]);
    await expect(provider.search(input)).rejects.toMatchObject({
      kind: 'auth',
      message: 'Provider rejected the credentials: Please verify your account before using the API.',
    });
  });

  it('retries a network failure', async () => {
    const { provider, fetchMock } = setup([new TypeError('fetch failed'), json(fixture)]);
    await expect(provider.search(input)).resolves.toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('names the low-level cause of a network failure, without leaking its message', async () => {
    const reset = Object.assign(new TypeError(`fetch failed for Basic ${btoa(`${LOGIN}:${PASSWORD}`)}`), { cause: { code: 'ECONNRESET' } });
    const { provider } = setup([reset, reset, reset]);
    const error = await provider.search(input).catch((e) => e);
    expect(error).toMatchObject({ kind: 'upstream', message: 'Could not reach the provider (ECONNRESET)' });
    expect(JSON.stringify(error)).not.toContain(PASSWORD);
  });

  it('reports a non-JSON body as invalid_response', async () => {
    const { provider } = setup([new Response('<html>', { status: 200 })]);
    await expect(provider.search(input)).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('rejects bad input without calling the provider', async () => {
    const { provider, fetchMock } = setup([]);
    await expect(provider.search({ ...input, depth: 150 as 100 })).rejects.toMatchObject({ kind: 'bad_request' });
    await expect(provider.search({ ...input, keyword: '   ' })).rejects.toMatchObject({ kind: 'bad_request' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never leaks credentials in error messages', async () => {
    for (const response of [new Response('', { status: 401 }), new Response('', { status: 500 }), new Response('<html>', { status: 200 })]) {
      const { provider } = setup([response, response, response]);
      const error = await provider.search(input).catch((e) => e);
      const dump = `${error.message} ${JSON.stringify(error)} ${error.stack}`;
      expect(dump).not.toContain(PASSWORD);
      expect(dump).not.toContain(btoa(`${LOGIN}:${PASSWORD}`));
    }
  });

  it('refuses to be built without credentials', () => {
    expect(() => new DataForSeoProvider({ login: '', password: 'x' })).toThrowError(expect.objectContaining({ kind: 'config' }));
  });
});
