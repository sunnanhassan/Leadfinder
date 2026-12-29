import { expect, test, type Page } from '@playwright/test';
import { signUp } from './helpers';

async function pickLocation(page: Page, text: string, expected: string) {
  await page.getByTestId('location').fill(text);
  const option = page.getByTestId('location-option').first();
  await expect(option).toHaveText(expected);
  await option.click();
}

test.beforeEach(async ({ page }) => {
  await signUp(page);
  await page.goto('/search');
  await expect(page.locator('[data-hydrated="true"]').first()).toBeVisible();
});

test('find leads: search, watch it finish, read the results, see it in the history', async ({ page }) => {
  await expect(page.getByTestId('search-submit')).toBeDisabled();
  await expect(page.getByTestId('history-empty')).toBeVisible();

  await page.getByTestId('niche').fill('plumber');
  await pickLocation(page, 'austin tx', 'Austin, Texas, US');
  await expect(page.getByTestId('search-submit')).toBeEnabled();
  await page.getByTestId('search-submit').click();

  await expect(page.getByTestId('search-status')).toHaveAttribute('data-status', 'completed', { timeout: 30_000 });
  await expect(page.getByTestId('search-summary')).toHaveText(/Found \d+ businesses\. Charged \d+ credits\./);

  const rows = page.getByTestId('result-row');
  await expect(rows.first()).toBeVisible();
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  await expect(page.getByTestId('results-count')).toHaveText(new RegExp(`Showing ${count} of ${count}`));
  await expect(rows.first()).toContainText('Plumber');

  // Websites are real links that open safely; businesses without one say so.
  const link = page.getByTestId('results-table').getByRole('link').first();
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(link).toHaveAttribute('href', /^https?:\/\//);

  await expect(page.getByTestId('history-item').first()).toContainText('plumber · Austin, TX');
  await page.reload();
  await expect(page.getByTestId('history-item')).toHaveCount(1);
  await page.getByTestId('history-item').first().click();
  await expect(rows.first()).toBeVisible();
  await expect(page.getByTestId('search-status')).toHaveAttribute('data-status', 'completed');

  await page.goto('/dashboard');
  await expect(page.getByTestId('leads-remaining')).not.toHaveText('100');
});

test('picking a category sends it as the exact category', async ({ page }) => {
  const niche = page.getByTestId('niche');
  await niche.fill('electric');
  await expect(page.getByTestId('niche-option').first()).toHaveText('Electrician');
  await niche.press('Enter');
  await pickLocation(page, 'fredericksburg tx', 'Fredericksburg, Texas, US');
  await page.getByTestId('search-submit').click();
  await expect(page.getByTestId('search-status')).toHaveAttribute('data-status', 'completed', { timeout: 30_000 });
  await expect(page.getByTestId('search-summary')).toHaveText(/Found \d+ businesses/);
});

test('says plainly when the account cannot pay for the chosen depth', async ({ page }) => {
  await page.getByTestId('niche').fill('plumber');
  await pickLocation(page, 'austin tx', 'Austin, Texas, US');
  await page.getByTestId('depth').selectOption('700');
  await page.getByTestId('search-submit').click();
  await expect(page.getByTestId('search-error')).toHaveText('Not enough credits: this search needs up to 700 and you have 100. Try a smaller depth.');
  await expect(page.getByTestId('result-row')).toHaveCount(0);
  await expect(page.getByTestId('history-empty')).toBeVisible();
  await expect(page.getByTestId('search-submit')).toBeEnabled();
});

test('a suggestion list never reopens after focus has moved to another field', async ({ page }) => {
  await page.getByTestId('niche').fill('plumb');
  await page.getByTestId('location').fill('austin tx'); // focus leaves the niche box while its answer may still be in flight
  await expect(page.getByTestId('location-option').first()).toBeVisible();
  await page.waitForTimeout(600);
  await expect(page.getByTestId('niche')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('niche-option').first()).toBeHidden(); // the options stay in the page but the list is closed
  await expect(page.getByTestId('niche')).toHaveValue('plumb');
});

test('needs both a niche and a chosen location before it can run', async ({ page }) => {
  await page.getByTestId('niche').fill('plumber');
  await expect(page.getByTestId('search-submit')).toBeDisabled();
  await page.getByTestId('location').fill('austin tx');
  await expect(page.getByTestId('search-submit')).toBeDisabled(); // typed, but not chosen from the list
  await pickLocation(page, 'austin tx', 'Austin, Texas, US');
  await expect(page.getByTestId('search-submit')).toBeEnabled();
  await page.getByTestId('niche').fill('');
  await expect(page.getByTestId('search-submit')).toBeDisabled();
});
