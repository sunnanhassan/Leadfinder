import { describe, expect, it } from 'vitest';
import { extractLinks, normalizeUrl, selectPages } from '../../src/lib/crawler/pages';
import type { RobotsPolicy } from '../../src/lib/crawler/robots';

const allowAll: RobotsPolicy = { isAllowed: () => true, crawlDelayMs: 1000 };
const HOME = 'https://example.com/';

describe('normalizeUrl', () => {
  it('drops fragment and trailing slash, lower-cases host', () => {
    expect(normalizeUrl('https://EXAMPLE.com/About/#team')).toBe('https://example.com/About');
    expect(normalizeUrl('https://example.com/')).toBe('https://example.com');
    expect(normalizeUrl('https://example.com/a?x=1')).toBe('https://example.com/a?x=1');
  });
  it('throws on invalid input', () => {
    expect(() => normalizeUrl('not a url')).toThrow();
  });
});

describe('extractLinks', () => {
  it('reads href values only and resolves them', () => {
    const html = `<a href="/contact">c</a><a href='about'>a</a><a href=team>t</a>
      <img src="/x.png"><a data-href="/no">n</a><a href="mailto:a@b.co">m</a>
      <a href="javascript:void(0)">j</a><a href="">e</a>`;
    expect(extractLinks(html, 'https://example.com/dir/')).toEqual([
      'https://example.com/contact',
      'https://example.com/dir/about',
      'https://example.com/dir/team',
    ]);
  });
  it('caps the number of links', () => {
    const html = Array.from({ length: 1000 }, (_, i) => `<a href="/p${i}">x</a>`).join('');
    expect(extractLinks(html, HOME)).toHaveLength(500);
  });
});

describe('selectPages', () => {
  it('puts home first, then priority links, then others; same host, deduped', () => {
    const links = [
      'https://example.com/blog',
      'https://example.com/contact/',
      'https://example.com/contact#map',
      'https://other.com/about',
      'https://example.com/Our-Team',
      'https://example.com/services',
      'https://example.com/',
    ];
    expect(selectPages(HOME, links, allowAll)).toEqual([
      'https://example.com',
      'https://example.com/contact',
      'https://example.com/Our-Team',
      'https://example.com/blog',
      'https://example.com/services',
    ]);
  });
  it('returns at most 5', () => {
    const links = Array.from({ length: 20 }, (_, i) => `https://example.com/p${i}`);
    expect(selectPages(HOME, links, allowAll, 50)).toHaveLength(5);
  });
  it('filters robots-disallowed urls', () => {
    const robots: RobotsPolicy = {
      isAllowed: (u) => !u.includes('/private'),
      crawlDelayMs: 1000,
    };
    const out = selectPages(
      HOME,
      ['https://example.com/private/about', 'https://example.com/a'],
      robots
    );
    expect(out).toEqual(['https://example.com', 'https://example.com/a']);
  });
});
