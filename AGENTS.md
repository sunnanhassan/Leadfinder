# LeadFinder: Workspace Directives & Engineering Standards

Working name: LeadFinder (final name pending, see `src/lib/brand.ts`). A paid SaaS for local business leads: niche + city in, enriched businesses out (website, emails, socials, website score, owner name when found, likely phone type). Built with **Astro 7 (SSR + islands)**, **Supabase (Postgres + Auth + RLS)**, **Tailwind CSS v4** and **Cloudflare Workers, Queues and R2**.

All agents working in this project MUST follow these rules in every turn. Detailed rules live in `.kiro/steering/*.md`.

---

## 1. Always-active disciplines and skills

- **`spec-driven-development`**: requirements, design, tasks, user approval, execution, verification. Specs live in `.kiro/specs/<feature>/`. No unapproved architecture changes.
- **`astro`**: `output: 'server'`. Zero-JS `.astro` components by default. React islands (`.tsx`) only for interactivity. Session and auth in `src/middleware.ts` via `@supabase/ssr` and `Astro.locals`.
- **`supabase` and `supabase-postgres-best-practices`**: RLS on every table. SECURITY DEFINER functions use `set search_path = ''`. Migrations plus rollbacks. Credit balance changes only through ledger functions with idempotency keys.
- **`tailwind-4-docs`**: CSS-first Tailwind v4 (`@import "tailwindcss";`, `@theme`). No `tailwind.config.js`. Follow `.kiro/steering/design-language.md`.
- **`workers-best-practices`**: no module-scope request promises, secrets via `getRuntimeEnv()`, idempotent queue consumers.
- **`playwright-best-practices`**: E2E for login, search to results, CSV export, credit reserve and refund display, plan checkout (sandbox), API key use.
- **`web-design-guidelines`**: review UI for accessibility and consistency before finishing a UI task.

## 2. Security and compliance

- Zod at every trust boundary. `https://` only for external URLs.
- Crawler fetches only through the SSRF-guarded fetch. Obey `robots.txt`.
- No Google Maps or Search scraping, no cookie replay of other products, no CAPTCHA bypass. See `data-sources-and-compliance.md`.
- Billing webhooks: verify the signature on the raw body, then dedupe by event id.
- API keys hashed. Never log keys or lead data.
- Never copy another product's name, logo, copy, screenshots or private endpoints.

## 3. Git rule

- Remote: chosen by the user for this project (not set yet; ask).
- After a task is complete and checks pass (`npm run lint`, `npm run typecheck`, `npm test`, `npm run build`), commit with Conventional Commits, staging files by name. Push to `origin main` once a remote exists.
