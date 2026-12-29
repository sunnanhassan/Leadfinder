import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import type { EnsureOutcome } from '../../scripts/../src/lib/crawler/service';
import { summarize } from '../../scripts/crawl-summary';

// Manual integration run (local Supabase only, never production):
//   1. npx supabase start, then load its URL and service key into the shell
//      (see scripts/local-env.mjs for PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY).
//   2. npm run crawl -- example.com   -> "cacheHit": false, "outcome": "crawled"
//   3. npm run crawl -- example.com   -> "cacheHit": true,  "outcome": "hit"
// The CLI uses the real guarded fetch, so it is not run in the unit tier. The
// hit/miss flow with an injected fetch is covered by crawler-service.test.ts.

const cached = {
  status: 'ok' as const,
  fetchedAt: '2025-01-01T00:00:00.000Z',
  expiresAt: '2025-01-31T00:00:00.000Z',
  result: {
    status: 'ok' as const,
    fetchedAt: '2025-01-01T00:00:00.000Z',
    failures: [{ url: 'https://example.com/x', code: 'timeout' }],
    pages: [
      {
        url: 'https://example.com/',
        status: 200,
        contentType: 'text/html',
        body: 'SECRET-BODY-a@b.com',
        truncated: false,
      },
    ],
  },
};

const ALLOWED = ['cacheHit', 'domain', 'expiresAt', 'outcome', 'pages', 'status'];

describe('summarize', () => {
  it('returns only allowed keys and no bodies for a crawled outcome', () => {
    const outcome: EnsureOutcome = { kind: 'crawled', cached };
    const s = summarize('example.com', outcome);
    expect(Object.keys(s).sort()).toEqual(ALLOWED);
    expect(s).toMatchObject({ outcome: 'crawled', status: 'ok', pages: 1, cacheHit: false });
    expect(JSON.stringify(s)).not.toContain('SECRET-BODY');
  });

  it('flags a hit with the cached expiry', () => {
    const s = summarize('example.com', { kind: 'hit', cached });
    expect(s.cacheHit).toBe(true);
    expect(s.expiresAt).toBe(cached.expiresAt);
  });

  it('summarizes pending with null status and zero pages', () => {
    const s = summarize('example.com', { kind: 'pending' });
    expect(Object.keys(s).sort()).toEqual(ALLOWED);
    expect(s).toMatchObject({ status: null, pages: 0, cacheHit: false, expiresAt: null });
  });
});

describe('crawl CLI missing argument', () => {
  it('prints usage and exits 1', () => {
    const r = spawnSync('npx tsx scripts/crawl.ts', {
      shell: true,
      encoding: 'utf8',
      timeout: 60_000,
      env: { ...process.env, PUBLIC_SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' },
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('Usage: npm run crawl -- <domain>');
    expect(r.stdout).toBe('');
  });
});
