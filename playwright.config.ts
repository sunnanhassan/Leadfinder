import { defineConfig, devices } from '@playwright/test';

/** E2E: the `dev` project runs against `npm run dev` on port 4321. */
export default defineConfig({
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30000,
  reporter: 'list',
  use: { trace: 'on-first-retry', bypassCSP: false },
  projects: [
    {
      name: 'dev',
      testDir: './tests/e2e',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:4321' },
    },
  ],
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:4321',
    reuseExistingServer: !process.env.CI,
    timeout: 60000,
  },
});
