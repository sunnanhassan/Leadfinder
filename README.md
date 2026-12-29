# LeadFinder (working name)

Paid SaaS for local business leads. Enter a niche and a city, get businesses with website, emails, socials, website score, owner name (when found) and a likely phone type. Export CSV, use the REST API, or connect an MCP client.

## Status

- Task 1: steering, hooks, workspace directives. Done.
- Task 2: Astro shell, design tokens, CI. Done.
- Task 3: Supabase schema + RLS, email and Google sign-in, protected routes. Done (Google needs OAuth credentials, see below).
- Task 4: credit reserve, settle and expiry functions with tests. Done.
- Task 5: US and Canada locations, category list, lookup APIs and the search pickers. Done.
- Task 6 (part 1): provider interface, fake provider, DataForSEO adapter (not yet verified on a live account), daily spend cap. Done.
- Task 7: search jobs: start, queue, provider, store, charge and refund, status API. Done (runs inline until a real Cloudflare Queue is bound).
- Task 11 (early slice): the Search page works end to end: form, progress, results table, history. Emails, owner and phone type columns arrive with Tasks 8 to 10.
- Next: Task 8 (safe crawler). Still open from Task 6: run `npm run test:live` once with real DataForSEO credentials, and get the provider's resale terms in writing.

## Run it locally

Requires Node 24 and Docker.

```bash
npm install
npm run db:start           # local Supabase (API 54421, DB 54422, Studio 54423)
npm run db:reset           # first time: applies migrations and seeds locations
npm run db:env -- --write  # writes .env.local (URL, anon key) and .dev.vars (service key for the dev server), both gitignored
npm run dev                # http://localhost:4321
```

Tests:

```bash
npm test                   # unit tests
npm run test:db-local      # RLS and ledger tests, local database only (guarded)
npm run test:e2e           # Playwright (needs the local stack and .env.local)
npm run test:live          # one real DataForSEO call (spends cents; skips without credentials; reads DATAFORSEO_LOGIN/PASSWORD from the shell or .env)
npm run lint && npm run typecheck && npm run build && npm run check:bundle
```

Ports are non-default (544xx) so this stack can run next to another local Supabase project.

## Google sign-in

The button is hidden by default, because Supabase has no Google provider until you set one up. To turn it on locally:

1. In Google Cloud Console create an OAuth client (type: Web application). Add the redirect URI `http://127.0.0.1:54421/auth/v1/callback`.
2. In `supabase/config.jsonc`, under `auth.external`, add a `google` block with `enabled: true` and read the client id and secret from environment variables (`"client_id": "env(GOOGLE_CLIENT_ID)"`, `"secret": "env(GOOGLE_CLIENT_SECRET)"`). Never commit the values.
3. Export those two variables in the shell that runs `npm run db:start`, then restart the stack (`npm run db:stop`, `npm run db:start`).
4. Set `PUBLIC_GOOGLE_AUTH_ENABLED=true` (in `.env.local`) and restart the dev server.

The endpoints already exist: `/api/auth/google` and `/auth/callback`.

## Where things are

- `AGENTS.md`: workspace rules for AI agents.
- `.kiro/steering/`: product, tech, structure, compliance, credits, design language.
- `.kiro/hooks/`: think-before-coding, ponytail, surgical-changes-guard, caveman-graphify, credit-ledger-guard, crawler-safety-guard.
- `supabase/migrations/` and `supabase/rollbacks/`: schema and its rollbacks.

## Crawler and domain cache

- Limits: 5 pages per site, 512 KiB per page, 1 MiB total, 8 s timeout, 1 s delay per host. Obeys `robots.txt`. All fetches go through `src/lib/security/public-fetch.ts`.
- Cache: one row per domain in `domain_crawls`. TTL is 30 days for `ok`, 3 days for any other status. A lease prevents duplicate crawls.
- Try it against local Supabase: `npm run crawl -- example.com` (needs `PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`). First run prints `hit: false`, second `hit: true`.

## Data attribution

Location data comes from [GeoNames](https://www.geonames.org), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Regenerate the seed with 
ode scripts/seed-locations.mjs (writes supabase/seeds/locations.sql). Show this credit on the public site (Task 17).

## Rules in one line

Licensed Maps provider only, our own crawler for public business websites, credit ledger with reserve/charge/refund, our own brand.
