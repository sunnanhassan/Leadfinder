// Usage: npm run crawl -- <domain>
// Reads PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from process.env (see scripts/local-env.mjs).
// Prints a JSON summary only: never page bodies or keys.
import { createClient } from '@supabase/supabase-js';
import { normalizeDomain } from '../src/lib/crawler/domain';
import { createRateLimiter } from '../src/lib/crawler/rate-limit';
import { ensureCrawled } from '../src/lib/crawler/service';
import { createSupabaseStore } from '../src/lib/crawler/supabase-store';
import { USER_AGENT } from '../src/lib/crawler/user-agent';
import { publicFetch } from '../src/lib/security/public-fetch';
import { createDohResolver } from '../src/lib/security/resolver';
import { summarize } from './crawl-summary';

async function main(): Promise<number> {
  const arg = process.argv[2];
  if (!arg) {
    console.error('Usage: npm run crawl -- <domain>');
    return 1;
  }
  const url = process.env.PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error('crawl: PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in the environment.');
    return 1;
  }
  let domain: string;
  try {
    domain = normalizeDomain(arg);
  } catch {
    console.error('crawl: invalid domain.');
    return 1;
  }

  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const now = () => Date.now();
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const resolver = createDohResolver();
  const outcome = await ensureCrawled(domain, {
    store: createSupabaseStore(client, now),
    crawl: {
      fetch: (target) => publicFetch(target, { resolver, userAgent: USER_AGENT }),
      limiter: createRateLimiter(now, sleep),
      now,
    },
    now,
    sleep,
  });
  console.log(JSON.stringify(summarize(domain, outcome), null, 2));
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`crawl: failed (${err instanceof Error ? err.message : 'unknown error'})`);
    process.exit(1);
  },
);
