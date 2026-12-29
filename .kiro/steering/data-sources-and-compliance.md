---
inclusion: always
---
# Data sources and compliance

## Allowed sources
- A licensed Maps data provider (DataForSEO) through `src/lib/providers`.
- The business's own public website, fetched politely.
- Public geographic data we seed ourselves (locations, categories).

## Not allowed
- Scraping Google Maps or Google Search ourselves, in a browser, extension or headless tool.
- Replaying another product's session cookies or private endpoints.
- Bypassing CAPTCHAs, logins, paywalls or `robots.txt`.
- Buying or reselling data whose licence forbids resale. Get the provider's resale terms in writing before launch.

## Crawler rules
- Identify with a clear User-Agent and a contact URL.
- Obey `robots.txt`. Max 5 pages per site, 512 KiB per page, 1 MiB total, 8 s timeout, 1 s delay per host.
- Domain cache (`domain_crawls`): 30-day TTL for `ok`, 3-day TTL otherwise. Run `npm run crawl -- <domain>` to test.
- Block private, loopback and link-local addresses, including after redirects.

## Data we show
- Emails and phones come from public pages. Label what is inferred: phone type is "likely", owner names carry a source page and confidence.
- Never present data as verified unless it was verified.

## Customer duties (put in Terms of Service)
- Customers are responsible for CAN-SPAM, GDPR, CASL and TCPA compliance when contacting leads.
- We provide: unsubscribe and removal requests, account deletion, export expiry (7 days).

## Privacy
- API keys are stored hashed. Request logs never contain lead data or full keys.
- Account deletion removes searches, results and exports within 30 days.
