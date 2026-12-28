---
inclusion: always
---
# Coding Guidelines

## 1. Think before coding
- List assumptions before non-trivial work. Ask when the request is ambiguous.
- Give short tradeoffs when several approaches exist. Say so if a simpler one exists.
- Name the affected layer: Astro page, React island, API route, middleware, `src/lib/*` service, Supabase migration or RLS, queue consumer, billing, Cloudflare config.
- Decide server vs client: default to zero-JS `.astro`; hydrate an island only for real interactivity.

## 2. Simplicity first
- No features, abstractions or config nobody asked for.
- Reuse before writing: `src/lib/*`, installed dependencies, platform features.
- Validate input with Zod at trust boundaries; don't hand-roll validation.
- Server secrets come from `getRuntimeEnv()` or `process.env`, never `import.meta.env`.

## 3. Surgical changes
- Touch only lines the task needs. No drive-by refactor, rename, reorder or reformat.
- Match existing style. Mention unrelated dead code; don't delete it.
- Remove only imports and variables your own change orphaned.
- Keep every existing `data-testid`.
- Never edit applied files in `supabase/migrations/`; add a new migration plus a rollback.

## 4. Goal-driven execution
- Turn the task into checkable goals; for multi-step work state a short plan.
- Verify before declaring done: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `node scripts/check-bundle.mjs`, and Playwright when UI flows change.

## 5. Trace before acting
- Read the real implementation of every function in the call chain; don't guess from names.
- Check all branches, not only the happy path.
- If the user corrects your understanding, acknowledge and re-trace.

## Anti-patterns
1. Adding a dependency when an installed one covers it.
2. Reading secrets via `import.meta.env` on the server.
3. Updating a credit balance directly instead of through the ledger functions.
4. Fetching a customer-supplied or crawled URL without the SSRF guard.
5. Rendering untrusted HTML without sanitizing.
6. Sharing in-flight promises across requests on Workers.
7. Trusting billing webhooks without signature verification, or processing an event twice.
8. Importing whole icon sets instead of tree-shaken icons.
