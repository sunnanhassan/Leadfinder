import { describe, it, expect, vi } from 'vitest';
import * as fc from 'fast-check';
import { publicFetch, PublicFetchError } from '../../src/lib/security/public-fetch';
import { isBlockedAddress } from '../../src/lib/security/ip';

// Feature: safe-crawler-domain-cache, Property 4: Resolver result gate

const octet = fc.integer({ min: 0, max: 255 });
const hextet = fc.integer({ min: 0, max: 0xffff }).map((n) => n.toString(16));

const blockedV4 = fc.oneof(
  fc.tuple(octet, octet, octet).map(([a, b, c]) => `10.${a}.${b}.${c}`),
  fc.tuple(octet, octet, octet).map(([a, b, c]) => `127.${a}.${b}.${c}`),
  fc.tuple(octet, octet).map(([a, b]) => `192.168.${a}.${b}`),
  fc.tuple(fc.integer({ min: 16, max: 31 }), octet, octet).map(([a, b, c]) => `172.${a}.${b}.${c}`),
  fc.tuple(octet, octet).map(([a, b]) => `169.254.${a}.${b}`),
  fc.tuple(fc.integer({ min: 64, max: 127 }), octet, octet).map(([a, b, c]) => `100.${a}.${b}.${c}`),
  fc.constant('0.0.0.0'),
);
const blockedV6 = fc.oneof(
  fc.constant('::1'),
  fc.tuple(hextet).map(([h]) => `fe80::${h}`),
  fc.tuple(hextet).map(([h]) => `fc00::${h}`),
  fc.tuple(hextet).map(([h]) => `fd00::${h}`),
);
const blockedAddr = fc.oneof(blockedV4, blockedV6);

const publicV4 = fc
  .tuple(fc.integer({ min: 1, max: 223 }), octet, octet, octet)
  .map(([a, b, c, d]) => `${a}.${b}.${c}.${d}`)
  .filter((ip) => !isBlockedAddress(ip));
const publicV6 = fc
  .tuple(hextet, hextet)
  .map(([a, b]) => `2606:4700:${a}::${b}`)
  .filter((ip) => !isBlockedAddress(ip));
const publicAddr = fc.oneof(publicV4, publicV6);

function okResponse(): Response {
  return new Response('hello', { status: 200, headers: { 'content-type': 'text/plain' } });
}

describe('Property 4: Resolver result gate', () => {
  it('rejects and never fetches when the list has a blocked address', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(publicAddr, { maxLength: 4 }),
        blockedAddr,
        fc.array(publicAddr, { maxLength: 4 }),
        async (before, bad, after) => {
          const addrs = [...before, bad, ...after];
          const fetchImpl = vi.fn(async () => okResponse());
          const resolver = { resolve: vi.fn(async () => addrs) };
          await expect(
            publicFetch('https://example.test/', {
              resolver,
              fetchImpl: fetchImpl as unknown as typeof fetch,
            }),
          ).rejects.toMatchObject({ code: 'blocked_address' });
          expect(fetchImpl).not.toHaveBeenCalled();
        },
      ),
      { numRuns: 100 },
    );
  });

  it('rejects and never fetches when the list is empty', async () => {
    const fetchImpl = vi.fn(async () => okResponse());
    const resolver = { resolve: vi.fn(async () => [] as string[]) };
    const p = publicFetch('https://example.test/', {
      resolver,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(p).rejects.toBeInstanceOf(PublicFetchError);
    await expect(p).rejects.toMatchObject({ code: 'resolve_failed' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('proceeds to fetch when all addresses are public and non-empty', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(publicAddr, { minLength: 1, maxLength: 5 }), async (addrs) => {
        const fetchImpl = vi.fn(async () => okResponse());
        const resolver = { resolve: vi.fn(async () => addrs) };
        const res = await publicFetch('https://example.test/', {
          resolver,
          fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(res.status).toBe(200);
      }),
      { numRuns: 100 },
    );
  });
});
