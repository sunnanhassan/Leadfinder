import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { crawlDelayMsFor, loadRobots, type GuardedFetch } from '../../src/lib/crawler/robots';
import { PublicFetchError } from '../../src/lib/security/public-fetch';

const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/crawler/${name}`, import.meta.url), 'utf8');

const respond =
  (status: number, body = ''): GuardedFetch =>
  async (url) => ({ finalUrl: url, status, contentType: 'text/plain', body, truncated: false });

const ORIGIN = 'https://example.com';

describe('crawlDelayMsFor', () => {
  it.each([
    [undefined, 1000],
    [0, 1000],
    [1, 1000],
    [1.5, 1500],
    [3, 3000],
    [10, 10000],
    [10.1, 1000],
    [20, 1000],
    [-5, 1000],
    [Number.NaN, 1000],
  ])('%s s gives %s ms', (input, expected) => {
    expect(crawlDelayMsFor(input)).toBe(expected);
  });
});

describe('loadRobots', () => {
  it('requests /robots.txt on the origin', async () => {
    const seen: string[] = [];
    await loadRobots(ORIGIN, async (url) => {
      seen.push(url);
      return { finalUrl: url, status: 200, contentType: 'text/plain', body: '', truncated: false };
    });
    expect(seen).toEqual(['https://example.com/robots.txt']);
  });

  it('parses a 200 response and applies the UA-specific group', async () => {
    const p = await loadRobots(ORIGIN, respond(200, fixture('robots-basic.txt')));
    expect(p.isAllowed('https://example.com/contact')).toBe(true);
    expect(p.isAllowed('https://example.com/admin/x')).toBe(false);
    // the `*` group disallows /private/, but our own group wins and allows it
    expect(p.isAllowed('https://example.com/private/x')).toBe(true);
    expect(p.crawlDelayMs).toBe(3000);
  });

  it('falls back to the * group and to 1 s for an out-of-range delay', async () => {
    const body = 'User-agent: *\nDisallow: /private/\nCrawl-delay: 20\n';
    const p = await loadRobots(ORIGIN, respond(200, body));
    expect(p.isAllowed('https://example.com/private/x')).toBe(false);
    expect(p.isAllowed('https://example.com/')).toBe(true);
    expect(p.crawlDelayMs).toBe(1000);
  });

  it('ignores groups for other agents', async () => {
    const p = await loadRobots(ORIGIN, respond(200, fixture('robots-other-agents.txt')));
    expect(p.isAllowed('https://example.com/')).toBe(true);
    expect(p.isAllowed('https://example.com/secret/a')).toBe(false);
  });

  it('allows everything on 404', async () => {
    const p = await loadRobots(ORIGIN, respond(404, 'Not found'));
    expect(p.isAllowed('https://example.com/anything')).toBe(true);
    expect(p.crawlDelayMs).toBe(1000);
  });

  it('disallows everything on 500', async () => {
    const p = await loadRobots(ORIGIN, respond(500, 'oops'));
    expect(p.isAllowed('https://example.com/')).toBe(false);
  });

  it('disallows everything when the guarded fetch fails', async () => {
    const p = await loadRobots(ORIGIN, async () => {
      throw new PublicFetchError('network');
    });
    expect(p.isAllowed('https://example.com/')).toBe(false);
    expect(p.crawlDelayMs).toBe(1000);
  });
});
