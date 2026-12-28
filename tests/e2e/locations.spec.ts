import { expect, test } from '@playwright/test';
import { signUp } from './helpers';

test('lookup APIs reject signed-out callers with JSON 401', async ({ request }) => {
  for (const path of ['/api/locations?q=austin', '/api/categories?q=plumb']) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: 'unauthorized' });
  }
});

test('lookup APIs validate input and return ranked results for signed-in users', async ({ page }) => {
  await signUp(page);
  const ok = await page.request.get('/api/locations?q=austin%20texas');
  expect(ok.status()).toBe(200);
  const body = await ok.json();
  expect(body.locations[0].full_name).toBe('Austin, Texas, US');

  const categories = await (await page.request.get('/api/categories?q=plumb')).json();
  expect(categories.categories[0]).toEqual({ category_key: 'plumber', display_name: 'Plumber' });

  expect((await page.request.get('/api/locations?q=a')).status()).toBe(400);
  expect((await page.request.get('/api/locations?q=austin&country=MX')).status()).toBe(400);
  expect((await page.request.get('/api/locations?q=%25')).status()).toBe(400); // one character is too short
  const wildcard = await page.request.get('/api/locations?q=%25%25');
  expect(wildcard.status()).toBe(200);
  expect((await wildcard.json()).locations).toEqual([]);
});

test('the location picker suggests cities and stores the chosen id', async ({ page }) => {
  await signUp(page);
  await page.goto('/search');
  const input = page.getByTestId('location');
  await expect(page.locator('[data-hydrated="true"]').first()).toBeVisible();

  await input.fill('fredericksburg tx');
  const first = page.getByTestId('location-option').first();
  await expect(first).toHaveText('Fredericksburg, Texas, US');
  await first.click();
  await expect(input).toHaveValue('Fredericksburg, Texas, US');
  await expect(page.getByTestId('location-value')).not.toHaveValue('');
  await expect(page.getByTestId('location-option')).toHaveCount(0);

  // Editing the text drops the previous selection.
  await input.fill('fredericksburg t');
  await expect(page.getByTestId('location-value')).toHaveValue('');
});

test('the pickers work from the keyboard', async ({ page }) => {
  await signUp(page);
  await page.goto('/search');
  await expect(page.locator('[data-hydrated="true"]').first()).toBeVisible();

  const niche = page.getByTestId('niche');
  await niche.fill('plumb');
  await expect(niche).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('niche-option').first()).toHaveText('Plumber');
  await niche.press('Enter');
  await expect(niche).toHaveValue('Plumber');
  await expect(page.getByTestId('niche-value')).toHaveValue('plumber');

  const location = page.getByTestId('location');
  await location.fill('springfield');
  await expect(page.getByTestId('location-option').nth(1)).toBeVisible();
  await location.press('ArrowDown');
  await location.press('Enter');
  await expect(location).toHaveValue(/^Springfield, /);
  await expect(page.getByTestId('location-value')).not.toHaveValue('');

  await location.fill('boston');
  await expect(location).toHaveAttribute('aria-expanded', 'true');
  await location.press('Escape');
  await expect(location).toHaveAttribute('aria-expanded', 'false');
});

test('free text stays as the niche when no suggestion is chosen', async ({ page }) => {
  await signUp(page);
  await page.goto('/search');
  await expect(page.locator('[data-hydrated="true"]').first()).toBeVisible();
  await page.getByTestId('niche').fill('wordpress designer');
  await expect(page.getByTestId('niche')).toHaveValue('wordpress designer');
  await expect(page.getByTestId('niche-value')).toHaveValue('');
});