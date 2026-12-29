import * as fc from 'fast-check';
import { describe, it, expect } from 'vitest';
import { publicFetch, PublicFetchError } from '../../src/lib/security/public-fetch';
import type { Resolver } from '../../src/lib/security/resolver';

// Feature: safe-crawler-domain-cache, Property 5: Redirect chain safety
// **Validates: Requirements 2.2, 2.3**

const RUNS = { numRuns: 100 };

const octet = fc.integer({ min: 0, max: 255 });

/** Blocked IPv4 addresses from several blocked ranges. */
const blockedIp = fc.oneof(
  fc.tuple(fc.constant(10), octet, octet, octet),
  fc.tuple(fc.constant(127), octet, octet, octet),
  fc.tuple(fc.constant(169), fc.constant(254), octet, octet),
  fc.tuple(fc.constant(172), fc.integer({ min: 16, max: 31 }), octet, octet),
  fc.tuple(fc.constant(192), fc.constant(168), octet, octet),
).map((o) => o.join('.'));

type BlockedHop =
  | { kind: 'literal'; ip: string }
  | { kind: 'resolved'; ip: string };

const blockedHop: fc.Arbitrary<BlockedHop> = fc.oneof(
  blockedIp.map((ip): BlockedHop => ({ kind: 'literal', ip })),
  blockedIp.map((ip): BlockedHop => ({ kind: 'resolved', ip })),
);

describe('Property 5: Redirect chain safety', () => {
  it('rejects and never fetches the blocked hop or any later hop', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 5 }), // index of the blocked hop (0 is the start URL)
        fc.integer({ min: 0, max: 3 }), // hops after the blocked one
        blockedHop,
        async (blockedIndex, tailLength, blocked) => {
          const total = blockedIndex + 1 + tailLength;
          const table = new Map<string, string[]>();
          const urls: string[] = [];
          for (let i = 0; i < total; i++) {
            if (i === blockedIndex) {
              if (blocked.kind === 'literal') {
                urls.push(`http://${blocked.ip}/hop${i}`);
              } else {
                urls.push(`https://blocked${i}.example.org/hop${i}`);
                table.set(`blocked${i}.example.org`, [blocked.ip]);
              }
            } else {
              urls.push(`https://site${i}.example.org/hop${i}`);
              table.set(`site${i}.example.org`, ['93.184.216.34']);
            }
          }

          const resolver: Resolver = {
            resolve: async (host) => table.get(host) ?? [],
          };
          const fetched: string[] = [];
          const fetchImpl = (async (input: string | URL | Request) => {
            const url = String(input);
            fetched.push(url);
            const i = urls.indexOf(url);
            const next = urls[i + 1];
            if (next === undefined) {
              return new Response('ok', {
                status: 200,
                headers: { 'content-type': 'text/html' },
              });
            }
            return new Response(null, { status: 302, headers: { location: next } });
          }) as typeof fetch;

          const err = await publicFetch(urls[0] as string, {
            resolver,
            fetchImpl,
            maxRedirects: 20,
          }).then(
            () => null,
            (e: unknown) => e,
          );

          expect(err).toBeInstanceOf(PublicFetchError);
          expect((err as PublicFetchError).code).toBe('blocked_address');
          const blockedUrl = new URL(urls[blockedIndex] as string).href;
          const later = urls.slice(blockedIndex).map((u) => new URL(u).href);
          for (const f of fetched) expect(later).not.toContain(f);
          expect(fetched).not.toContain(blockedUrl);
          expect(fetched.length).toBe(blockedIndex);
        },
      ),
      RUNS,
    );
  });
});
