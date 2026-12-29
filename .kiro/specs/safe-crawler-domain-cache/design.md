# Design Document

## Overview

This feature adds two things: a guarded outbound fetch (`publicFetch`) with a polite site crawler on top of it, and a global, domain-keyed cache of crawl results. The crawler stores bounded page snapshots. Task 9 extractors will parse those snapshots, so a cache hit saves both crawl time and extraction input fetches.

Key decisions:

- **One guarded fetch.** `src/lib/security/public-fetch.ts` is the only place that calls the platform `fetch` for crawled hosts. An ESLint rule bans the global `fetch` inside `src/lib/crawler/**` (Requirement 12.4).
- **Hostname checks use DNS-over-HTTPS.** Workers have no `node:dns`. The `Resolver` calls Cloudflare DoH for A and AAAA records and is injectable for tests.
- **Redirects are manual.** Each hop is validated again before it is fetched. Maximum 3 hops.
- **Cache lives in Postgres**, table `domain_crawls`, service-role access only. Single-flight is a lease row claimed with one atomic SQL statement that returns a lease token.
- **Stores are ports.** `ensureCrawled` depends on a `DomainCacheStore` interface, so unit tests use an in-memory store and db-local tests use the SQL implementation.
- **robots.txt** is parsed with the `robots-parser` package. Our code decides the status-code policy (4xx allow, 5xx or failure disallow).
- **Rate limiting is per isolate and in memory.** Because a Crawl_Lease serializes crawls per domain, in-memory spacing is enough for politeness. Limit: cross-isolate spacing between two different customers' crawls of one host is not enforced beyond the lease and the 3-day to 30-day cache. `// shortcut: per-isolate limiter, move to a Durable Object if one host sees heavy traffic.`
- **DNS rebinding gap.** The guard checks the addresses returned by DoH, then Workers `fetch` resolves the name again. Workers cannot connect to private ranges on the platform, so the residual risk is small. This is recorded in a `// shortcut:` comment.
- **New dependencies.** `robots-parser` (runtime), `fast-check` (dev, property tests), `tsx` (dev, runs the crawl CLI).

## Architecture

```mermaid
flowchart TD
  CLI[scripts/crawl.ts] --> SVC
  Task9[Task 9 enrichment, later] --> SVC
  SVC[ensureCrawled] --> ST[(DomainCacheStore)]
  ST --> PG[(domain_crawls + crawl_claim / crawl_store)]
  SVC -->|miss| CR[crawlSite]
  CR --> RB[robots policy]
  CR --> PS[selectPages]
  CR --> RL[rate limiter]
  CR --> PF[publicFetch]
  RB --> PF
  PF --> RS[Resolver DoH]
  PF --> NET[(public web)]
```

Sequence for a cache miss:

```mermaid
sequenceDiagram
  participant S as ensureCrawled
  participant D as DomainCacheStore
  participant C as crawlSite
  participant F as publicFetch
  S->>D: get(domain)
  D-->>S: none or expired
  S->>D: claim(domain, lease 120s)
  D-->>S: token
  S->>C: crawl(domain)
  C->>F: GET /robots.txt
  C->>F: GET page 1..5 (sequential, spaced)
  C-->>S: CrawlResult
  S->>D: store(domain, token, result)
```

## Components and Interfaces

All modules are TypeScript, ESM, no Node-only APIs.

### `src/lib/security/ip.ts`
```ts
export function isBlockedAddress(ip: string): boolean; // v4, v6, v4-mapped v6; unparseable => true
export function parseHostLiteral(host: string): { kind: 'ipv4' | 'ipv6' | 'name'; value: string };
```
Blocked ranges: `0.0.0.0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16` (includes `169.254.169.254`), `172.16/12`, `192.0.0/24`, `192.168/16`, `198.18/15`, `224/4`, `240/4`, `::`, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8`, and `::ffff:a.b.c.d` judged by `a.b.c.d`. Unparseable input is blocked (fail closed).

### `src/lib/security/resolver.ts`
```ts
export interface Resolver { resolve(host: string): Promise<string[]> }
export function createDohResolver(dohFetch?: typeof fetch): Resolver; // Cloudflare DoH, A + AAAA, 3s timeout
```
`dohFetch` goes only to the fixed DoH endpoint and is the one allowed non-guarded call; it is excluded from the crawler lint ban because it lives in `src/lib/security`.

### `src/lib/security/public-fetch.ts`
```ts
export interface PublicFetchOptions {
  resolver?: Resolver;            // default: DoH resolver
  fetchImpl?: typeof fetch;       // default: platform fetch (tests inject)
  timeoutMs?: number;             // default 8000
  maxBytes?: number;              // default 524288
  maxRedirects?: number;          // default 3
  userAgent?: string;             // default from brand.ts
}
export interface PublicFetchResult {
  finalUrl: string; status: number; contentType: string;
  body: string; truncated: boolean;
}
export class PublicFetchError extends Error {
  code: 'bad_scheme' | 'blocked_address' | 'resolve_failed' | 'too_many_redirects'
      | 'redirect_loop' | 'timeout' | 'unsupported_content_type' | 'google_host' | 'network';
}
export function publicFetch(url: string, opts?: PublicFetchOptions): Promise<PublicFetchResult>;
```
Algorithm per hop: parse with `URL` and Zod, check scheme, reject Google Maps/Search hosts, check IP literal, otherwise resolve and reject if any address is blocked or the list is empty, then `fetch(url, { redirect: 'manual', headers: { 'User-Agent': ua, Accept: 'text/html,text/plain' }, signal })`. No cookies are sent or stored (`credentials` omitted, no `Cookie` header). On 301/302/303/307/308 take `Location`, resolve it against the current URL, track visited URLs, and loop. Read the body as a stream up to `maxBytes` and cancel the stream after that. Content types outside `text/html`, `application/xhtml+xml`, `text/plain` return `unsupported_content_type` and no body. Robots files use the same function (their content type is `text/plain`).

### `src/lib/crawler/user-agent.ts`
`export const USER_AGENT` is `LeadFinderBot/1.0 (+<contact url>)`, built from `BRAND.name` and a new `BRAND.botInfoUrl` constant added to `src/lib/brand.ts`.

### `src/lib/crawler/robots.ts`
```ts
export type RobotsPolicy = { isAllowed(url: string): boolean; crawlDelayMs: number };
export function loadRobots(origin: string, fetch: GuardedFetch): Promise<RobotsPolicy>;
```
Status policy: 2xx parse with `robots-parser`; 4xx allow all; 5xx or `PublicFetchError` disallow all. `crawlDelayMs` is the declared `Crawl-delay` converted to milliseconds when it is greater than 1 and at most 10 seconds, otherwise 1000.

### `src/lib/crawler/rate-limit.ts`
```ts
export function createRateLimiter(now: () => number, sleep: (ms: number) => Promise<void>): {
  wait(host: string, minDelayMs: number): Promise<void>;
};
```
Remembers the last request time per host in a `Map` created per call to `createRateLimiter` (never at module scope with shared promises, per the Workers rule).

### `src/lib/crawler/pages.ts`
```ts
export function normalizeUrl(u: string): string;           // drop fragment, trailing slash, lower-case host
export function extractLinks(html: string, baseUrl: string): string[]; // href values only, resolved
export function selectPages(home: string, links: string[], robots: RobotsPolicy, max = 5): string[];
```
Order: home page, then links whose path matches `contact|about|team|staff|people|our-story`, then the remaining same-host links in document order. Link extraction is a bounded regex over `href="..."`; no HTML is rendered or executed.

### `src/lib/crawler/crawl-site.ts`
```ts
export interface PageSnapshot { url: string; status: number; contentType: string; body: string; truncated: boolean }
export interface CrawlResult {
  status: 'ok' | 'blocked' | 'error';
  pages: PageSnapshot[];
  failures: { url: string; code: string }[];
  fetchedAt: string;
}
export function crawlSite(domain: string, deps: CrawlDeps): Promise<CrawlResult>;
```
Flow: tries `https://<domain>/` first and falls back to `http://<domain>/` if the first attempt fails at network level. Loads robots. If the home page is disallowed, returns `blocked`. Fetches the home page, selects up to 5 pages, fetches the others sequentially with the rate limiter, trims bodies so the combined size stays within 1 MiB, records per-page failures without bodies. Status: `ok` if any page succeeded, `blocked` if robots disallowed every candidate, otherwise `error`.

### `src/lib/crawler/domain.ts`
`normalizeDomain(input: string): string` lower-cases, strips scheme, path, port and a leading `www.`, and rejects anything that is not a valid host name (Zod).

### `src/lib/crawler/store.ts`
```ts
export interface CachedCrawl { status: 'ok' | 'blocked' | 'error'; result: CrawlResult; fetchedAt: string; expiresAt: string }
export interface DomainCacheStore {
  get(domain: string): Promise<CachedCrawl | null>;               // only unexpired, non-crawling rows
  claim(domain: string, leaseSeconds: number): Promise<string | null>; // lease token or null
  store(domain: string, token: string, result: CrawlResult): Promise<boolean>;
}
export function createInMemoryStore(now: () => number): DomainCacheStore; // tests, same semantics as SQL
export function ttlFor(status: CrawlResult['status']): number;           // ms: ok 30d, others 3d
```

### `src/lib/crawler/supabase-store.ts` and `src/lib/crawler/runtime.ts`
`supabase-store.ts` implements `DomainCacheStore` on an injected Supabase client (`rpc('crawl_claim')`, `rpc('crawl_store')`, `select` on `domain_crawls`). `runtime.ts` is the only crawler module that imports `getServiceClient` and is added to the ESLint allowlist next to `src/lib/jobs/runtime.ts`. It exports `getCrawlService()` which wires real store, resolver and clock.

### `src/lib/crawler/service.ts`
```ts
export type EnsureOutcome =
  | { kind: 'hit'; cached: CachedCrawl }
  | { kind: 'crawled'; cached: CachedCrawl }
  | { kind: 'pending' };
export function ensureCrawled(rawDomain: string, deps: ServiceDeps): Promise<EnsureOutcome>;
```
Flow: normalize, `get`. Hit returns with no outbound call. Miss: `claim` (lease 120 s). Token granted: run `crawlSite`, `store`, return `crawled`; an unexpected throw stores an `error` entry and returns it. No token: poll `get` every 1 s up to 20 s, then return `pending`.

### `scripts/crawl.ts`
Run with `tsx scripts/crawl.ts <domain>`; `npm run crawl -- <domain>`. It builds its own Supabase client from `process.env` (`PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, supplied the same way as `scripts/local-env.mjs` output), because Astro's `import.meta.env` is unavailable outside Vite. It prints `{ domain, outcome, status, pages, expiresAt }` built by a pure `summarize()` function that never copies bodies.

## Data Models

Migration `supabase/migrations/<timestamp>_domain_crawls.sql` and rollback `supabase/rollbacks/<timestamp>_domain_crawls.down.sql` (a new timestamp later than `20261228150000`).

```sql
create table public.domain_crawls (
  domain      text primary key check (domain = lower(domain) and domain ~ '^[a-z0-9.-]+$'),
  status      text not null check (status in ('crawling','ok','blocked','error')),
  pages       jsonb not null default '[]',
  failures    jsonb not null default '[]',
  fetched_at  timestamptz,
  expires_at  timestamptz,
  lease_until timestamptz,
  lease_token uuid
);
alter table public.domain_crawls enable row level security;   -- no policies
revoke all on public.domain_crawls from anon, authenticated;
```

`crawl_claim(p_domain text, p_lease_seconds int) returns uuid` (`security definer`, `set search_path = ''`): one `insert ... on conflict (domain) do update set status='crawling', lease_until=..., lease_token=gen_random_uuid() where (domain_crawls.expires_at is null or domain_crawls.expires_at <= now()) and (domain_crawls.lease_until is null or domain_crawls.lease_until <= now()) returning lease_token`. No returned row means no lease. Concurrent claims serialize on the row lock, and the loser re-evaluates the `where` against the winner's row.

`crawl_store(p_domain text, p_token uuid, p_status text, p_pages jsonb, p_failures jsonb, p_ttl_seconds int) returns boolean` (`security definer`, `set search_path = ''`): `update ... set status, pages, failures, fetched_at=now(), expires_at=now()+ttl, lease_until=null, lease_token=null where domain=p_domain and lease_token=p_token`. The row count decides the return value; a repeated call with the same token matches nothing, so it is a no-op. Execute is revoked from `public`, `anon` and `authenticated` and granted to `service_role`, following the pattern of the credit functions.

TTL rules live in TypeScript (`ttlFor`) and are passed in seconds, so SQL stays dumb and tests cover them in one place.

## Error Handling

- `PublicFetchError` carries a stable `code`. The crawler records the code per page, never the response body or URL query contents in logs.
- Resolver failure or empty result: reject (`resolve_failed`). Unparseable IPs: blocked.
- robots 5xx or fetch failure: treat as disallow all, status `blocked`.
- Lease holder crashes: lease expires after 120 s, another caller reclaims it.
- Unexpected exception in `crawlSite`: `ensureCrawled` stores an `error` entry (3 days) so the next customer does not retry immediately, and releases the lease through `crawl_store`.
- `pending` outcome is a normal result; callers (Task 9) retry later.
- No logging of bodies, contact data or keys; log only domain, status and counts.

## Testing Strategy

- **Property tests** (`fast-check`, at least 100 runs each) for the properties below, in `tests/unit/`.
- **Example tests** (Vitest, injected fetch, mock resolver, fake clock) for call order, timeout, User-Agent, no `Cookie` header, 4xx and 5xx robots policy, 20 s wait and pending, error-entry storage, CLI summarizer.
- **db-local tests** (`tests/db-local/`) for RLS (anon and authenticated denied), `crawl_claim` single winner with parallel callers, expired lease reclaim, `crawl_store` idempotency and lease release, expiry columns, and Supabase store round trip.
- **Fixtures** in `tests/fixtures/crawler/` (HTML pages, robots files). No real network: a `tests/setup` guard makes a global `fetch` call throw during unit tests unless injected.
- **Smoke:** ESLint run fails when `fetch(` is used in `src/lib/crawler`; `check:bundle` stays clean.
- **Integration:** `npm run crawl -- <fixture domain>` twice against local Supabase with an injected fixture fetch flag reports `hit` on the second run.
- Required checks before commit: `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:db-local`, `npm run build`, `node scripts/check-bundle.mjs`.

## Correctness Properties

### Property 1: Scheme gate
*For any* URL string, `publicFetch` makes a network call only when the parsed scheme is `http` or `https`; every other scheme is rejected with `bad_scheme` before the injected fetch or resolver is called.

**Validates: Requirements 1.2, 1.3**

### Property 2: Blocked address classification
*For any* IPv4 or IPv6 address inside a blocked range, `isBlockedAddress` returns true, and *for any* address outside all blocked ranges it returns false. *For any* unparseable string it returns true.

**Validates: Requirements 1.4**

### Property 3: IPv4-mapped equivalence
*For any* IPv4 address `a`, `isBlockedAddress('::ffff:' + a)` equals `isBlockedAddress(a)`.

**Validates: Requirements 1.8**

### Property 4: Resolver result gate
*For any* list of resolved addresses that contains at least one blocked address, or is empty, `publicFetch` rejects and the injected fetch is never called. *For any* non-empty list of only public addresses, the request proceeds.

**Validates: Requirements 1.6, 1.7**

### Property 5: Redirect chain safety
*For any* redirect chain in which at least one hop target is a Blocked_Address, `publicFetch` rejects and never calls fetch for that hop or any later hop.

**Validates: Requirements 2.2, 2.3**

### Property 6: Redirect hop limit
*For any* chain of `n` public redirects, `publicFetch` succeeds if and only if `n <= 3`; otherwise it rejects with `too_many_redirects`.

**Validates: Requirements 2.4**

### Property 7: Body cap
*For any* response body of length `L` bytes, the returned body has at most 512 KiB, and `truncated` is true if and only if `L` exceeds 512 KiB.

**Validates: Requirements 3.2**

### Property 8: Content type allowlist
*For any* content type header value, the body is returned if and only if the media type (ignoring case and parameters) is `text/html`, `application/xhtml+xml` or `text/plain`.

**Validates: Requirements 3.3**

### Property 9: Robots compliance
*For any* robots policy and any set of candidate links, no URL passed to `publicFetch` by `crawlSite` (other than `/robots.txt`) is disallowed by the policy, and `selectPages` never returns a disallowed URL.

**Validates: Requirements 4.3, 6.5**

### Property 10: Page selection invariants
*For any* home URL and link list, `selectPages` returns at most 5 URLs, the first is the home page, all share the home host, none are duplicates after `normalizeUrl`, and every contact, about or team link appears before any non-priority link.

**Validates: Requirements 5.1, 6.1, 6.2, 6.3, 6.4, 6.6**

### Property 11: Request spacing
*For any* sequence of requests to one host and any declared crawl delay, the gap between consecutive requests is at least the effective delay, where the effective delay equals the declared delay when it is greater than 1 and at most 10 seconds and equals 1 second otherwise.

**Validates: Requirements 5.3, 5.4**

### Property 12: Body budget
*For any* set of page bodies, the combined body size stored in a Crawl_Result is at most 1 MiB.

**Validates: Requirements 5.5**

### Property 13: Status derivation and partial failure
*For any* assignment of success or failure to the selected pages, `crawlSite` attempts every selected page, records each failure with no body, and returns `ok` if at least one page succeeded, `blocked` if robots disallowed every candidate, and `error` otherwise.

**Validates: Requirements 7.1, 7.2, 7.3, 7.4**

### Property 14: TTL
*For any* fetch time `t`, the stored expiry is `t + 30 days` for status `ok` and `t + 3 days` for `blocked` and `error`.

**Validates: Requirements 8.2, 8.3**

### Property 15: Domain normalization
*For any* host string, `normalizeDomain` returns a lower-case value without a leading `www.`, and `normalizeDomain(normalizeDomain(x))` equals `normalizeDomain(x)`.

**Validates: Requirements 8.6**

### Property 16: Cache hit makes no outbound request
*For any* domain with an unexpired cache entry, `ensureCrawled` returns that entry and makes zero calls to the guarded fetch and zero calls to `claim`.

**Validates: Requirements 10.1**

### Property 17: Google hosts never fetched
*For any* URL whose host is a Google Maps or Google Search host or a subdomain of one, `publicFetch` rejects with `google_host` before any network call.

**Validates: Requirements 12.1**

## Requirement Coverage Notes

Criteria not listed under a property are covered by example, edge-case, integration or smoke tests as classified above: 1.1 and 12.4 (lint), 1.5, 2.1, 3.1, 3.4, 3.5, 4.1, 4.2, 4.4 to 4.6, 5.2, 10.2 to 10.5, 11.1, 11.3, 11.4, 12.2, 12.3 (examples), 2.5 (edge case), 8.1, 8.4, 8.5, 9.1 to 9.5, 11.2 (db-local or integration), 10.6 and 12.5 (smoke).
