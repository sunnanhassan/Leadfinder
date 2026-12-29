// ESLint flat config. Security rules are errors. Style and hygiene rules are warnings,
// so `npm run lint` fails only on security violations.
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import astro from 'eslint-plugin-astro';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** Downgrade every enabled rule in the given config objects to "warn". */
function asWarnings(configs) {
  return [configs].flat().map((config) => {
    if (!config.rules) return config;
    const rules = Object.fromEntries(
      Object.entries(config.rules).map(([name, value]) => {
        const [severity, ...options] = Array.isArray(value) ? value : [value];
        const off = severity === 'off' || severity === 0;
        return [name, off ? value : options.length ? ['warn', ...options] : 'warn'];
      })
    );
    return { ...config, rules };
  });
}

export default defineConfig([
  globalIgnores([
    'dist/',
    '.astro/',
    '.wrangler/',
    'node_modules/',
    'test-results/',
    'playwright-report/',
    'graphify-out/',
    '.kiro/',
    'public/',
    'supabase/',
    'worker-configuration.d.ts',
  ]),
  {
    linterOptions: { reportUnusedDisableDirectives: 'warn' },
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
    settings: { react: { version: 'detect' } },
  },
  ...asWarnings(js.configs.recommended),
  ...asWarnings(tseslint.configs.recommended),
  ...asWarnings(astro.configs['flat/recommended']),
  ...asWarnings({ files: ['**/*.{jsx,tsx}'], ...react.configs.flat.recommended }),
  ...asWarnings({ files: ['**/*.{jsx,tsx}'], ...react.configs.flat['jsx-runtime'] }),
  ...asWarnings({ files: ['**/*.{js,jsx,ts,tsx}'], ...reactHooks.configs.flat.recommended }),
  { files: ['**/*.{jsx,tsx}'], rules: { 'react/prop-types': 'off' } },
  {
    // Security rules: errors.
    rules: {
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-script-url': 'error',
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^|/)supabase/service-client(\\.[cm]?[jt]s)?$',
              message: 'The service-role client bypasses RLS and is server-only. Import it only from the modules allowlisted in eslint.config.js.',
            },
          ],
        },
      ],
    },
  },
  {
    // The only modules allowed to use the service-role client.
    files: ['src/lib/providers/budget-port.ts', 'src/lib/jobs/runtime.ts', 'src/lib/crawler/runtime.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // Crawled hosts are fetched only through src/lib/security/public-fetch.ts (SSRF guard).
    files: ['src/lib/crawler/**'],
    rules: {
      'no-restricted-globals': [
        'error',
        {
          name: 'fetch',
          message: 'Use the SSRF-guarded fetch from src/lib/security/public-fetch.ts.',
        },
      ],
    },
  },
  {
    files: ['**/*.{jsx,tsx}'],
    plugins: { react },
    rules: {
      'react/no-danger': 'error',
      'react/no-danger-with-children': 'error',
      'react/jsx-no-script-url': 'error',
    },
  },
  {
    // Tests use `javascript:` URLs as attack payloads and assert they are rejected.
    files: ['tests/**'],
    rules: { 'no-script-url': 'off' },
  },
]);
