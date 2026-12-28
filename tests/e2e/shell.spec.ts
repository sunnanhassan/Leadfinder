import { expect, test } from '@playwright/test';
import { signUp } from './helpers';

const routes = [
  ['/dashboard', 'Dashboard'],
  ['/search', 'Search'],
  ['/campaigns', 'Campaigns'],
  ['/lists', 'Lead lists'],
  ['/settings', 'Settings'],
  ['/plans', 'Plans'],
  ['/docs', 'Docs'],
] as const;

test.beforeEach(async ({ page }) => {
  await signUp(page);
});

test('home redirects to the dashboard', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/dashboard$/);
});

for (const [route, title] of routes) {
  test(`${route} renders the shell with an empty state`, async ({ page }) => {
    await page.goto(route);
    await expect(page.getByTestId('page-title')).toHaveText(title);
    await expect(page.getByTestId('empty-state')).toBeVisible();
    await expect(page.getByTestId('brand')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });
}