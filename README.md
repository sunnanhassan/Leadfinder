# LeadFinder (working name)

Paid SaaS for local business leads. Enter a niche and a city, get businesses with website, emails, socials, website score, owner name (when found) and a likely phone type. Export CSV, use the REST API, or connect an MCP client.

## Status

- Task 1: steering, hooks, workspace directives. Done.
- Task 2: Astro shell, design tokens, CI. Done.
- Task 3: Supabase schema + RLS, email and Google sign-in, protected routes. Done (Google needs OAuth credentials, see below).
- Next: Task 4 (credit ledger functions).

## Run it locally

Requires Node 24 and Docker.

```bash
npm install
npm run db:start           # local Supabase (API 54421, DB 54422, Studio 54423)
npm run db:env -- --write  # writes .env.local with the local URL and anon key (gitignored)
npm run dev                # http://localhost:4321
```

Tests:

```bash
npm test                   # unit tests
npm run test:db-local      # RLS and ledger tests, local database only (guarded)
npm run test:e2e           # Playwright (needs the local stack and .env.local)
npm run lint && npm run typecheck && npm run build && npm run check:bundle
```

Ports are non-default (544xx) so this stack can run next to another local Supabase project.

## Google sign-in

The button is wired (`/api/auth/google`, `/auth/callback`). To enable it locally, create a Google OAuth client, set its redirect URI to `http://127.0.0.1:54421/auth/v1/callback`, and enable the `google` provider in `supabase/config.jsonc` with the client id and secret read from environment variables (never commit them).

## Where things are

- `AGENTS.md`: workspace rules for AI agents.
- `.kiro/steering/`: product, tech, structure, compliance, credits, design language.
- `.kiro/hooks/`: think-before-coding, ponytail, surgical-changes-guard, caveman-graphify, credit-ledger-guard, crawler-safety-guard.
- `supabase/migrations/` and `supabase/rollbacks/`: schema and its rollbacks.

## Rules in one line

Licensed Maps provider only, our own crawler for public business websites, credit ledger with reserve/charge/refund, our own brand.
