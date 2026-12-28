import type { APIRoute } from 'astro';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const prerender = false;

export const POST: APIRoute = async ({ request, cookies, redirect }) => {
  try {
    const supabase = createSupabaseServerClient(cookies, request.headers);
    await supabase.auth.signOut();
  } catch {
    // Config or network failure: the session cookies are still cleared by the redirect below.
  }
  return redirect('/login', 303);
};