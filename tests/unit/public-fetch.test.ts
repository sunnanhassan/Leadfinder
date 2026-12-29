import { afterEach, describe, expect, it, vi } from 'vitest';
import { publicFetch, PublicFetchError } from '../../src/lib/security/public-fetch';
import type { Resolver } from '../../src/lib/security/resolver';
import { USER_AGENT } from '../../src/lib/crawler/user-agent';

const html = (body = '<html>ok</html>') =>
  new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
const redirect = (location: string, status = 302) =>
  new Response(null, { status, headers: { location } });

function publicResolver(log?: string[]): Resolver {
  return {
    resolve: async (host: string) => {
      log?.push(`resolve:${host}`);
      return ['93.184.216.34'];
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('publicFetch', () => {
  it('resolves the host before calling fetch', async () => {
    const log: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      log.push(`fetch:${String(url)}`);
      return html();
    }) as unknown as typeof fetch;
    await publicFetch('https://example.com/', { resolver: publicResolver(log), fetchImpl });
    expect(log).toEqual(['resolve:example.com', 'fetch:https://example.com/']);
  });

  it('uses redirect: manual, sends the User-Agent and no Cookie header', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => html());
    await publicFetch('https://example.com/', {
      resolver: publicResolver(),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const init = fetchImpl.mock.calls[0]![1] as RequestInit;
    expect(init.redirect).toBe('manual');
    expect(init.credentials).toBeUndefined();
    const headers = new Headers(init.headers);
    expect(headers.get('user-agent')).toBe(USER_AGENT);
    expect(headers.has('cookie')).toBe(false);
  });

  it('rejects a redirect loop A -> B -> A', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url) === 'https://a.example.com/'
        ? redirect('https://b.example.com/')
        : redirect('https://a.example.com/'),
    );
    await expect(
      publicFetch('https://a.example.com/', {
        resolver: publicResolver(),
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'redirect_loop' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('rejects a redirect to the metadata address without fetching it', async () => {
    const fetchImpl = vi.fn(async () => redirect('http://169.254.169.254/latest/meta-data/'));
    const err = await publicFetch('https://example.com/', {
      resolver: publicResolver(),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PublicFetchError);
    expect((err as PublicFetchError).code).toBe('blocked_address');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('aborts and rejects with timeout when the server never answers', async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const p = publicFetch('https://example.com/', {
      resolver: publicResolver(),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      timeoutMs: 5000,
    });
    const assertion = expect(p).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(5000);
    await assertion;
  });

  it('returns finalUrl, status, contentType, body and truncated on success', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url) === 'https://example.com/'
        ? redirect('/home')
        : html('<html>hello</html>'),
    );
    const result = await publicFetch('https://example.com/', {
      resolver: publicResolver(),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toEqual({
      finalUrl: 'https://example.com/home',
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<html>hello</html>',
      truncated: false,
    });
  });
});
