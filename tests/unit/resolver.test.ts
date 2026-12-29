import { describe, expect, it } from 'vitest';
import { createDohResolver } from '@/lib/security/resolver';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('createDohResolver', () => {
  it('returns A and AAAA addresses', async () => {
    const dohFetch = (async (input: RequestInfo | URL) => {
      const u = new URL(String(input));
      expect(u.origin + u.pathname).toBe('https://cloudflare-dns.com/dns-query');
      return u.searchParams.get('type') === 'A'
        ? json({ Status: 0, Answer: [{ type: 5, data: 'alias.example.com.' }, { type: 1, data: '93.184.216.34' }] })
        : json({ Status: 0, Answer: [{ type: 28, data: '2606:2800:220:1::1' }] });
    }) as typeof fetch;
    const out = await createDohResolver(dohFetch).resolve('example.com');
    expect(out).toEqual(['93.184.216.34', '2606:2800:220:1::1']);
  });

  it('returns an empty list for NXDOMAIN', async () => {
    const dohFetch = (async () => json({ Status: 3 })) as typeof fetch;
    expect(await createDohResolver(dohFetch).resolve('nope.invalid')).toEqual([]);
  });

  it('rejects on a malformed body', async () => {
    const dohFetch = (async () => json({ Status: 'bad' })) as typeof fetch;
    await expect(createDohResolver(dohFetch).resolve('example.com')).rejects.toThrow();
    const notJson = (async () => new Response('<html>')) as typeof fetch;
    await expect(createDohResolver(notJson).resolve('example.com')).rejects.toThrow();
  });

  it('rejects on timeout', async () => {
    const dohFetch = ((_: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(new Error('aborted')));
      })) as typeof fetch;
    await expect(createDohResolver(dohFetch, 20).resolve('example.com')).rejects.toThrow('aborted');
  });
});
