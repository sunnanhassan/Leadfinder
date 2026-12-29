import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { normalizeDomain } from '../../src/lib/crawler/domain';

const alnum = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('');
const alpha = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

const label = fc
  .tuple(
    fc.constantFrom(...alnum),
    fc.array(fc.constantFrom(...alnum, '-'), { maxLength: 10 }),
    fc.constantFrom(...alnum),
  )
  .map(([a, mid, b]) => a + mid.join('') + b)
  .filter((l) => l.toLowerCase() !== 'www');

const tld = fc.string({ unit: fc.constantFrom(...alpha), minLength: 2, maxLength: 6 });

const host = fc
  .tuple(fc.array(label, { minLength: 1, maxLength: 3 }), tld)
  .map(([labels, t]) => [...labels, t].join('.'));

const decorated = fc
  .tuple(
    host,
    fc.constantFrom('', 'http://', 'https://', '//', 'HTTPS://'),
    fc.constantFrom('', 'www.', 'WWW.', 'www.www.'),
    fc.constantFrom('', ':8080', ':443'),
    fc.constantFrom('', '/', '/a/b?x=1#f', '?q=1', '#frag'),
    fc.constantFrom('', '.'),
    fc.constantFrom('', '  '),
  )
  .map(([h, scheme, www, port, tail, dot, pad]) => `${pad}${scheme}${www}${h}${dot}${port}${tail}${pad}`);

describe('Property 15: Domain normalization', () => {
  // **Validates: Requirements 8.6**
  it('returns lower-case value without leading www.', () => {
    fc.assert(
      fc.property(decorated, (input) => {
        const out = normalizeDomain(input);
        expect(out).toBe(out.toLowerCase());
        expect(out.startsWith('www.')).toBe(false);
      }),
      { numRuns: 200 },
    );
  });

  it('is idempotent', () => {
    fc.assert(
      fc.property(decorated, (input) => {
        const once = normalizeDomain(input);
        expect(normalizeDomain(once)).toBe(once);
      }),
      { numRuns: 200 },
    );
  });

  it('maps case and www variants of one host to the same key', () => {
    fc.assert(
      fc.property(host, (h) => {
        expect(normalizeDomain(`https://WWW.${h.toUpperCase()}/x`)).toBe(normalizeDomain(h));
      }),
      { numRuns: 200 },
    );
  });

  it('for arbitrary strings, either throws or returns a normalized fixpoint', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        let out: string;
        try {
          out = normalizeDomain(s);
        } catch {
          return;
        }
        expect(out).toBe(out.toLowerCase());
        expect(out.startsWith('www.')).toBe(false);
        expect(normalizeDomain(out)).toBe(out);
      }),
      { numRuns: 200 },
    );
  });
});
