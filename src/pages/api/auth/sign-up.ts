import type { APIRoute } from 'astro';
import { safeNextPath } from '@/lib/auth/redirect';
import { credentialsSchema } from '@/lib/auth/schemas';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const prerender = false;

export const POST: APIRoute = async ({ request, cookies, redirect }) => {
  const form = await request.formData();
  const next = safeNextPath(form.get('next'));
  const back = (code: string) => redirect(`/signup?error=${code}&next=${encodeURIComponent(next)}`, 303);

  const parsed = credentialsSchema.safeParse({ email: form.get('email'), password: form.get('password') });
  if (!parsed.success) return back('invalid_input');

  try {
    const supabase = createSupabaseServerClient(cookies, request.headers);
    const { data, error } = await supabase.auth.signUp(parsed.data);
    if (error) return back('signup_failed');
    // With email confirmation on, there is no session yet.
    if (!data.session) return redirect('/login?notice=check_email', 303);
  } catch {
    return back('server_error');
  }
  return redirect(next, 303);
};