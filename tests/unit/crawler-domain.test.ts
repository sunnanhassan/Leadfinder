import { describe, expect, it } from 'vitest';
import { normalizeDomain } from '../../src/lib/crawler/domain';

describe('normalizeDomain', () => {
  it.each([
    ['Example.COM', 'example.com'],
    ['https://www.Example.com/about?x=1#top', 'example.com'],
    ['http://example.com:8080/path', 'example.com'],
    ['www.example.com.', 'example.com'],
    ['//www.shop.example.co.uk/', 'shop.example.co.uk'],
    ['  https://user:pw@www.example.com:443  ', 'example.com'],
    ['www.www.example.com', 'example.com'],
  ])('normalizes %s', (input, expected) => {
    expect(normalizeDomain(input)).toBe(expected);
  });

  it('is idempotent', () => {
    const once = normalizeDomain('HTTPS://WWW.Foo-Bar.com/x');
    expect(normalizeDomain(once)).toBe(once);
  });

  it.each(['', 'localhost', '127.0.0.1', 'exa mple.com', 'a..com', '-a.com', 'a_b.com', 'https://', 'bücher.de'])(
    'rejects %j',
    (input) => {
      expect(() => normalizeDomain(input)).toThrow();
    },
  );
});
