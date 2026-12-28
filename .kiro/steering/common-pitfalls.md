---
inclusion: always
---
# Common Pitfalls

## Cloudflare Workers runtime
- Read secrets with `getRuntimeEnv()` (`cloudflare:workers`) or `process.env`. `import.meta.env` inlines values into the bundle.
- Don't keep request-bound promises or I/O objects in module scope; Workers reject cross-request reuse.
- No Node-only APIs (`fs`, `child_process`) in server code.
- Queue consumers can be retried: every handler must be idempotent.

## Supabase
- RLS enabled on every table. Test as `anon` and `authenticated`, not only service role.
- Policies must not query the same table recursively (42P17); use SECURITY DEFINER helpers.
- SECURITY DEFINER functions: `set search_path = ''` and fully qualified names.
- Use the service client only on the server, only where needed.

## Astro
- Default to `.astro` server components; React islands only for interactivity.
- Pick the lightest `client:*` directive that works.
- Avoid fetch waterfalls: run independent queries with `Promise.all`.

## Providers and crawler
- Provider responses drift. Parse with Zod, keep recorded fixtures, fail loudly on unknown shapes.
- Never log full API keys, provider keys or customer lead data.
- Every outbound crawl request goes through the SSRF-guarded fetch. Re-check the IP after every redirect.

## Security
- Zod `https://` check on every external URL.
- Sanitize user HTML/markdown before render.
- Escape CSV cells that start with `=`, `+`, `-`, `@`.
- Webhooks: verify signature on the raw body first, then dedupe by event id.
- Rate limits on search, enrich and API-key routes.

## UI
- Follow `design-language.md`: dark default, white primary buttons, orange accent only for badges and callouts, no drop shadows, inputs have 0px radius.
- Keep existing `data-testid` attributes.

## Tests
- Never run tests against production data. The production DB guard must stay in place.
