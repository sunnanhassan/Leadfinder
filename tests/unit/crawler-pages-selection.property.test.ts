import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { normalizeUrl, selectPages } from '../../src/lib/crawler/pages';
import type { RobotsPolicy } from '../../src/lib/crawler/robots';

const allowAll: RobotsPolicy = { isAllowed: () => true, crawlDelayMs: 1000 };

const KEYWORDS = ['contact', 'about', 'team', 'staff', 'people', 'our-story'];
const PLAIN = ['home', 'blog', 'services', 'pricing', 'faq', 'news', 'gallery', 'shop', 'x1', 'products'];

const hostArb = fc.constantFrom('example.com', 'shop.example.org', 'foo.test');
const segment = fc.oneof(
  fc.constantFrom(...KEYWORDS),
  fc.constantFrom(...KEYWORDS).map((k) => k.toUpperCase()),
  fc.constantFrom(...PLAIN),
);
const pathArb = fc
  .array(segment, { maxLength: 3 })
  .map((s) => '/' + s.join('/'));
const linkFor = (host: fc.Arbitrary<string>) =>
  fc
    .tuple(
      fc.constantFrom('http', 'https'),
      host,
      pathArb,
      fc.constantFrom('', '/', '#frag', '?q=1'),
    )
    .map(([proto, h, p, suffix]) => `${proto}://${h}${p}${suffix}`);

const isPriority = (url: string) => {
  const p = new URL(url).pathname.toLowerCase();
  return KEYWORDS.some((k) => p.includes(k));
};

describe('Property 10: Page selection invariants', () => {
  it('holds for any home URL and link list', () => {
    fc.assert(
      fc.property(
        hostArb,
        fc.array(linkFor(hostArb), { maxLength: 30 }),
        fc.array(linkFor(fc.constant('example.com')), { maxLength: 30 }),
        (homeHost, anyLinks, sameHostLinks) => {
          const home = `https://${homeHost}/`;
          const links = [...anyLinks, ...sameHostLinks];
          const out = selectPages(home, links, allowAll);

          // Validates: 5.1 (max 5)
          expect(out.length).toBeLessThanOrEqual(5);
          // Validates: 6.1 (home first)
          expect(out[0]).toBe(normalizeUrl(home));
          // Validates: 6.2 (same host)
          for (const u of out) expect(new URL(u).host).toBe(homeHost);
          // Validates: 6.6 (no duplicates after normalization)
          expect(new Set(out.map(normalizeUrl)).size).toBe(out.length);
          // Validates: 6.3, 6.4 (priority links before non-priority)
          const rest = out.slice(1);
          const firstPlain = rest.findIndex((u) => !isPriority(u));
          if (firstPlain >= 0) {
            for (const u of rest.slice(firstPlain)) expect(isPriority(u)).toBe(false);
            // Priority links dropped by the cap would only be possible if the cap was filled by priority links.
            const selected = new Set(rest);
            const allPriorityCandidates = links
              .map((l) => normalizeUrl(l))
              .filter((n) => new URL(n).host === homeHost && n !== normalizeUrl(home) && isPriority(n));
            for (const n of allPriorityCandidates) expect(selected.has(n)).toBe(true);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
