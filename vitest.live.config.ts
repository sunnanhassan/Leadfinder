import { defineConfig } from 'vitest/config';
import path from 'node:path';

/**
 * `npm run test:live`: tests that call a real paid provider. They skip themselves unless
 * credentials are set, and they spend real money (a few cents). Never run in CI.
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      'cloudflare:workers': path.resolve(import.meta.dirname, 'tests/stubs/cloudflare-workers.ts'),
    },
  },
  test: { environment: 'node', include: ['tests/live/**/*.test.ts'], testTimeout: 120000 },
});