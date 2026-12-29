import { formatLocation, type SearchStatusName } from './format';

/** Browser-side client for the search API. Takes fetch as a parameter so tests can fake it. */

export interface SearchSummary {
  id: string;
  keyword: string;
  exact_category_key: string | null;
  location_id: number;
  depth: number;
  status: SearchStatusName;
  credits_reserved: number;
  credits_charged: number | null;
  results_count: number | null;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
  /** Present on list and detail responses (not on the one returned when a search starts). */
  location?: { name: string; region_code: string | null } | null;
}

export interface ResultRow {
  rank: number;
  id: string;
  name: string;
  category: string | null;
  phone: string | null;
  website: string | null;
  domain: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  rating: number | null;
  review_count: number | null;
  is_claimed: boolean | null;
}

export interface StartInput {
  keyword: string;
  exactCategoryKey: string | null;
  locationId: number;
  depth: 100 | 300 | 500 | 700;
}

export type StartResult = { ok: true; search: SearchSummary } | { ok: false; code: string; message: string };

type Fetch = typeof fetch;

/** Plain-language messages for each error the API can return. */
export function describeStartError(status: number, body: { error?: string; required?: number; available?: number } | null): { code: string; message: string } {
  const code = body?.error ?? 'search_failed';
  switch (code) {
    case 'insufficient_credits':
      return { code, message: `Not enough credits: this search needs up to ${body?.required ?? '?'} and you have ${body?.available ?? 0}. Try a smaller depth.` };
    case 'too_many_active_searches':
      return { code, message: 'You already have 3 searches running. Wait for one to finish.' };
    case 'search_unavailable':
      return { code, message: 'Searching is not available right now. Try again in a few minutes.' };
    case 'unknown_location':
      return { code, message: 'That location was not found. Pick one from the list.' };
    case 'unknown_category':
    case 'invalid_request':
      return { code, message: 'Enter a niche and pick a location from the list.' };
    case 'unauthorized':
      return { code, message: 'Your session ended. Sign in again.' };
    default:
      return { code, message: status >= 500 ? 'Something went wrong on our side. You were not charged. Try again.' : 'The search could not be started.' };
  }
}

async function readJson<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export async function startSearch(input: StartInput, fetchImpl: Fetch = fetch): Promise<StartResult> {
  let response: Response;
  try {
    response = await fetchImpl('/api/searches', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        keyword: input.keyword.trim() || undefined,
        exact_category_key: input.exactCategoryKey,
        location_id: input.locationId,
        depth: input.depth,
      }),
    });
  } catch {
    return { ok: false, code: 'network', message: 'Could not reach the server. Check your connection.' };
  }
  const body = await readJson<{ search?: SearchSummary; error?: string; required?: number; available?: number }>(response);
  if (response.ok && body?.search) return { ok: true, search: body.search };
  return { ok: false, ...describeStartError(response.status, body) };
}

export async function fetchSearch(id: string, fetchImpl: Fetch = fetch): Promise<SearchSummary | null> {
  try {
    const response = await fetchImpl(`/api/searches/${encodeURIComponent(id)}`, { headers: { accept: 'application/json' } });
    if (!response.ok) return null;
    return (await readJson<{ search: SearchSummary }>(response))?.search ?? null;
  } catch {
    return null;
  }
}

export async function fetchResults(id: string, offset = 0, limit = 50, fetchImpl: Fetch = fetch): Promise<{ results: ResultRow[]; total: number } | null> {
  try {
    const response = await fetchImpl(`/api/searches/${encodeURIComponent(id)}/results?limit=${limit}&offset=${offset}`, { headers: { accept: 'application/json' } });
    if (!response.ok) return null;
    const body = await readJson<{ results: ResultRow[]; total: number }>(response);
    return body ? { results: body.results ?? [], total: body.total ?? 0 } : null;
  } catch {
    return null;
  }
}

export async function listSearches(limit = 10, fetchImpl: Fetch = fetch): Promise<SearchSummary[]> {
  try {
    const response = await fetchImpl(`/api/searches?limit=${limit}`, { headers: { accept: 'application/json' } });
    if (!response.ok) return [];
    return (await readJson<{ searches: SearchSummary[] }>(response))?.searches ?? [];
  } catch {
    return [];
  }
}

/** "plumber · Austin, TX" style label for a history row. */
export function searchTitle(search: Pick<SearchSummary, 'keyword' | 'location'>): string {
  return search.location ? `${search.keyword} · ${formatLocation(search.location.name, search.location.region_code)}` : search.keyword;
}