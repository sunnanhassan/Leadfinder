import { createServerClient, type CookieOptions } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AstroCookies } from 'astro';
import { getRuntimeEnv } from '@/lib/config/runtime-env';

/** Thrown when the public Supabase settings are missing. The message never contains key material. */
export class SupabaseConfigError extends Error {
  constructor(missing: 'PUBLIC_SUPABASE_URL' | 'PUBLIC_SUPABASE_ANON_KEY') {
    super(`Supabase is not configured: ${missing} is missing`);
    this.name = 'SupabaseConfigError';
  }
}

function pick(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

/** Parses a Cookie header into name/value pairs. */
export function parseCookieHeader(header: string): { name: string; value: string }[] {
  return header
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const index = part.indexOf('=');
      return index === -1
        ? { name: part, value: '' }
        : { name: part.slice(0, index), value: part.slice(index + 1) };
    });
}

/** True when the Cookie header holds a Supabase auth session (sb-<ref>-auth-token, possibly chunked). */
export function hasSupabaseAuthCookie(header: string): boolean {
  return parseCookieHeader(header).some(({ name }) => /^sb-.+-auth-token(\.\d+)?$/.test(name));
}

/** Cookie-bound Supabase client for one request. Static env reads only (Vite dev forbids dynamic access). */
export function createSupabaseServerClient(cookies: AstroCookies, requestHeaders: Headers): SupabaseClient {
  const runtime = getRuntimeEnv();
  const url = pick(
    runtime?.PUBLIC_SUPABASE_URL,
    import.meta.env.PUBLIC_SUPABASE_URL,
    typeof process !== 'undefined' ? process.env?.PUBLIC_SUPABASE_URL : undefined
  );
  const anonKey = pick(
    runtime?.PUBLIC_SUPABASE_ANON_KEY,
    import.meta.env.PUBLIC_SUPABASE_ANON_KEY,
    typeof process !== 'undefined' ? process.env?.PUBLIC_SUPABASE_ANON_KEY : undefined
  );
  if (!url) throw new SupabaseConfigError('PUBLIC_SUPABASE_URL');
  if (!anonKey) throw new SupabaseConfigError('PUBLIC_SUPABASE_ANON_KEY');

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return parseCookieHeader(requestHeaders.get('cookie') ?? '');
      },
      setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
        for (const { name, value, options } of cookiesToSet) {
          cookies.set(name, value, {
            ...options,
            sameSite: 'lax',
            secure: import.meta.env.PROD,
            httpOnly: true,
            path: '/',
          });
        }
      },
    },
  });
}