import type { APIRoute } from 'astro';
import { isGoogleAuthEnabled } from '@/lib/auth/config';
import { safeNextPath } from '@/lib/auth/redirect';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const prerender = false;

export const POST: APIRoute = async ({ request, cookies, redirect, url }) => {
  if (!isGoogleAuthEnabled()) return redirect('/login?error=oauth_unavailable', 303);
  const form = await request.formData();
  const next = safeNextPath(form.get('next'));
  try {
    const supabase = createSupabaseServerClient(cookies, request.headers);
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${url.origin}/auth/callback?next=${encodeURIComponent(next)}` },
    });
    if (error || !data.url) return redirect('/login?error=oauth_failed', 303);
    return redirect(data.url, 303);
  } catch {
    return redirect('/login?error=server_error', 303);
  }
};