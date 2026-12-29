# Implementation Plan: Safe Crawler and Domain Cache

## Overview

Implementation language: TypeScript (ESM, Cloudflare Workers compatible, no Node-only APIs in `src/lib`). Order: foundations, SSRF-guarded `publicFetch`, crawler pieces, SQL cache with lease, cached service, crawl CLI, final checks. Property tests use `fast-check` with at least 100 runs and are optional. Example, db-local and smoke tests are part of the required tasks. Each task ends with the project checks: `npm run lint`, `npm run typecheck`, `npm test`, plus `npm run test:db-local` for SQL work.

## Tasks

- [x] 1. Foundations
  - [x] 1.1 Add dependencies
    - Add `robots-parser` (dependency) and `fast-check`, `tsx` (devDependencies) with `npm install`; commit the lockfile change through npm only.
    - _Requirements: 4.3, 12.5_
  - [x] 1.2 Add bot identity constants
    - Add `botInfoUrl` to `BRAND` in `src/lib/brand.ts` and create `src/lib/crawler/user-agent.ts` exporting `USER_AGENT` as `LeadFinderBot/1.0 (+<url>)` built from `BRAND`.
    - Add a unit test that the string contains the product name and an `https://` contact URL.
    - _Requirements: 4.1, 3.4_
  - [x] 1.3 Add lint guards
    - In `eslint.config.js` add an error-level `no-restricted-globals` rule banning `fetch` for `src/lib/crawler/**`, and allowlist `src/lib/crawler/runtime.ts` for the service-client import.
    - Add a smoke test (or documented ESLint run on a temp fixture) proving a direct `fetch(` in `src/lib/crawler` fails lint.
    - _Requirements: 12.4, 10.6, 1.1_
  - [x] 1.4 Add no-network guard for unit tests
    - Add a Vitest setup file that makes global `fetch` throw during unit tests unless a test injects its own, and register it in the unit Vitest config.
    - _Requirements: 12.5_

- [x] 2. Address classification and resolver
  - [x] 2.1 Implement `src/lib/security/ip.ts`
    - `isBlockedAddress` (IPv4, IPv6, IPv4-mapped IPv6, fail closed on unparseable) and `parseHostLiteral`, covering every range listed in the design.
    - Add example tests for known addresses including `169.254.169.254`, `::1`, `fd00::1`, `::ffff:10.0.0.1`.
    - _Requirements: 1.4, 1.8_
  - [x] 2.2 Write property test for blocked address classification
    - **Property 2: Blocked address classification**
    - **Validates: Requirements 1.4**
  - [x] 2.3 Write property test for IPv4-mapped equivalence
    - **Property 3: IPv4-mapped equivalence**
    - **Validates: Requirements 1.8**
  - [x] 2.4 Implement `src/lib/security/resolver.ts`
    - `Resolver` interface and `createDohResolver` using Cloudflare DoH (A and AAAA, 3 s timeout, injected `dohFetch`), Zod-parsed responses.
    - Example tests with canned DoH JSON: success, NXDOMAIN, malformed body, timeout.
    - _Requirements: 1.5, 1.7_

- [x] 3. Guarded fetch
  - [x] 3.1 Implement `src/lib/security/public-fetch.ts`
    - Scheme gate, Google-host block, IP literal check, resolver check, manual redirects (max 3, loop detection, per-hop re-check), 8 s timeout, streamed 512 KiB body cap with `truncated`, content-type allowlist, `User-Agent` header, no cookies. Export `PublicFetchError` with stable codes. Add `// shortcut:` comment for the DNS rebinding gap.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 2.1, 2.2, 2.3, 2.4, 2.5, 3.1, 3.2, 3.3, 3.4, 3.5, 12.1, 12.2_
  - [x] 3.2 Write property test for scheme gate
    - **Property 1: Scheme gate**
    - **Validates: Requirements 1.2, 1.3**
  - [x] 3.3 Write property test for resolver result gate
    - **Property 4: Resolver result gate**
    - **Validates: Requirements 1.6, 1.7**
  - [x] 3.4 Write property test for redirect chain safety
    - **Property 5: Redirect chain safety**
    - **Validates: Requirements 2.2, 2.3**
  - [x] 3.5 Write property test for redirect hop limit
    - **Property 6: Redirect hop limit**
    - **Validates: Requirements 2.4**
  - [x] 3.6 Write property test for body cap
    - **Property 7: Body cap**
    - **Validates: Requirements 3.2**
  - [x] 3.7 Write property test for content type allowlist
    - **Property 8: Content type allowlist**
    - **Validates: Requirements 3.3**
  - [x] 3.8 Write property test for Google hosts never fetched
    - **Property 17: Google hosts never fetched**
    - **Validates: Requirements 12.1**
  - [x] 3.9 Write example tests for `publicFetch`
    - Call order (resolve before fetch), `redirect: 'manual'`, redirect loop A to B to A, redirect to `http://169.254.169.254/`, timeout with fake timers, `User-Agent` present and no `Cookie` header, success result shape.
    - _Requirements: 1.5, 2.1, 2.5, 3.1, 3.4, 3.5, 12.2_

- [x] 4. Checkpoint: guarded fetch
  - Run lint, typecheck and unit tests. Ensure all tests pass, ask the user if questions arise.

- [x] 5. Crawler modules
  - [x] 5.1 Implement `src/lib/crawler/domain.ts`
    - `normalizeDomain` (lower-case, strip scheme, path, port, leading `www.`, validate host with Zod).
    - _Requirements: 8.6_
  - [x] 5.2 Write property test for domain normalization
    - **Property 15: Domain normalization**
    - **Validates: Requirements 8.6**
  - [x] 5.3 Implement `src/lib/crawler/robots.ts`
    - `loadRobots` using `robots-parser` with status policy: 2xx parse, 4xx allow all, 5xx or fetch failure disallow all; `crawlDelayMs` rule (greater than 1 s and at most 10 s, else 1 s).
    - Add fixtures in `tests/fixtures/crawler/` and example tests for 200, 404, 500, network failure, UA-specific groups.
    - _Requirements: 4.2, 4.3, 4.4, 4.5, 5.4_
  - [x] 5.4 Implement `src/lib/crawler/rate-limit.ts`
    - `createRateLimiter(now, sleep)` with a per-instance map; no module-scope shared state. Add `// shortcut:` comment for per-isolate scope.
    - _Requirements: 5.3_
  - [x] 5.5 Write property test for request spacing
    - **Property 11: Request spacing**
    - **Validates: Requirements 5.3, 5.4**
  - [x] 5.6 Implement `src/lib/crawler/pages.ts`
    - `normalizeUrl`, `extractLinks` (bounded, `href` only), `selectPages` with the home first, contact/about/team preference, same-host, dedupe, robots filter, max 5.
    - _Requirements: 5.1, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6_
  - [x] 5.7 Write property test for page selection invariants
    - **Property 10: Page selection invariants**
    - **Validates: Requirements 5.1, 6.1, 6.2, 6.3, 6.4, 6.6**
  - [x] 5.8 Implement `src/lib/crawler/crawl-site.ts`
    - Orchestrate https then http fallback, robots, page selection, sequential rate-limited fetch, 1 MiB body budget, per-page failure records without bodies, status derivation. Log only domain, status and counts.
    - _Requirements: 1.1, 4.2, 4.6, 5.1, 5.2, 5.5, 7.1, 7.2, 7.3, 7.4, 12.3_
  - [x] 5.9 Write property test for robots compliance
    - **Property 9: Robots compliance**
    - **Validates: Requirements 4.3, 6.5**
  - [x] 5.10 Write property test for body budget
    - **Property 12: Body budget**
    - **Validates: Requirements 5.5**
  - [x] 5.11 Write property test for status derivation and partial failure
    - **Property 13: Status derivation and partial failure**
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.4**
  - [x] 5.12 Write example tests for `crawlSite`
    - Fixture site happy path, robots blocks everything (status `blocked`), one page times out, 5-page cap, sequential fetch (max 1 in flight), console spy shows no bodies or contact data logged.
    - _Requirements: 4.6, 5.1, 5.2, 7.1, 12.3_

- [x] 6. Checkpoint: crawler
  - Run lint, typecheck and unit tests. Ensure all tests pass, ask the user if questions arise.

- [x] 7. Cache database
  - [x] 7.1 Add migration and rollback
    - New timestamped `supabase/migrations/<timestamp>_domain_crawls.sql` and `supabase/rollbacks/<timestamp>_domain_crawls.down.sql`: table, RLS enabled with no policies, revokes, `crawl_claim` and `crawl_store` as `security definer` with `set search_path = ''`, grants to `service_role` only.
    - _Requirements: 8.1, 8.4, 8.5, 9.1, 9.2, 9.3, 9.4, 9.5_
  - [x] 7.2 Write db-local tests
    - Anon and authenticated denied on table and functions; parallel `crawl_claim` calls yield exactly one token; active lease blocks others; expired lease reclaimable; `crawl_store` releases lease and a repeat with the same token is a no-op; wrong token rejected; expiry values set from the passed TTL.
    - _Requirements: 8.1, 8.4, 8.5, 9.1, 9.2, 9.3, 9.4, 9.5_

- [x] 8. Cached crawl service
  - [x] 8.1 Implement `src/lib/crawler/store.ts`
    - `DomainCacheStore` interface, `ttlFor` (30 days ok, 3 days otherwise), `createInMemoryStore` with the same lease semantics as SQL.
    - _Requirements: 8.2, 8.3, 9.1, 9.2, 9.4, 9.5_
  - [x] 8.2 Write property test for TTL
    - **Property 14: TTL**
    - **Validates: Requirements 8.2, 8.3**
  - [x] 8.3 Implement `src/lib/crawler/supabase-store.ts` and `src/lib/crawler/runtime.ts`
    - Supabase-backed store using `rpc` and `select`; `runtime.ts` builds `getCrawlService()` from `getServiceClient`, the DoH resolver and the real clock. Add a db-local test for the store round trip.
    - _Requirements: 8.1, 10.6_
  - [x] 8.4 Implement `src/lib/crawler/service.ts`
    - `ensureCrawled`: normalize, cache hit, claim, crawl, store; 20 s wait with 1 s poll then `pending`; unexpected error stores an `error` entry.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5_
  - [x] 8.5 Write property test for cache hit
    - **Property 16: Cache hit makes no outbound request**
    - **Validates: Requirements 10.1**
  - [x] 8.6 Write example tests for `ensureCrawled`
    - Miss then crawl then store; second customer gets a hit with no fetch; waiter receives the holder's result using a fake clock; 20 s wait ends in `pending` with no fetch; thrown crawler stores an `error` entry and releases the lease.
    - _Requirements: 10.2, 10.3, 10.4, 10.5_

- [x] 9. Crawl command
  - [x] 9.1 Add `scripts/crawl.ts` and `npm run crawl`
    - Add `"crawl": "tsx scripts/crawl.ts"`. Script reads `PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from `process.env`, calls `ensureCrawled`, prints the JSON from a pure exported `summarize()` (domain, outcome, status, page count, cache hit flag, expiry; never bodies or keys). No argument prints usage and exits 1.
    - _Requirements: 11.1, 11.3, 11.4_
  - [x] 9.2 Write tests for the CLI
    - Unit tests for `summarize()` (allowed keys only) and the missing-argument path; integration run (documented command) shows `hit: false` then `hit: true` against local Supabase.
    - _Requirements: 11.1, 11.2, 11.3, 11.4_

- [-] 10. Final checkpoint
  - Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:db-local`, `npm run build`, `node scripts/check-bundle.mjs`. Update README and steering notes for crawler limits and cache TTL, then commit with `feat(crawler): add guarded fetch, crawler and domain cache`. Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked `*` are optional property tests; skipping them leaves example, db-local and smoke coverage.
- This feature touches danger zones: `src/lib/security/*`, `src/lib/crawler/*`, `supabase/migrations/*`. No existing migration is edited.
- Task 9 (extractors) will call `ensureCrawled` and parse cached snapshots; pipeline wiring is deliberately deferred to that task.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.4", "2.1", "2.4", "5.1", "5.4", "7.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "3.1", "5.2", "5.5", "7.2"] },
    { "id": 3, "tasks": ["3.2", "3.3", "3.4", "3.5", "3.6", "3.7", "3.8", "3.9", "5.3"] },
    { "id": 4, "tasks": ["4", "5.6"] },
    { "id": 5, "tasks": ["5.7", "5.8"] },
    { "id": 6, "tasks": ["5.9", "5.10", "5.11", "5.12", "8.1"] },
    { "id": 7, "tasks": ["6", "8.2", "8.3", "8.4"] },
    { "id": 8, "tasks": ["8.5", "8.6", "9.1"] },
    { "id": 9, "tasks": ["9.2"] },
    { "id": 10, "tasks": ["10"] }
  ]
}
```
