import { defineConfig, loadEnv } from 'vite';
import path from 'node:path';

/**
 * `npm run test:live`: tests that call a real paid provider. They skip themselves unless
 * credentials are set, and they spend real money (a few cents). Never run in CI.
 *
 * Credentials may come from the shell or from `.env` / `.env.local` (both git-ignored).
 * Only DATAFORSEO_* keys are passed on to the tests.
 */
export default defineConfig(({ mode }) => {
  const fromFiles = Object.fromEntries(
    Object.entries(loadEnv(mode, process.cwd(), '')).filter(([key]) => key.startsWith('DATAFORSEO_'))
  );
  return {
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, 'src'),
        'cloudflare:workers': path.resolve(import.meta.dirname, 'tests/stubs/cloudflare-workers.ts'),
      },
    },
    test: { environment: 'node', include: ['tests/live/**/*.test.ts'], testTimeout: 120000, env: fromFiles },
  };
});
