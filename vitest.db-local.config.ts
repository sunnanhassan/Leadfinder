import { defineConfig } from 'vitest/config';
import path from 'node:path';

/** `npm run test:db-local`: tests against the local Supabase stack only (see production-db-guard). */
export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: {
    environment: 'node',
    include: ['tests/db-local/**/*.test.ts'],
    testTimeout: 30000,
    fileParallelism: false,
  },
});