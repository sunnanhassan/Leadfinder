import type { APIRoute } from 'astro';
import { z } from 'zod';
import { json } from '@/lib/http';
import { SEARCH_COLUMNS } from '@/lib/jobs/types';

export const prerender = false;

/** Status of one of the signed-in user's searches. Other users' searches look like "not found". */
export const GET: APIRoute = async ({ params, locals }) => {
  if (!locals.supabase || !locals.user) return json({ error: 'unauthorized' }, 401);
  const id = z.uuid().safeParse(params.id);
  if (!id.success) return json({ error: 'not_found' }, 404);

  const { data, error } = await locals.supabase.from('searches').select(SEARCH_COLUMNS).eq('id', id.data).maybeSingle();
  if (error) return json({ error: 'lookup_failed' }, 500);
  if (!data) return json({ error: 'not_found' }, 404);
  return json({ search: data });
};