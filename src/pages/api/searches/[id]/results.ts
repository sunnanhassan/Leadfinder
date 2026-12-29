import type { APIRoute } from 'astro';
import { z } from 'zod';
import { json } from '@/lib/http';
import { queryToObject } from '@/lib/lookup/schemas';

export const prerender = false;

const query = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

const BUSINESS_COLUMNS = 'id, name, category, phone, website, domain, address, city, region, postal_code, rating, review_count, is_claimed';

/**
 * The businesses a search found, best rank first. Read through RLS with the user's own client, so
 * another user's search id answers 404 exactly like an id that does not exist.
 */
export const GET: APIRoute = async ({ params, url, locals }) => {
  if (!locals.supabase || !locals.user) return json({ error: 'unauthorized' }, 401);
  const id = z.uuid().safeParse(params.id);
  if (!id.success) return json({ error: 'not_found' }, 404);
  const parsed = query.safeParse(queryToObject(url.searchParams));
  if (!parsed.success) return json({ error: 'invalid_query' }, 400);
  const { limit, offset } = parsed.data;

  const search = await locals.supabase.from('searches').select('id').eq('id', id.data).maybeSingle();
  if (search.error) return json({ error: 'lookup_failed' }, 500);
  if (!search.data) return json({ error: 'not_found' }, 404);

  const { data, error, count } = await locals.supabase
    .from('search_results')
    .select(`rank, business:businesses(${BUSINESS_COLUMNS})`, { count: 'exact' })
    .eq('search_id', id.data)
    .order('rank', { ascending: true })
    .range(offset, offset + limit - 1);
  if (error) return json({ error: 'lookup_failed' }, 500);

  const rows = (data ?? []) as unknown as { rank: number; business: Record<string, unknown> | null }[];
  const results = rows.filter((row) => row.business).map((row) => ({ rank: row.rank, ...row.business }));
  return json({ results, total: count ?? results.length, limit, offset });
};