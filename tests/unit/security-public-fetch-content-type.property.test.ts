import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { publicFetch, PublicFetchError } from '../../src/lib/security/public-fetch';

// Feature: safe-crawler-domain-cache, Property 8: Content type allowlist
// **Validates: Requirements 3.3**

const ALLOWED = ['text/html', 'application/xhtml+xml', 'text/plain'];

const randomCase = (s: string) =>
  fc
    .array(fc.boolean(), { minLength: s.length, maxLength: s.length })
    .map((flags) => [...s].map((c, i) => (flags[i] ? c.toUpperCase() : c.toLowerCase())).join(''));

const ws = fc.stringMatching(/^[ \t]{0,3}$/);
const params = fc
  .array(fc.tuple(fc.stringMatching(/^[a-z]{1,8}$/), fc.stringMatching(/^[a-z0-9-]{1,10}$/)), {
    maxLength: 3,
  })
  .map((ps) => ps.map(([k, v]) => `; ${k}=${v}`).join(''));

const allowedHeader = fc
  .tuple(fc.constantFrom(...ALLOWED).chain(randomCase), ws, ws, params)
  .map(([t, a, b, p]) => `${a}${t}${b}${p}`);

const token = fc.stringMatching(/^[a-z][a-z0-9.+-]{0,11}$/);
const randomHeader = fc
  .tuple(token, token, params)
  .map(([a, b, p]) => `${a}/${b}${p}`)
  .filter((h) => !ALLOWED.includes((h.split(';')[0] ?? '').trim().toLowerCase()));

const nearMiss = fc.constantFrom(
  '',
  'text',
  'text/',
  'text/htm',
  'text/html5',
  'text/htmlx',
  'xtext/html',
  'text/css',
  'text/xml',
  'application/xml',
  'application/json',
  'application/xhtml',
  'application/pdf',
  'application/octet-stream',
  'image/png',
  'text/plain+x',
  'application/xhtml+xml2'
);

const disallowedHeader = fc.oneof(
  randomHeader,
  nearMiss,
  nearMiss.chain((t) => params.map((p) => t + p))
);

async function run(contentType: string | null) {
  const headers = new Headers();
  if (contentType !== null) headers.set('content-type', contentType);
  // Byte body: a string body would make Response add its own text/plain content type.
  const fetchImpl = vi.fn(
    async () => new Response(new TextEncoder().encode('page body'), { status: 200, headers })
  );
  const resolve = vi.fn(async () => ['93.184.216.34']);
  return publicFetch('https://example.com/', {
    fetchImpl: fetchImpl as unknown as typeof fetch,
    resolver: { resolve },
  }).then(
    (r) => ({ ok: true as const, r }),
    (e: unknown) => ({ ok: false as const, e })
  );
}

describe('Property 8: Content type allowlist', () => {
  it('returns the body for allowed media types regardless of case and parameters', async () => {
    await fc.assert(
      fc.asyncProperty(allowedHeader, async (header) => {
        const out = await run(header);
        expect(out.ok).toBe(true);
        if (out.ok) expect(out.r.body).toBe('page body');
      }),
      { numRuns: 100 }
    );
  });

  it('rejects every other content type with unsupported_content_type and no body', async () => {
    await fc.assert(
      fc.asyncProperty(disallowedHeader, async (header) => {
        const out = await run(header);
        expect(out.ok).toBe(false);
        if (!out.ok) {
          expect(out.e).toBeInstanceOf(PublicFetchError);
          expect((out.e as PublicFetchError).code).toBe('unsupported_content_type');
        }
      }),
      { numRuns: 100 }
    );
  });

  it('rejects a missing content-type header', async () => {
    const out = await run(null);
    expect(out.ok).toBe(false);
  });
});
