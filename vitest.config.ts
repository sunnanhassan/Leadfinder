import { defineConfig } from 'vitest/config';
import path from 'node:path';

/** Default unit tier: `npm test`. Never connects to a live database. */
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      'cloudflare:workers': path.resolve(import.meta.dirname, 'tests/stubs/cloudflare-workers.ts'),
    },
  },
  test: {
    environment: 'node',
    testTimeout: 20000,
    setupFiles: ['tests/setup/no-network.ts'],
    include: ['tests/unit/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/e2e/**', 'tests/db-local/**'],
  },
});
