---
inclusion: always
---
# Product

Working name: **LeadFinder** (final name is pending; keep it in one constant, `src/lib/brand.ts`).

## What it is
A paid SaaS. The user enters a niche and a city. The product returns local businesses with website, emails, socials, website score, owner name (when found) and a likely phone type. Output goes to the dashboard, CSV exports, a REST API and an MCP server.

## Users
Agencies, cold callers and lead-gen teams in the US and Canada.

## Credit model
- 1 credit = 1 business returned and enriched.
- Reserve the search depth first, charge only returned businesses, refund the rest. Failed searches refund fully.
- Plans refill monthly. Unused plan credits do not roll over. Add-on credits never expire.
- Free plan: small starter balance that expires.

## Non-goals (MVP)
- No Google Maps scraping of any kind: no browser extension, no headless Maps crawling, no cookie replay of other products, no CAPTCHA bypass.
- No paid carrier or line-type lookup. Phone type is a heuristic labelled "likely".
- No claim that owner names or emails are verified.

## Brand rule
Never copy another product's name, logo, marketing copy, screenshots or private endpoints. Use the design language in `design-language.md` with our own name and copy.
