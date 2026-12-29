import { expect, test, type Page } from '@playwright/test';
import { signUp } from './helpers';

async function finishedSearch(page: Page) {
  const loc = await (await page.request.get('/api/locations?q=austin%20tx')).json();
  const started = await page.request.post('/api/searches', { data: { keyword: 'plumber', location_id: loc.locations[0].id, depth: 100 } });
  const { search } = await started.json();
  await expect
    .poll(async () => (await (await page.request.get(`/api/searches/${search.id}`)).json()).search.status, { timeout: 30_000, intervals: [250, 500, 1000] })
    .toBe('completed');
  return (await (await page.request.get(`/api/searches/${search.id}`)).json()).search as { id: string; results_count: number };
}

test('results API: ordered, paged, and private to the owner', async ({ page, browser, request }) => {
  await signUp(page);
  const search = await finishedSearch(page);
  expect(search.results_count).toBeGreaterThan(5);

  const first = await (await page.request.get(`/api/searches/${search.id}/results?limit=5`)).json();
  expect(first.total).toBe(search.results_count);
  expect(first.results).toHaveLength(5);
  expect(first.results.map((r: { rank: number }) => r.rank)).toEqual([1, 2, 3, 4, 5]);
  expect(first.results[0]).toMatchObject({ name: expect.any(String), category: 'Plumber' });
  // Only the documented columns are exposed (no user id, no internal identity).
  expect(Object.keys(first.results[0]).sort()).toEqual(
    ['address', 'category', 'city', 'domain', 'id', 'is_claimed', 'name', 'phone', 'postal_code', 'rank', 'rating', 'region', 'review_count', 'website'].sort()
  );

  const second = await (await page.request.get(`/api/searches/${search.id}/results?limit=5&offset=5`)).json();
  expect(second.results.map((r: { rank: number }) => r.rank)).toEqual([6, 7, 8, 9, 10].slice(0, second.results.length));
  expect(second.results.some((r: { id: string }) => first.results.some((f: { id: string }) => f.id === r.id))).toBe(false);

  expect((await page.request.get(`/api/searches/${search.id}/results?limit=0`)).status()).toBe(400);
  expect((await page.request.get(`/api/searches/${search.id}/results?limit=101`)).status()).toBe(400);
  expect((await page.request.get(`/api/searches/${search.id}/results?offset=-1`)).status()).toBe(400);
  expect((await page.request.get('/api/searches/not-a-uuid/results')).status()).toBe(404);
  expect((await request.get(`/api/searches/${search.id}/results`)).status()).toBe(401);

  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await signUp(otherPage);
  expect((await otherPage.request.get(`/api/searches/${search.id}/results`)).status()).toBe(404);
  await other.close();
});
