import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { publicFetch, PublicFetchError } from '../../src/lib/security/public-fetch';
import type { Resolver } from '../../src/lib/security/resolver';

// Feature: safe-crawler-domain-cache, Property 6: Redirect hop limit
// **Validates: Requirements 2.4**

const resolver = { resolve: async () => ['93.184.216.34'] } as unknown as Resolver;

function chainFetch(n: number): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const hop = Number(url.pathname.slice(1) || '0');
    if (hop < n) {
      return new Response(null, {
        status: 302,
        headers: { location: `https://example.com/${hop + 1}` },
      });
    }
    return new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } });
  }) as typeof fetch;
}

describe('Property 6: Redirect hop limit', () => {
  it('succeeds iff n <= 3, otherwise too_many_redirects', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 10 }), async (n) => {
        const p = publicFetch('https://example.com/0', { resolver, fetchImpl: chainFetch(n) });
        if (n <= 3) {
          const res = await p;
          expect(res.status).toBe(200);
          expect(res.finalUrl).toBe(`https://example.com/${n}`);
        } else {
          const err = await p.then(
            () => null,
            (e: unknown) => e,
          );
          expect(err).toBeInstanceOf(PublicFetchError);
          expect((err as PublicFetchError).code).toBe('too_many_redirects');
        }
      }),
      { numRuns: 100 },
    );
  });
});
