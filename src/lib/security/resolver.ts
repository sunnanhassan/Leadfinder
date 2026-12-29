import { z } from 'zod';

export interface Resolver {
  resolve(host: string): Promise<string[]>;
}

const DOH_ENDPOINT = 'https://cloudflare-dns.com/dns-query';
const DOH_TIMEOUT_MS = 3000;
const TYPE_A = 1;
const TYPE_AAAA = 28;

const dohResponseSchema = z.object({
  Status: z.number().int(),
  Answer: z
    .array(z.object({ type: z.number().int(), data: z.string() }))
    .optional(),
});

async function query(
  dohFetch: typeof fetch,
  host: string,
  type: 'A' | 'AAAA',
  timeoutMs: number,
): Promise<string[]> {
  const wanted = type === 'A' ? TYPE_A : TYPE_AAAA;
  const url = `${DOH_ENDPOINT}?name=${encodeURIComponent(host)}&type=${type}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await dohFetch(url, {
      headers: { Accept: 'application/dns-json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`doh_http_${res.status}`);
    const parsed = dohResponseSchema.parse(await res.json());
    // 0 = NOERROR, 3 = NXDOMAIN (no addresses); anything else is a resolver failure.
    if (parsed.Status === 3) return [];
    if (parsed.Status !== 0) throw new Error(`doh_status_${parsed.Status}`);
    return (parsed.Answer ?? []).filter((a) => a.type === wanted).map((a) => a.data);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Cloudflare DNS-over-HTTPS resolver (A + AAAA). Rejects on timeout, HTTP error,
 * malformed body or SERVFAIL-like status so callers fail closed. An empty array
 * means the name has no addresses (e.g. NXDOMAIN).
 * `dohFetch` only ever targets the fixed DoH endpoint.
 */
export function createDohResolver(
  dohFetch: typeof fetch = fetch,
  timeoutMs: number = DOH_TIMEOUT_MS,
): Resolver {
  return {
    async resolve(host: string): Promise<string[]> {
      const [v4, v6] = await Promise.all([
        query(dohFetch, host, 'A', timeoutMs),
        query(dohFetch, host, 'AAAA', timeoutMs),
      ]);
      return [...v4, ...v6];
    },
  };
}
