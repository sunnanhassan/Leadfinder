import { expect, test } from '@playwright/test';
import { signUp, TEST_PASSWORD, uniqueEmail } from './helpers';

test('signed-out visitors are sent to the login page and back afterwards', async ({ page }) => {
  await page.goto('/search');
  await expect(page).toHaveURL(/\/login\?next=%2Fsearch$/);
  await expect(page.getByTestId('auth-title')).toHaveText('Sign in');
});

test('sign up grants 100 free credits, sign out, sign in again', async ({ page }) => {
  const email = await signUp(page);
  await expect(page.getByTestId('leads-remaining')).toHaveText('100');
  await expect(page.getByTestId('user-email')).toHaveText(email);

  await page.getByTestId('sign-out').click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);

  await page.getByTestId('email').fill(email);
  await page.getByTestId('password').fill(TEST_PASSWORD);
  await page.getByTestId('submit').click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId('leads-remaining')).toHaveText('100');
});

test('wrong password shows a generic error', async ({ page }) => {
  const email = await signUp(page);
  await page.getByTestId('sign-out').click();
  await page.getByTestId('email').fill(email);
  await page.getByTestId('password').fill('definitely-wrong-password');
  await page.getByTestId('submit').click();
  await expect(page.getByTestId('auth-error')).toHaveText('Invalid email or password.');
});

test('Google sign-in is hidden until it is configured, and the endpoint says so politely', async ({ page, request }) => {
  await page.goto('/login');
  await expect(page.getByTestId('google-button')).toHaveCount(0);
  await page.goto('/signup');
  await expect(page.getByTestId('google-button')).toHaveCount(0);

  const response = await request.post('/api/auth/google', {
    form: { next: '/dashboard' },
    headers: { origin: 'http://localhost:4321' },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(303);
  expect(response.headers().location).toBe('/login?error=oauth_unavailable');

  await page.goto('/login?error=oauth_unavailable');
  await expect(page.getByTestId('auth-error')).toHaveText('Google sign-in is not available yet. Use your email and password.');
});

test('an unknown error code in the URL is never rendered', async ({ page }) => {
  await page.goto('/login?error=%3Cimg%20src%3Dx%3E');
  await expect(page.getByTestId('auth-error')).toHaveCount(0);
});

test('a hostile next parameter cannot redirect off-site', async ({ page }) => {
  const email = uniqueEmail();
  await page.goto('/signup?next=%2F%2Fevil.example');
  await page.getByTestId('email').fill(email);
  await page.getByTestId('password').fill(TEST_PASSWORD);
  await page.getByTestId('submit').click();
  await expect(page).toHaveURL(/\/dashboard$/);
});