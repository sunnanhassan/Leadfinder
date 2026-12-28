import { execFileSync } from 'node:child_process';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { assertLocalDatabaseUrl } from '../setup/production-db-guard';

/**
 * A service-role client for the LOCAL Supabase stack, built from `supabase status`.
 * Refuses anything that is not a local address. Test-only: never use this pattern in app code.
 */
export function localServiceClient(): SupabaseClient {
  const raw = execFileSync('npx', ['supabase', 'status', '-o', 'env'], { encoding: 'utf8', shell: process.platform === 'win32' });
  const env = Object.fromEntries(
    raw
      .split(/\r?\n/)
      .map((line) => line.match(/^([A-Z0-9_]+)="?(.*?)"?$/))
      .filter((m): m is RegExpMatchArray => Boolean(m))
      .map((m) => [m[1], m[2]])
  );
  const url = env.API_URL;
  const key = env.SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Local Supabase is not running. Start it with: npm run db:start');
  assertLocalDatabaseUrl(url);
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
