import type { SupabaseClient } from '@supabase/supabase-js';
import { createProvider, readProviderEnv } from '../providers';
import { supabaseBudgetPort } from '../providers/budget-port';
import type { Provider } from '../providers/types';
import { getServiceClient } from '../supabase/service-client';
import { processSearch } from './process-search';
import { InlineSearchQueue, type SearchQueue } from './queue';

export interface JobRuntime {
  client: SupabaseClient;
  provider: Provider;
  queue: SearchQueue;
  providerName: string;
}

/**
 * Wires the service-role client, the configured provider (with its daily spend cap) and the queue.
 * Throws when the server is not configured (for example no service role key); callers answer 503.
 * This is the only place the service-role client is created for search jobs.
 */
export function getJobRuntime(waitUntil?: (work: Promise<unknown>) => void): JobRuntime {
  const client = getServiceClient();
  const provider = createProvider(readProviderEnv(), { budget: supabaseBudgetPort(client) });
  const queue = new InlineSearchQueue(
    (message) => processSearch({ client, provider }, message),
    // Without waitUntil the work simply continues detached from the request.
    waitUntil ?? ((work) => void work)
  );
  return { client, provider, queue, providerName: provider.name };
}