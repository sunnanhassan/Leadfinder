import type { APIRoute } from 'astro';
import { safeNextPath } from '@/lib/auth/redirect';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const prerender = false;

/** OAuth (PKCE) return URL: exchanges the code for a session cookie. */
export const GET: APIRoute = async ({ request, cookies, redirect, url }) => {
  const code = url.searchParams.get('code');
  const next = safeNextPath(url.searchParams.get('next'));
  if (!code) return redirect('/login?error=oauth_failed', 303);
  try {
    const supabase = createSupabaseServerClient(cookies, request.headers);
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) return redirect('/login?error=oauth_failed', 303);
  } catch {
    return redirect('/login?error=server_error', 303);
  }
  return redirect(next, 303);
};