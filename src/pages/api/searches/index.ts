import type { APIRoute } from 'astro';
import { z } from 'zod';
import { InsufficientCreditsError } from '@/lib/credits/ledger';
import { json } from '@/lib/http';
import { getJobRuntime } from '@/lib/jobs/runtime';
import { startSearch } from '@/lib/jobs/start-search';
import { InvalidSearchError, SEARCH_COLUMNS, TooManyActiveSearchesError, searchRequestSchema } from '@/lib/jobs/types';
import { queryToObject } from '@/lib/lookup/schemas';

export const prerender = false;

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  status: z.enum(['queued', 'searching', 'enriching', 'completed', 'failed']).optional(),
});

/** Starts a search. Responds 202 with the search; poll GET /api/searches/:id for progress. */
export const POST: APIRoute = async ({ request, locals }) => {
  if (!locals.user) return json({ error: 'unauthorized' }, 401);
  if (!request.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    return json({ error: 'unsupported_media_type' }, 415);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }
  const parsed = searchRequestSchema.safeParse(body);
  if (!parsed.success) return json({ error: 'invalid_request', issues: parsed.error.issues.map((i) => i.path.join('.') || i.message) }, 400);

  let runtime;
  try {
    runtime = getJobRuntime(locals.cfContext ? (work) => locals.cfContext!.waitUntil(work) : undefined);
  } catch (err) {
    console.error('search runtime unavailable:', err instanceof Error ? err.name : 'unknown error');
    return json({ error: 'search_unavailable' }, 503);
  }

  try {
    const search = await startSearch({ client: runtime.client, queue: runtime.queue, providerName: runtime.providerName }, locals.user.id, parsed.data);
    return json({ search }, 202);
  } catch (err) {
    if (err instanceof InsufficientCreditsError) return json({ error: 'insufficient_credits', required: err.required, available: err.available }, 429);
    if (err instanceof TooManyActiveSearchesError) return json({ error: err.code }, 429);
    if (err instanceof InvalidSearchError) return json({ error: err.code }, 400);
    console.error('start search failed:', err instanceof Error ? err.name : 'unknown error');
    return json({ error: 'search_failed' }, 500);
  }
};

/** The signed-in user's recent searches, newest first. Read through RLS with the user's own client. */
export const GET: APIRoute = async ({ url, locals }) => {
  if (!locals.supabase || !locals.user) return json({ error: 'unauthorized' }, 401);
  const parsed = listQuery.safeParse(queryToObject(url.searchParams));
  if (!parsed.success) return json({ error: 'invalid_query' }, 400);

  let query = locals.supabase.from('searches').select(SEARCH_COLUMNS).order('created_at', { ascending: false }).limit(parsed.data.limit);
  if (parsed.data.status) query = query.eq('status', parsed.data.status);
  const { data, error } = await query;
  if (error) return json({ error: 'lookup_failed' }, 500);
  return json({ searches: data ?? [] });
};