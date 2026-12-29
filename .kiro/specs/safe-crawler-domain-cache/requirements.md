# Requirements Document

## Introduction

LeadFinder enriches each returned business by reading the business's own public website. This feature adds a safe crawler and a shared, domain-level cache. The crawler fetches at most 5 pages per site through an SSRF-guarded fetch, obeys `robots.txt`, and enforces size, time and rate limits. The cache is global and keyed by domain, so a second customer who needs the same domain reuses the stored result instead of crawling again. Extraction of emails, socials and owner names (Task 9) consumes the cached pages and is out of scope here.

Decisions fixed for this feature:
- Positive cache TTL is 30 days. Negative cache TTL is 3 days.
- `robots.txt` is parsed with the `robots-parser` npm package.
- Both `http` and `https` URLs are allowed. Every redirect hop is re-checked.

## Glossary

- **Public_Fetch**: The single guarded outbound HTTP function in `src/lib/security/public-fetch.ts`.
- **Crawler**: The module in `src/lib/crawler` that selects and fetches pages for one domain through Public_Fetch.
- **Domain**: The registrable host name of a business website, as stored in `businesses.domain`.
- **Blocked_Address**: Any IP address in a private, loopback, link-local, unique-local, unspecified or cloud-metadata range, including IPv4-mapped IPv6 forms.
- **Resolver**: The injectable component that maps a host name to IP addresses using DNS-over-HTTPS.
- **Robots_Policy**: The parsed `robots.txt` rules for one host, evaluated for the LeadFinder User-Agent.
- **User_Agent**: The identifying header string sent on every request, containing the product name and a contact URL from `src/lib/brand.ts`.
- **Rate_Limiter**: The per-host component that enforces a minimum delay between requests to the same host.
- **Page_Selector**: The component that chooses which same-site pages to fetch, up to 5.
- **Crawl_Result**: The stored outcome for one Domain: status, fetched pages (URL, HTTP status, content type, truncated body), timestamps and error reason.
- **Domain_Cache**: The global table `domain_crawls` holding one Crawl_Result per Domain.
- **Crawl_Lease**: A time-limited claim on a Domain that lets exactly one caller crawl it at a time.
- **Crawl_Service**: The `ensureCrawled` function that returns a cached Crawl_Result or runs a crawl and stores it.
- **Positive_Entry**: A Domain_Cache entry with status `ok`.
- **Negative_Entry**: A Domain_Cache entry with status `blocked` or `error`.
- **Crawl_CLI**: The `npm run crawl -- <domain>` script that calls Crawl_Service and prints a JSON summary.

## Requirements

### Requirement 1: Guarded outbound fetch

**User Story:** As a platform operator, I want every outbound crawl request to pass one guarded fetch, so that the crawler cannot reach internal networks.

#### Acceptance Criteria

1. THE Crawler SHALL send every outbound HTTP request through Public_Fetch.
2. WHEN Public_Fetch receives a URL, THE Public_Fetch SHALL accept only URLs whose scheme is `http` or `https`.
3. IF a URL has a scheme other than `http` or `https`, THEN THE Public_Fetch SHALL reject the request before any network call.
4. IF a URL host is an IP literal that is a Blocked_Address, THEN THE Public_Fetch SHALL reject the request before any network call.
5. WHEN a URL host is a name, THE Public_Fetch SHALL resolve it through the Resolver before fetching.
6. IF any address returned by the Resolver is a Blocked_Address, THEN THE Public_Fetch SHALL reject the request.
7. IF the Resolver fails or returns no addresses, THEN THE Public_Fetch SHALL reject the request.
8. THE Public_Fetch SHALL treat IPv4-mapped IPv6 addresses by the rules of the embedded IPv4 address.

### Requirement 2: Redirect re-checking

**User Story:** As a platform operator, I want redirects re-checked at every hop, so that a public site cannot redirect the crawler into a private address.

#### Acceptance Criteria

1. WHEN a response is a redirect, THE Public_Fetch SHALL follow it manually and not through automatic redirect handling.
2. WHEN following a redirect, THE Public_Fetch SHALL apply the scheme, IP literal and Resolver checks of Requirement 1 to the new URL.
3. IF a redirect target fails any check of Requirement 1, THEN THE Public_Fetch SHALL reject the request.
4. IF a redirect chain exceeds 3 hops, THEN THE Public_Fetch SHALL reject the request.
5. IF a redirect chain revisits a URL already visited in the same request, THEN THE Public_Fetch SHALL reject the request.

### Requirement 3: Size, time and content limits

**User Story:** As a platform operator, I want size, time and content limits on every fetch, so that one site cannot exhaust Worker resources.

#### Acceptance Criteria

1. THE Public_Fetch SHALL abort a request that exceeds a per-request timeout of 8 seconds.
2. THE Public_Fetch SHALL stop reading a response body once it reaches 512 KiB and mark the body as truncated.
3. IF a response content type is not `text/html`, `application/xhtml+xml` or `text/plain`, THEN THE Public_Fetch SHALL discard the body and report an unsupported content type.
4. THE Public_Fetch SHALL send the User_Agent header on every request.
5. THE Public_Fetch SHALL return the final URL, HTTP status, content type, body text and truncation flag on success.

### Requirement 4: Identification and robots.txt

**User Story:** As a site owner, I want the crawler to identify itself and obey `robots.txt`, so that my wishes about automated access are respected.

#### Acceptance Criteria

1. THE User_Agent SHALL contain the product name from `src/lib/brand.ts` and a contact URL.
2. WHEN the Crawler starts a Domain, THE Crawler SHALL fetch `/robots.txt` for that host through Public_Fetch before fetching any page.
3. IF Robots_Policy disallows a URL for the User_Agent, THEN THE Crawler SHALL NOT fetch that URL.
4. IF `/robots.txt` returns HTTP 404 or another 4xx status, THEN THE Crawler SHALL treat all paths as allowed.
5. IF `/robots.txt` returns a 5xx status or cannot be fetched, THEN THE Crawler SHALL treat all paths as disallowed.
6. IF Robots_Policy disallows every page the Crawler would fetch, THEN THE Crawler SHALL produce a Crawl_Result with status `blocked`.

### Requirement 5: Polite crawling

**User Story:** As a site owner, I want the crawler to be polite, so that it does not overload my server.

#### Acceptance Criteria

1. THE Crawler SHALL fetch at most 5 pages per Domain, not counting `/robots.txt`.
2. THE Crawler SHALL fetch pages of one Domain sequentially.
3. THE Rate_Limiter SHALL enforce a minimum delay of 1 second between consecutive requests to the same host.
4. WHERE Robots_Policy declares a `Crawl-delay` greater than 1 second and not greater than 10 seconds, THE Rate_Limiter SHALL use the declared delay for that host.
5. THE Crawler SHALL limit the combined stored body size of one Crawl_Result to 1 MiB.

### Requirement 6: Page selection

**User Story:** As a lead-generation customer, I want the crawler to pick the pages most likely to hold contact data, so that 5 pages are well spent.

#### Acceptance Criteria

1. THE Page_Selector SHALL include the home page of the Domain first.
2. WHEN the home page contains same-site links to contact, about or team pages, THE Page_Selector SHALL prefer those links over other links.
3. THE Page_Selector SHALL exclude links whose host differs from the Domain host.
4. THE Page_Selector SHALL exclude duplicate URLs after normalizing fragments and trailing slashes.
5. THE Page_Selector SHALL exclude URLs that Robots_Policy disallows.
6. THE Page_Selector SHALL return at most 5 URLs.

### Requirement 7: Partial failure handling

**User Story:** As a platform operator, I want one failing page not to ruin a crawl, so that partial data is still usable.

#### Acceptance Criteria

1. IF fetching one page fails, THEN THE Crawler SHALL record the failure reason for that page and continue with the remaining pages.
2. WHEN at least one page is fetched successfully, THE Crawler SHALL produce a Crawl_Result with status `ok`.
3. IF no page is fetched successfully and Robots_Policy did not block the Domain, THEN THE Crawler SHALL produce a Crawl_Result with status `error`.
4. THE Crawler SHALL include no response bodies in a Crawl_Result for pages that failed.

### Requirement 8: Global domain cache

**User Story:** As a platform operator, I want a global cache keyed by domain, so that one crawl serves every customer.

#### Acceptance Criteria

1. THE Domain_Cache SHALL hold at most one Crawl_Result per Domain.
2. WHEN a Crawl_Result with status `ok` is stored, THE Domain_Cache SHALL set its expiry to 30 days after the fetch time.
3. WHEN a Crawl_Result with status `blocked` or `error` is stored, THE Domain_Cache SHALL set its expiry to 3 days after the fetch time.
4. THE Domain_Cache SHALL have row-level security enabled and grant no read or write access to the `anon` and `authenticated` roles.
5. WHEN a store operation repeats with the same Domain and the same Crawl_Lease, THE Domain_Cache SHALL leave the stored data unchanged after the first store.
6. THE Domain_Cache SHALL normalize a Domain to lower case without a leading `www.` before lookup or storage.

### Requirement 9: Single-flight crawl lease

**User Story:** As a platform operator, I want only one crawl of a domain at a time, so that concurrent searches do not hit one site in parallel.

#### Acceptance Criteria

1. WHEN a caller claims a Domain that has no unexpired Domain_Cache entry and no active Crawl_Lease, THE Domain_Cache SHALL grant a Crawl_Lease to that caller.
2. WHILE a Crawl_Lease for a Domain is active, THE Domain_Cache SHALL refuse a Crawl_Lease to every other caller.
3. WHEN several callers claim the same Domain concurrently, THE Domain_Cache SHALL grant a Crawl_Lease to exactly one of them.
4. WHEN a Crawl_Lease has expired without a stored result, THE Domain_Cache SHALL allow a new caller to claim it.
5. WHEN a Crawl_Result is stored, THE Domain_Cache SHALL release the Crawl_Lease.

### Requirement 10: Cached crawl service

**User Story:** As a lead-generation customer, I want a second search for the same domain to reuse the stored result, so that enrichment is faster and cheaper.

#### Acceptance Criteria

1. WHEN Crawl_Service is called for a Domain with an unexpired entry, THE Crawl_Service SHALL return the stored Crawl_Result and make no outbound request.
2. WHEN Crawl_Service is called for a Domain with no entry or an expired entry, THE Crawl_Service SHALL claim a Crawl_Lease, run the Crawler and store the Crawl_Result.
3. WHILE another caller holds the Crawl_Lease for the Domain, THE Crawl_Service SHALL wait for up to 20 seconds for the stored result and then return it.
4. IF the wait of 20 seconds ends without a stored result, THEN THE Crawl_Service SHALL return a `pending` outcome and make no outbound request.
5. IF the Crawler throws an unexpected error, THEN THE Crawl_Service SHALL store a Negative_Entry with status `error` and release the Crawl_Lease.
6. THE Crawl_Service SHALL read and write the Domain_Cache only through the server-side service client allowed by the project lint rules.

### Requirement 11: Crawl command

**User Story:** As a developer, I want a command that crawls one domain, so that I can see the crawler and cache work end to end.

#### Acceptance Criteria

1. WHEN a developer runs the Crawl_CLI with a Domain, THE Crawl_CLI SHALL call Crawl_Service and print a JSON summary of status, page count, cache hit flag and expiry.
2. WHEN the Crawl_CLI runs twice for the same Domain within the TTL, THE Crawl_CLI SHALL report a cache hit on the second run.
3. IF the Crawl_CLI is run without a Domain argument, THEN THE Crawl_CLI SHALL print a usage message and exit with a non-zero code.
4. THE Crawl_CLI SHALL NOT print response bodies, secrets or keys.

### Requirement 12: Compliance boundaries

**User Story:** As a compliance owner, I want the feature to stay inside the project's data-source rules, so that the product avoids legal exposure.

#### Acceptance Criteria

1. THE Crawler SHALL NOT fetch any host belonging to Google Maps or Google Search.
2. THE Crawler SHALL NOT send cookies, solve CAPTCHAs or bypass login, paywall or `robots.txt` restrictions.
3. THE Crawler SHALL NOT write response bodies or contact data to application logs.
4. THE repository lint configuration SHALL fail on a direct `fetch` call inside `src/lib/crawler` that does not go through Public_Fetch.
5. THE test suite SHALL cover Requirements 1 to 10 using recorded fixtures and mock resolvers, and SHALL make no real network call.
