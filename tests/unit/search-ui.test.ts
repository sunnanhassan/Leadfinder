import { describe, expect, it, vi } from 'vitest';
import { formatLocation, formatRating, isActiveStatus, safeHttpUrl, statusLabel } from '@/lib/ui/format';
import { describeStartError, fetchResults, fetchSearch, listSearches, searchTitle, startSearch, type SearchSummary } from '@/lib/ui/search-api';

const summary = (over: Partial<SearchSummary> = {}): SearchSummary => ({
  id: '11111111-1111-4111-8111-111111111111',
  keyword: 'plumber',
  exact_category_key: null,
  location_id: 1,
  depth: 100,
  status: 'queued',
  credits_reserved: 100,
  credits_charged: null,
  results_count: null,
  error_code: null,
  error_message: null,
  created_at: '2026-12-29T00:00:00Z',
  completed_at: null,
  ...over,
});

const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('format helpers', () => {
  it.each([
    ['https://example.com/a', 'https://example.com/a'],
    ['http://example.com', 'http://example.com/'],
    ['javascript:alert(1)', null],
    ['data:text/html,<script>', null],
    ['not a url', null],
    ['', null],
    [null, null],
  ])('safeHttpUrl(%s)', (value, expected) => {
    expect(safeHttpUrl(value)).toBe(expected);
  });

  it('formats ratings, locations and statuses', () => {
    expect(formatRating(4.84, 1234)).toBe('4.8 (1,234)');
    expect(formatRating(5, null)).toBe('5.0');
    expect(formatRating(null, 10)).toBe('No reviews');
    expect(formatLocation('Austin', 'Texas')).toBe('Austin, Texas');
    expect(formatLocation(null, 'Texas')).toBe('Texas');
    expect(formatLocation(null, null)).toBe('-');
    expect(['queued', 'searching', 'enriching'].every(isActiveStatus)).toBe(true);
    expect(isActiveStatus('completed')).toBe(false);
    expect(isActiveStatus('failed')).toBe(false);
    expect(statusLabel('enriching')).toBe('Saving results');
  });
});

describe('describeStartError', () => {
  it('turns API errors into plain messages with the numbers', () => {
    expect(describeStartError(429, { error: 'insufficient_credits', required: 300, available: 40 }).message).toBe(
      'Not enough credits: this search needs up to 300 and you have 40. Try a smaller depth.'
    );
    expect(describeStartError(429, { error: 'too_many_active_searches' }).message).toMatch(/3 searches running/);
    expect(describeStartError(503, { error: 'search_unavailable' }).message).toMatch(/not available/);
    expect(describeStartError(400, { error: 'unknown_location' }).message).toMatch(/not found/);
    expect(describeStartError(500, null).message).toMatch(/not charged/);
    expect(describeStartError(400, null).code).toBe('search_failed');
  });
});

describe('startSearch', () => {
  const input = { keyword: ' plumber ', exactCategoryKey: null, locationId: 7, depth: 100 as const };

  it('posts the request and returns the new search', async () => {
    const fetchMock = reply({ search: summary() }, 202);
    const result = await startSearch(input, fetchMock);
    expect(result).toMatchObject({ ok: true, search: { id: summary().id } });
    const [url, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/searches');
    expect(JSON.parse(init.body as string)).toEqual({ keyword: 'plumber', exact_category_key: null, location_id: 7, depth: 100 });
  });

  it('omits an empty keyword and passes the category key', async () => {
    const fetchMock = reply({ search: summary() }, 202);
    await startSearch({ ...input, keyword: '  ', exactCategoryKey: 'dentist' }, fetchMock);
    const body = JSON.parse(((fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1] as RequestInit).body as string);
    expect(body).toEqual({ exact_category_key: 'dentist', location_id: 7, depth: 100 });
  });

  it('reports API errors and network failures without throwing', async () => {
    expect(await startSearch(input, reply({ error: 'insufficient_credits', required: 700, available: 100 }, 429))).toMatchObject({ ok: false, code: 'insufficient_credits' });
    const down = vi.fn(async () => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch;
    expect(await startSearch(input, down)).toMatchObject({ ok: false, code: 'network' });
    const notJson = vi.fn(async () => new Response('<html>', { status: 502 })) as unknown as typeof fetch;
    expect(await startSearch(input, notJson)).toMatchObject({ ok: false });
  });
});

describe('reading searches', () => {
  it('returns null or empty on failures instead of throwing', async () => {
    const id = summary().id;
    expect(await fetchSearch(id, reply({ error: 'not_found' }, 404))).toBeNull();
    expect(await fetchResults(id, 0, 50, reply({ error: 'not_found' }, 404))).toBeNull();
    expect(await listSearches(5, reply({}, 500))).toEqual([]);
    const down = vi.fn(async () => Promise.reject(new Error('offline'))) as unknown as typeof fetch;
    expect(await fetchSearch(id, down)).toBeNull();
    expect(await fetchResults(id, 0, 50, down)).toBeNull();
    expect(await listSearches(5, down)).toEqual([]);
  });

  it('reads results with paging parameters and a safe id in the path', async () => {
    const fetchMock = reply({ results: [{ rank: 1, id: 'b1', name: 'A' }], total: 9 });
    const page = await fetchResults('a/b?c', 50, 25, fetchMock);
    expect(page).toEqual({ results: [{ rank: 1, id: 'b1', name: 'A' }], total: 9 });
    expect((fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe('/api/searches/a%2Fb%3Fc/results?limit=25&offset=50');
  });

  it('builds a history title from keyword and place', () => {
    expect(searchTitle(summary())).toBe('plumber');
    expect(searchTitle(summary({ location: { name: 'Austin', region_code: 'TX' } }))).toBe('plumber · Austin, TX');
  });
});
