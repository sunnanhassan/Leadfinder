import { describe, it, expect, vi } from 'vitest';
import * as fc from 'fast-check';
import { publicFetch } from '../../src/lib/security/public-fetch';

// Feature: safe-crawler-domain-cache, Property 17: Google hosts never fetched
// **Validates: Requirements 12.1**

const label = fc.stringMatching(/^[a-z0-9]([a-z0-9-]{0,10}[a-z0-9])?$/);
const subdomain = fc.array(label, { maxLength: 3 }).map((l) => (l.length ? `${l.join('.')}.` : ''));
const tld = fc.constantFrom('com', 'de', 'fr', 'ca', 'co.uk', 'co.in', 'com.au', 'com.br', 'jp');
const googleHost = fc.oneof(
  fc.tuple(subdomain, tld).map(([s, t]) => `${s}google.${t}`),
  fc.tuple(subdomain, tld).map(([s, t]) => `${s}google.${t}.`),
  fc.constantFrom('maps.app.goo.gl', 'goo.gl', 'MAPS.GOOGLE.COM', 'www.Google.com'),
);
const scheme = fc.constantFrom('http', 'https');
const path = fc.constantFrom('', '/', '/maps', '/search?q=plumber', '/maps/place/x#frag');

describe('Property 17: Google hosts never fetched', () => {
  it('rejects with google_host before any resolver or fetch call', async () => {
    await fc.assert(
      fc.asyncProperty(scheme, googleHost, path, async (s, host, p) => {
        const fetchImpl = vi.fn(async () => new Response('x'));
        const resolver = { resolve: vi.fn(async () => ['93.184.216.34']) };
        await expect(
          publicFetch(`${s}://${host}${p}`, {
            resolver,
            fetchImpl: fetchImpl as unknown as typeof fetch,
          }),
        ).rejects.toMatchObject({ code: 'google_host' });
        expect(resolver.resolve).not.toHaveBeenCalled();
        expect(fetchImpl).not.toHaveBeenCalled();
      }),
      { numRuns: 100 },
    );
  });
});
