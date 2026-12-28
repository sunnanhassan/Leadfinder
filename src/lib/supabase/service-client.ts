/**
 * Server-only Supabase service-role client. It bypasses RLS.
 *
 * Import it only from the modules allowlisted in eslint.config.js. Never import it from client
 * code or pages; scripts/check-bundle.mjs fails the build if the key leaks into a client bundle.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getRuntimeEnv } from '../config/runtime-env';

/** Thrown when the service role settings are missing. The message never contains key material. */
export class ServiceClientConfigError extends Error {
  constructor(missing: 'PUBLIC_SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY') {
    super(`Service client is not configured: ${missing} is missing`);
    this.name = 'ServiceClientConfigError';
  }
}

function pick(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

/** Creates a service-role client with session persistence off. Throws ServiceClientConfigError if unset. */
export function getServiceClient(): SupabaseClient {
  const runtime = getRuntimeEnv();
  // Static reads only: Vite's dev module runner throws on dynamic import.meta.env access.
  const url = pick(
    runtime?.PUBLIC_SUPABASE_URL,
    import.meta.env.PUBLIC_SUPABASE_URL,
    typeof process !== 'undefined' ? process.env?.PUBLIC_SUPABASE_URL : undefined
  );
  // Secret: runtime-only. Never read it through import.meta.env (Vite inlines that at build time).
  const key = pick(runtime?.SUPABASE_SERVICE_ROLE_KEY, typeof process !== 'undefined' ? process.env?.SUPABASE_SERVICE_ROLE_KEY : undefined);
  if (!url) throw new ServiceClientConfigError('PUBLIC_SUPABASE_URL');
  if (!key) throw new ServiceClientConfigError('SUPABASE_SERVICE_ROLE_KEY');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
