import { getRuntimeEnv } from '../config/runtime-env';

/**
 * Google sign-in is offered only when PUBLIC_GOOGLE_AUTH_ENABLED is "true". Set it only after the
 * Google provider is configured in Supabase, otherwise the button leads to an error page.
 * Static env reads only (Vite's dev module runner forbids dynamic import.meta.env access).
 */
export function isGoogleAuthEnabled(): boolean {
  const candidates: unknown[] = [
    getRuntimeEnv()?.PUBLIC_GOOGLE_AUTH_ENABLED,
    import.meta.env.PUBLIC_GOOGLE_AUTH_ENABLED,
    typeof process !== 'undefined' ? process.env?.PUBLIC_GOOGLE_AUTH_ENABLED : undefined,
  ];
  const value = candidates.find((v): v is string => typeof v === 'string' && v.trim() !== '');
  return value?.trim().toLowerCase() === 'true';
}