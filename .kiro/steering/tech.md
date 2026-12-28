---
inclusion: always
---
# Tech stack

- **Framework:** Astro 5, `output: 'server'`, Cloudflare adapter. Zero-JS `.astro` by default; React islands (`.tsx`) only for real interactivity.
- **Styling:** Tailwind CSS v4, CSS-first (`@import "tailwindcss";` and `@theme` in `src/styles/global.css`). No `tailwind.config.js`.
- **Data:** Supabase (Postgres, Auth, RLS) through `@supabase/ssr`. Migrations in `supabase/migrations`, rollbacks in `supabase/rollbacks`.
- **Runtime:** Cloudflare Workers, Queues (search and enrich jobs), R2 (CSV exports, 7-day expiry).
- **Validation:** Zod at every trust boundary (HTTP input, provider responses, queue messages, webhooks).
- **Billing:** Creem (merchant of record). Paddle or Stripe only if the user says so.
- **Maps data:** licensed provider (DataForSEO) behind `Provider` in `src/lib/providers`, plus a fixture-backed fake for dev and tests.
- **Phone heuristic:** `libphonenumber-js`.
- **Tests:** Vitest (unit, db-local), Playwright (E2E).
- **Node:** version in `.nvmrc`.

## Commands
- `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`
- `node scripts/check-bundle.mjs` (no secrets in client or server bundle)
- `npx playwright test --project=dev`
