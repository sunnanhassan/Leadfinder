---
inclusion: always
---
# Repo structure

```
.kiro/steering  .kiro/hooks  .kiro/specs  .kiro/settings
AGENTS.md  GEMINI.md  README.md  .env.example  .nvmrc  .npmrc
.github/workflows/  ci.yml  e2e.yml
src/
  middleware.ts                session, auth, security headers, CSP
  pages/                       marketing, dashboard, /api/v1/*, /api/mcp, /api/webhooks/*
  components/                  .astro by default, islands as .tsx
  styles/global.css            design tokens and component classes
  lib/
    brand.ts  providers/  crawler/  extractors/  credits/  billing/
    security/  supabase/  exports/  mcp/
supabase/  migrations/  rollbacks/  seed/
tests/     unit/  fixtures/  db-local/  e2e/
scripts/   check-bundle.mjs  seed-locations.mjs
```

## Where code goes
- Business logic lives in `src/lib/*`. Pages and API routes stay thin and call it.
- Provider code never leaks provider-specific shapes outside `src/lib/providers`.
- Crawler fetches go only through `src/lib/security/public-fetch.ts` (SSRF guard).
- Credit changes go only through `src/lib/credits`.
