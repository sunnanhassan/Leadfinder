import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { publicFetch, PublicFetchError } from '../../src/lib/security/public-fetch';

// Feature: safe-crawler-domain-cache, Property 1: Scheme gate
// **Validates: Requirements 1.2, 1.3**

const nonHttpScheme = fc
  .stringMatching(/^[a-z][a-z0-9+.-]{0,11}$/)
  .filter((s) => s !== 'http' && s !== 'https');

const hostName = fc
  .stringMatching(/^[a-z]{1,10}\.(com|net|org)$/)
  .filter((h) => !h.startsWith('google.') && !h.startsWith('goo.'));
const pathPart = fc.stringMatching(/^[a-z0-9/_-]{0,15}$/);

const nonHttpUrl = fc.oneof(
  fc.tuple(nonHttpScheme, hostName, pathPart).map(([s, h, p]) => `${s}://${h}/${p}`),
  fc.tuple(nonHttpScheme, pathPart).map(([s, p]) => `${s}:${p}`),
  fc.constantFrom(
    'javascript:alert(1)',
    'data:text/html,<p>x</p>',
    'file:///etc/passwd',
    'ftp://example.com/x',
    'gopher://example.com',
    'ws://example.com',
    'blob:https://example.com/uuid',
  ),
);

function makeMocks() {
  const fetchImpl = vi.fn(async () => {
    return new Response('ok', { status: 200, headers: { 'content-type': 'text/html' } });
  });
  const resolve = vi.fn(async () => ['93.184.216.34']);
  return { fetchImpl: fetchImpl as unknown as typeof fetch, fetchSpy: fetchImpl, resolve };
}

describe('Property 1: Scheme gate', () => {
  it('rejects every non-http(s) scheme with bad_scheme before fetch or resolver', async () => {
    await fc.assert(
      fc.asyncProperty(nonHttpUrl, async (url) => {
        const { fetchImpl, fetchSpy, resolve } = makeMocks();
        const err = await publicFetch(url, { fetchImpl, resolver: { resolve } }).then(
          () => null,
          (e: unknown) => e,
        );
        expect(err).toBeInstanceOf(PublicFetchError);
        expect((err as PublicFetchError).code).toBe('bad_scheme');
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(resolve).not.toHaveBeenCalled();
      }),
      { numRuns: 100 },
    );
  });

  it('rejects unparseable URL strings with bad_scheme before fetch or resolver', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z0-9 /_.-]{0,20}$/).filter((s) => {
          try {
            new URL(s);
            return false;
          } catch {
            return true;
          }
        }),
        async (url) => {
          const { fetchImpl, fetchSpy, resolve } = makeMocks();
          const err = await publicFetch(url, { fetchImpl, resolver: { resolve } }).then(
            () => null,
            (e: unknown) => e,
          );
          expect((err as PublicFetchError).code).toBe('bad_scheme');
          expect(fetchSpy).not.toHaveBeenCalled();
          expect(resolve).not.toHaveBeenCalled();
        },
      ),
      { numRuns: 100 },
    );
  });

  it('performs a network call for http and https schemes (any case)', async () => {
    const scheme = fc.constantFrom('http', 'https', 'HTTP', 'HTTPS', 'Http', 'hTTpS');
    await fc.assert(
      fc.asyncProperty(scheme, hostName, pathPart, async (s, h, p) => {
        const { fetchImpl, fetchSpy, resolve } = makeMocks();
        const result = await publicFetch(`${s}://${h}/${p}`, {
          fetchImpl,
          resolver: { resolve },
        });
        expect(result.status).toBe(200);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
      }),
      { numRuns: 100 },
    );
  });
});
