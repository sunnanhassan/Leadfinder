import { defineMiddleware } from 'astro:middleware';
import {
  createSupabaseServerClient,
  hasSupabaseAuthCookie,
} from '@/lib/supabase/server';

/** Paths reachable without a session. Everything else requires sign-in. */
const PUBLIC_EXACT = new Set(['/login', '/signup', '/auth/callback', '/favicon.svg']);
const PUBLIC_PREFIXES = ['/api/auth/', '/_astro/'];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_EXACT.has(pathname) || PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function applySecurityHeaders(response: Response): Response {
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  response.headers.set('X-Frame-Options', 'DENY');
  if (import.meta.env.PROD) {
    response.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  }
  // shortcut: no Content-Security-Policy yet (inline theme script needs a hash), add in Task 18.
  return response;
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname, search } = context.url;
  context.locals.supabase = null;
  context.locals.user = null;

  // Verify the session with Supabase Auth (not just the cookie) only when a session cookie exists.
  if (hasSupabaseAuthCookie(context.request.headers.get('cookie') ?? '')) {
    try {
      const supabase = createSupabaseServerClient(context.cookies, context.request.headers);
      const { data, error } = await supabase.auth.getUser();
      if (!error && data.user) {
        context.locals.supabase = supabase;
        context.locals.user = data.user;
      }
    } catch (err) {
      // Config or network failure: treat the request as signed out and never leak details.
      console.error('auth check failed:', err instanceof Error ? err.name : 'unknown error');
    }
  }

  if (!context.locals.user && !isPublicPath(pathname)) {
    if (pathname.startsWith('/api/')) {
      return applySecurityHeaders(
        new Response(JSON.stringify({ error: 'unauthorized' }), {
          status: 401,
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
        })
      );
    }
    const next = encodeURIComponent(`${pathname}${search}`);
    return applySecurityHeaders(context.redirect(`/login?next=${next}`, 302));
  }
  if (context.locals.user && (pathname === '/login' || pathname === '/signup')) {
    return applySecurityHeaders(context.redirect('/dashboard', 302));
  }

  return applySecurityHeaders(await next());
});