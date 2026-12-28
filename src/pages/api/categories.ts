import type { APIRoute } from 'astro';
import { json } from '@/lib/http';
import { categoryQuerySchema, queryToObject } from '@/lib/lookup/schemas';

export const prerender = false;

/** Category lookup for the search form. Signed-in users only (enforced by middleware and RLS). */
export const GET: APIRoute = async ({ url, locals }) => {
  if (!locals.supabase || !locals.user) return json({ error: 'unauthorized' }, 401);

  const parsed = categoryQuerySchema.safeParse(queryToObject(url.searchParams));
  if (!parsed.success) return json({ error: 'invalid_query', issues: parsed.error.issues.map((i) => i.path.join('.')) }, 400);

  const { data, error } = await locals.supabase.rpc('search_categories', { p_query: parsed.data.q, p_limit: parsed.data.limit });
  if (error) return json({ error: 'lookup_failed' }, 500);
  return json({ categories: data ?? [] });
};