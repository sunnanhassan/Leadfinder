import type { APIRoute } from 'astro';
import { json } from '@/lib/http';
import { locationQuerySchema, queryToObject } from '@/lib/lookup/schemas';

export const prerender = false;

/** Location lookup for the search form. Signed-in users only (enforced by middleware and RLS). */
export const GET: APIRoute = async ({ url, locals }) => {
  if (!locals.supabase || !locals.user) return json({ error: 'unauthorized' }, 401);

  const parsed = locationQuerySchema.safeParse(queryToObject(url.searchParams));
  if (!parsed.success) return json({ error: 'invalid_query', issues: parsed.error.issues.map((i) => i.path.join('.')) }, 400);
  const { q, country, kind, limit } = parsed.data;

  const { data, error } = await locals.supabase.rpc('search_locations', {
    p_query: q,
    p_country: country ?? null,
    p_kinds: [kind],
    p_limit: limit,
  });
  if (error) return json({ error: 'lookup_failed' }, 500);
  return json({ locations: data ?? [] });
};