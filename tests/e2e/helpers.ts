import { expect, type Page } from '@playwright/test';

export const TEST_PASSWORD = 'correct-horse-battery';

export function uniqueEmail(): string {
  return `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

/** Creates a fresh account through the UI and lands on the dashboard. Needs the local Supabase stack. */
export async function signUp(page: Page): Promise<string> {
  const email = uniqueEmail();
  await page.goto('/signup');
  await page.getByTestId('email').fill(email);
  await page.getByTestId('password').fill(TEST_PASSWORD);
  await page.getByTestId('submit').click();
  await expect(page).toHaveURL(/\/dashboard$/);
  return email;
}