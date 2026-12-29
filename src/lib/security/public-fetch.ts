import { USER_AGENT } from '../crawler/user-agent';
import { isBlockedAddress, parseHostLiteral } from './ip';
import { createDohResolver, type Resolver } from './resolver';

export type PublicFetchErrorCode =
  | 'bad_scheme'
  | 'blocked_address'
  | 'resolve_failed'
  | 'too_many_redirects'
  | 'redirect_loop'
  | 'timeout'
  | 'unsupported_content_type'
  | 'google_host'
  | 'network';

export class PublicFetchError extends Error {
  readonly code: PublicFetchErrorCode;
  constructor(code: PublicFetchErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'PublicFetchError';
    this.code = code;
  }
}

export interface PublicFetchOptions {
  resolver?: Resolver;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
}

export interface PublicFetchResult {
  finalUrl: string;
  status: number;
  contentType: string;
  body: string;
  truncated: boolean;
}

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_BYTES = 512 * 1024;
const DEFAULT_MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const ALLOWED_TYPES = new Set(['text/html', 'application/xhtml+xml', 'text/plain']);

// google.<tld>, google.co.<cc>, google.com.<cc>, any subdomain of them, and Maps short links.
const GOOGLE_HOST_RE = /(^|\.)google\.(com?\.)?[a-z]{2,3}$/;
const GOOGLE_SHORT_HOSTS = new Set(['maps.app.goo.gl', 'goo.gl']);

function isGoogleHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  return GOOGLE_HOST_RE.test(h) || GOOGLE_SHORT_HOSTS.has(h);
}

function mediaType(contentType: string): string {
  return (contentType.split(';')[0] ?? '').trim().toLowerCase();
}

/** Scheme, Google-host, IP-literal and resolver checks for one hop. */
async function checkUrl(url: URL, resolver: Resolver): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new PublicFetchError('bad_scheme');
  }
  if (isGoogleHost(url.hostname)) throw new PublicFetchError('google_host');

  const literal = parseHostLiteral(url.hostname);
  if (literal.kind !== 'name') {
    if (isBlockedAddress(literal.value)) throw new PublicFetchError('blocked_address');
    return;
  }

  let addresses: string[];
  try {
    addresses = await resolver.resolve(literal.value);
  } catch {
    throw new PublicFetchError('resolve_failed');
  }
  if (addresses.length === 0) throw new PublicFetchError('resolve_failed');
  if (addresses.some((a) => isBlockedAddress(a))) throw new PublicFetchError('blocked_address');
}

async function readCapped(
  res: Response,
  maxBytes: number,
): Promise<{ body: string; truncated: boolean }> {
  if (!res.body) return { body: '', truncated: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    if (total + value.byteLength > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - total));
      total = maxBytes;
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  return { body: new TextDecoder('utf-8').decode(bytes), truncated };
}

async function discard(res: Response): Promise<void> {
  await res.body?.cancel().catch(() => undefined);
}

export async function publicFetch(
  rawUrl: string,
  opts: PublicFetchOptions = {},
): Promise<PublicFetchResult> {
  const resolver = opts.resolver ?? createDohResolver();
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = opts.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const userAgent = opts.userAgent ?? USER_AGENT;

  let current: URL;
  try {
    current = new URL(rawUrl);
  } catch {
    throw new PublicFetchError('bad_scheme');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const visited = new Set<string>([current.href]);
  let redirects = 0;

  try {
    for (;;) {
      await checkUrl(current, resolver);

      // shortcut: DNS rebinding gap. We validate the DoH answer, then fetch() resolves the
      // name again. Workers cannot connect to private ranges, so the residual risk is small.
      let res: Response;
      try {
        res = await fetchImpl(current.href, {
          method: 'GET',
          redirect: 'manual',
          headers: { 'User-Agent': userAgent, Accept: 'text/html,text/plain' },
          signal: controller.signal,
        });
      } catch (err) {
        if (controller.signal.aborted) throw new PublicFetchError('timeout');
        throw new PublicFetchError('network', err instanceof Error ? err.message : undefined);
      }

      if (REDIRECT_STATUSES.has(res.status)) {
        const location = res.headers.get('location');
        await discard(res);
        if (!location) throw new PublicFetchError('network', 'redirect_without_location');
        if (redirects >= maxRedirects) throw new PublicFetchError('too_many_redirects');
        redirects++;
        let next: URL;
        try {
          next = new URL(location, current);
        } catch {
          throw new PublicFetchError('bad_scheme');
        }
        if (visited.has(next.href)) throw new PublicFetchError('redirect_loop');
        visited.add(next.href);
        current = next;
        continue;
      }

      const contentType = res.headers.get('content-type') ?? '';
      if (!ALLOWED_TYPES.has(mediaType(contentType))) {
        await discard(res);
        throw new PublicFetchError('unsupported_content_type');
      }

      try {
        const { body, truncated } = await readCapped(res, maxBytes);
        return { finalUrl: current.href, status: res.status, contentType, body, truncated };
      } catch (err) {
        if (controller.signal.aborted) throw new PublicFetchError('timeout');
        throw new PublicFetchError('network', err instanceof Error ? err.message : undefined);
      }
    }
  } finally {
    clearTimeout(timer);
  }
}
