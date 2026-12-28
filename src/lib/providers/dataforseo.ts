import { z } from 'zod';
import { ProviderError } from './errors';
import { dedupeBusinesses, normalizeDomain, normalizeWebsite } from './normalize';
import { providerSearchInputSchema, type Business, type Provider, type ProviderLocation, type ProviderSearchInput, type ProviderSearchResult } from './types';

/**
 * DataForSEO "Google Maps SERP, Live, Advanced" adapter.
 * Docs: https://docs.dataforseo.com/v3/serp/google/maps/live/advanced/
 *
 * The response shape below follows the published docs and has NOT been checked against a live
 * account yet. Run `npm run test:live` with real credentials once to confirm (see tests/live).
 */

const ENDPOINT_PATH = '/v3/serp/google/maps/live/advanced';
const COUNTRY_NAME = { US: 'United States', CA: 'Canada' } as const;

const text = z.string().nullish();
const num = z.number().nullish();
// CIDs are numeric strings, but accept numbers defensively.
const idLike = z.union([z.string(), z.number()]).nullish().transform((v) => (v == null || v === '' ? null : String(v)));

const itemSchema = z.object({
  type: z.string(),
  rank_group: z.number().nullish(),
  title: z.string().trim().min(1),
  domain: text,
  url: text,
  phone: text,
  address: text,
  address_info: z.object({ city: text, zip: text, region: text, country_code: text }).nullish(),
  category: text,
  additional_categories: z.array(z.string()).nullish(),
  rating: z.object({ value: num, votes_count: num }).nullish(),
  rating_distribution: z.record(z.string(), z.number()).nullish(),
  latitude: num,
  longitude: num,
  cid: idLike,
  place_id: idLike,
  is_claimed: z.boolean().nullish(),
  main_image: text,
  total_photos: num,
  snippet: text,
  work_hours: z.object({ current_status: text, timetable: z.unknown().optional() }).nullish(),
});

const envelopeSchema = z.object({
  status_code: z.number(),
  status_message: text,
  cost: num,
  tasks: z.array(
    z.object({
      status_code: z.number(),
      status_message: text,
      cost: num,
      result: z.array(z.object({ items: z.array(z.unknown()).nullish() })).nullish(),
    })
  ),
});

type Item = z.infer<typeof itemSchema>;

export interface DataForSeoOptions {
  login: string;
  password: string;
  baseUrl?: string;
  languageCode?: string;
  timeoutMs?: number;
  maxAttempts?: number;
  /** Injected for tests. */
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

/** Location fields for the request: provider code when mapped, otherwise the documented name format. */
export function locationParams(location: ProviderLocation): { location_code: number } | { location_name: string } {
  if (location.providerCode) return { location_code: location.providerCode };
  // shortcut: GeoNames names can differ from DataForSEO's list (for example "New York City"); map provider_code to fix.
  return { location_name: `${location.name},${location.regionName},${COUNTRY_NAME[location.countryCode]}` };
}

function statusToError(status: number, message: string | null | undefined): ProviderError {
  const suffix = message ? `: ${message}` : '';
  if (status === 40202 || status === 429) return new ProviderError('rate_limit', `Provider rate limit${suffix}`, status);
  if (status >= 40200 && status < 40300) return new ProviderError('quota', `Provider account has insufficient funds${suffix}`, status);
  if (status >= 40100 && status < 40200) return new ProviderError('auth', `Provider rejected the credentials${suffix}`, status);
  if (status >= 40000 && status < 50000) return new ProviderError('bad_request', `Provider rejected the request${suffix}`, status);
  return new ProviderError('upstream', `Provider failed${suffix}`, status);
}

function toBusiness(item: Item): Business | null {
  if (item.type !== 'maps_search') return null;
  const placeId = item.place_id ?? null;
  const cid = item.cid ?? null;
  if (!placeId && !cid) return null; // no identity, cannot de-duplicate or store
  const website = normalizeWebsite(item.url);
  return {
    placeId,
    cid,
    name: item.title.trim(),
    category: item.category?.trim() || null,
    additionalCategories: item.additional_categories ?? [],
    phone: item.phone?.trim() || null,
    website,
    domain: normalizeDomain(item.domain) ?? normalizeDomain(website),
    address: item.address?.trim() || null,
    city: item.address_info?.city ?? null,
    region: item.address_info?.region ?? null,
    postalCode: item.address_info?.zip ?? null,
    countryCode: item.address_info?.country_code ?? null,
    latitude: item.latitude ?? null,
    longitude: item.longitude ?? null,
    rating: item.rating?.value ?? null,
    reviewCount: item.rating?.votes_count ?? null,
    ratingDistribution: item.rating_distribution ?? null,
    isClaimed: item.is_claimed ?? null,
    rank: item.rank_group ?? null,
    mainImage: item.main_image ?? null,
    totalPhotos: item.total_photos ?? null,
    snippet: item.snippet ?? null,
    workHours: item.work_hours ? { currentStatus: item.work_hours.current_status ?? null, timetable: item.work_hours.timetable ?? null } : null,
  };
}

/** Parses a response body into businesses. Exported for tests. */
export function parseMapsResponse(body: unknown): ProviderSearchResult {
  const envelope = envelopeSchema.safeParse(body);
  if (!envelope.success) throw new ProviderError('invalid_response', 'Provider response did not match the expected shape');
  const { status_code, status_message, tasks } = envelope.data;
  if (status_code !== 20000) throw statusToError(status_code, status_message);

  const task = tasks[0];
  if (!task) throw new ProviderError('invalid_response', 'Provider response has no task');
  if (task.status_code !== 20000) throw statusToError(task.status_code, task.status_message);

  const rawItems = task.result?.[0]?.items ?? [];
  const businesses: Business[] = [];
  let dropped = 0;
  for (const raw of rawItems) {
    const parsed = itemSchema.safeParse(raw);
    const business = parsed.success ? toBusiness(parsed.data) : null;
    if (business) businesses.push(business);
    else dropped += 1;
  }
  // If every item was unusable the provider changed its format: fail loudly instead of returning nothing.
  if (rawItems.length > 0 && businesses.length === 0) {
    throw new ProviderError('invalid_response', 'None of the provider items matched the expected shape');
  }
  const unique = dedupeBusinesses(businesses);
  return {
    businesses: unique,
    rawCount: rawItems.length,
    droppedCount: dropped + (businesses.length - unique.length),
    costUsd: envelope.data.cost ?? task.cost ?? null,
  };
}

/** Best-effort read of the provider's status_message from an error response. Never throws. */
async function readStatusMessage(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { status_message?: unknown };
    return typeof body.status_message === 'string' ? body.status_message.replace(/\s+/g, ' ').trim().slice(0, 150) : null;
  } catch {
    return null;
  }
}

export class DataForSeoProvider implements Provider {
  readonly name = 'dataforseo';
  private readonly authHeader: string;
  private readonly url: string;
  private readonly languageCode: string;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: DataForSeoOptions) {
    if (!options.login || !options.password) throw new ProviderError('config', 'DataForSEO login and password are required');
    this.authHeader = `Basic ${btoa(`${options.login}:${options.password}`)}`;
    this.url = `${options.baseUrl ?? 'https://api.dataforseo.com'}${ENDPOINT_PATH}`;
    this.languageCode = options.languageCode ?? 'en';
    this.timeoutMs = options.timeoutMs ?? 90_000;
    this.maxAttempts = Math.max(1, options.maxAttempts ?? 3);
    // Wrap the global fetch: calling it as `this.fetchImpl(...)` would pass our object as `this`,
    // which Cloudflare Workers rejects with "Illegal invocation".
    this.fetchImpl = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async search(input: ProviderSearchInput): Promise<ProviderSearchResult> {
    const parsed = providerSearchInputSchema.safeParse(input);
    if (!parsed.success) throw new ProviderError('bad_request', 'Invalid search input');
    const { keyword, location, depth } = parsed.data;
    const body = JSON.stringify([{ keyword, language_code: this.languageCode, depth, ...locationParams(location) }]);

    let lastError: ProviderError | undefined;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      try {
        return parseMapsResponse(await this.post(body));
      } catch (err) {
        if (!(err instanceof ProviderError)) throw err;
        lastError = err;
        if (!err.retryable || attempt === this.maxAttempts) throw err;
        const backoff = err.retryAfterSeconds ? Math.min(err.retryAfterSeconds, 30) * 1000 : 500 * 2 ** (attempt - 1);
        await this.sleep(backoff);
      }
    }
    throw lastError ?? new ProviderError('upstream', 'Provider call failed');
  }

  private async post(body: string): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.url, {
        method: 'POST',
        headers: { authorization: this.authHeader, 'content-type': 'application/json', accept: 'application/json' },
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('timeout', 'Provider did not answer in time');
      // Safe diagnostic only: a short error code such as ECONNRESET, never the message (it may echo URLs or headers).
      const rawCode = (err as { cause?: { code?: unknown } })?.cause?.code ?? name;
      const code = typeof rawCode === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(rawCode) ? rawCode : 'unknown';
      throw new ProviderError('upstream', `Could not reach the provider (${code})`);
    }

    if (response.status === 401 || response.status === 403) {
      // The provider explains itself (for example "verify your account"). Its status_message holds no secrets.
      const reason = await readStatusMessage(response);
      throw new ProviderError('auth', `Provider rejected the credentials${reason ? `: ${reason}` : ''}`, response.status);
    }
    if (response.status === 402) throw new ProviderError('quota', 'Provider account has insufficient funds', response.status);
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get('retry-after'));
      throw new ProviderError('rate_limit', 'Provider rate limit', 429, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined);
    }
    if (response.status >= 500) throw new ProviderError('upstream', 'Provider failed', response.status);
    if (!response.ok) throw new ProviderError('bad_request', 'Provider rejected the request', response.status);

    try {
      return await response.json();
    } catch {
      throw new ProviderError('invalid_response', 'Provider returned a body that is not JSON', response.status);
    }
  }
}
