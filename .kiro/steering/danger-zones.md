---
inclusion: always
---
# Danger Zones

High blast radius. Change only when the task needs it, explain the risk, and verify.

## Files
- `src/middleware.ts`: session, auth, security headers, CSP on every request.
- `src/lib/supabase/*`: server and service clients. The service client bypasses RLS; never expose it to the browser.
- `src/lib/security/*`: URL rules, sanitizer, SSRF-guarded fetch, rate limiting.
- `src/lib/credits/*`: the credit ledger. Money-like. Reserve, charge and refund must stay atomic and idempotent.
- `src/lib/billing/*` and the billing webhook route: signature check, idempotency, plan state.
- `src/lib/crawler/*`: SSRF guard, robots.txt, size and time caps, rate limits.
- `src/lib/providers/*`: provider keys, spend cap, response parsing.
- `supabase/migrations/*`: once applied, never edit. Add a new migration and a rollback.
- `wrangler.toml`, `astro.config.mjs`: adapter, bindings, public vars. Breaks deploy.
- `.github/workflows/*`: CI.
- `tests/setup/production-db-guard.ts`: blocks tests against production. Never weaken.

## Patterns
- RLS on every table. SECURITY DEFINER functions need `set search_path = ''`.
- Credit changes only through `src/lib/credits` and its SQL functions, with an idempotency key.
- Crawler fetches only through the guarded fetch.
- Secrets only in Worker secrets and env, never in code, logs or bundles.

## Never edit / never run
- Generated: `dist/`, `.astro/`, `.wrangler/`, `node_modules/`, `graphify-out/` (regenerate).
- `.env`, `.env.local`.
