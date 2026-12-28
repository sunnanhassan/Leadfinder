/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    /** Cookie-bound Supabase client. Set only when the request carries an auth session. */
    supabase: import('@supabase/supabase-js').SupabaseClient | null;
    /** Verified user (checked with Supabase Auth on every request), or null. */
    user: import('@supabase/supabase-js').User | null;
    /** Cloudflare execution context (set by the adapter) for background work after the response. */
    cfContext?: { waitUntil(promise: Promise<unknown>): void };
  }
}
/** Minimal typing for the Workers runtime module (vars and secrets only). */
declare module 'cloudflare:workers' {
  export const env: Record<string, unknown>;
}
