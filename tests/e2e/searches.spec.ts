import { expect, test, type Page } from '@playwright/test';
import { signUp } from './helpers';

async function locationId(page: Page, query: string): Promise<number> {
  const body = await (await page.request.get(`/api/locations?q=${encodeURIComponent(query)}`)).json();
  return body.locations[0].id as number;
}

const post = (page: Page, data: unknown) => page.request.post('/api/searches', { data });

test('signed-out callers cannot start or read searches', async ({ request }) => {
  expect((await request.post('/api/searches', { data: { keyword: 'plumber', location_id: 1 } })).status()).toBe(401);
  expect((await request.get('/api/searches')).status()).toBe(401);
  expect((await request.get('/api/searches/11111111-1111-4111-8111-111111111111')).status()).toBe(401);
});

test('start a search, watch it finish, and see the credits settle', async ({ page }) => {
  await signUp(page);
  const id = await locationId(page, 'fredericksburg tx');

  const started = await post(page, { keyword: 'plumber', location_id: id, depth: 100 });
  expect(started.status()).toBe(202);
  const { search } = await started.json();
  expect(search).toMatchObject({ keyword: 'plumber', depth: 100, credits_reserved: 100 });
  expect(['queued', 'searching', 'enriching', 'completed']).toContain(search.status);

  await expect
    .poll(async () => (await (await page.request.get(`/api/searches/${search.id}`)).json()).search.status, { timeout: 30_000, intervals: [250, 500, 1000] })
    .toBe('completed');

  const done = (await (await page.request.get(`/api/searches/${search.id}`)).json()).search;
  expect(done.results_count).toBeGreaterThan(0);
  expect(done.results_count).toBeLessThanOrEqual(100);
  expect(done.credits_charged).toBe(done.results_count);
  expect(done.error_code).toBeNull();

  await page.goto('/dashboard');
  await expect(page.getByTestId('leads-remaining')).toHaveText(String(100 - done.credits_charged));

  const list = await (await page.request.get('/api/searches?limit=5')).json();
  expect(list.searches.map((s: { id: string }) => s.id)).toContain(search.id);
  const completed = await (await page.request.get('/api/searches?status=completed')).json();
  expect(completed.searches.length).toBeGreaterThan(0);
});

test('a search can only be read by its owner', async ({ page, browser }) => {
  await signUp(page);
  const id = await locationId(page, 'austin tx');
  const { search } = await (await post(page, { keyword: 'roofer', location_id: id, depth: 100 })).json();

  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await signUp(otherPage);
  expect((await otherPage.request.get(`/api/searches/${search.id}`)).status()).toBe(404);
  expect((await (await otherPage.request.get('/api/searches')).json()).searches).toEqual([]);
  await other.close();
});

test('refuses a search the account cannot pay for, without holding credits', async ({ page }) => {
  await signUp(page);
  const id = await locationId(page, 'austin tx');
  const response = await post(page, { keyword: 'plumber', location_id: id, depth: 700 });
  expect(response.status()).toBe(429);
  expect(await response.json()).toEqual({ error: 'insufficient_credits', required: 700, available: 100 });
  await page.goto('/dashboard');
  await expect(page.getByTestId('leads-remaining')).toHaveText('100');
  expect((await (await page.request.get('/api/searches')).json()).searches).toEqual([]);
});

test('validates the request', async ({ page }) => {
  await signUp(page);
  const id = await locationId(page, 'austin tx');
  expect((await page.request.post('/api/searches', { data: 'keyword=plumber', headers: { 'content-type': 'text/plain' } })).status()).toBe(415);
  expect((await page.request.post('/api/searches', { data: '{not json', headers: { 'content-type': 'application/json' } })).status()).toBe(400);
  expect((await post(page, { location_id: id })).status()).toBe(400);
  expect((await post(page, { keyword: 'plumber', location_id: id, depth: 150 })).status()).toBe(400);
  expect((await post(page, { keyword: 'plumber', location_id: 123 })).status()).toBe(400);
  expect((await post(page, { exact_category_key: 'no_such_category', location_id: id, depth: 100 })).status()).toBe(400);
  expect((await page.request.get('/api/searches/not-a-uuid')).status()).toBe(404);
  expect((await page.request.get('/api/searches?limit=0')).status()).toBe(400);
  expect((await (await page.request.get('/api/searches')).json()).searches).toEqual([]);
});
