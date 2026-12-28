import type { SupabaseClient } from '@supabase/supabase-js';
import { creditKeys, settleCredits } from '../credits/ledger';
import { ProviderError } from '../providers/errors';
import { filterExactCategory } from '../providers/normalize';
import type { Provider, SearchDepth } from '../providers/types';
import { refundHold } from './holds';
import { failSearch, finishSearch, loadSearch, markSearching, storeResults } from './store';
import type { SearchMessage, SearchOutcome } from './types';

export interface ProcessDeps {
  client: SupabaseClient;
  provider: Provider;
  /** Attempts before a failing search is given up and refunded. Default 3. */
  maxAttempts?: number;
  /** Seconds to wait before attempt n+1. Default 15, 60, 180. */
  retryDelaySeconds?: (attempt: number) => number;
}

const DONE: SearchOutcome = { done: true };
const DEFAULT_DELAYS = [15, 60, 180];

/**
 * Runs one search end to end: ask the provider, store the results, charge for what was found and
 * refund the rest of the hold. Every step is safe to repeat, so a crash or a duplicate message at
 * any point only repeats work and never double charges:
 *   - results are stored once (search_store_results is idempotent),
 *   - once results are stored the provider is never called again,
 *   - settlement is idempotent by key.
 * A failed search is refunded in full. A search that fails after its results were stored is
 * retried instead of refunded, because the customer already has the data.
 */
export async function processSearch(deps: ProcessDeps, message: SearchMessage): Promise<SearchOutcome> {
  const { client, provider } = deps;
  const search = await loadSearch(client, message.searchId);
  if (!search || search.status === 'completed' || search.status === 'failed') return DONE;

  let resultsStored = search.status === 'enriching';
  try {
    let stored = search.results_count ?? 0;

    if (!resultsStored) {
      if (search.credits_reserved <= 0) throw new ProviderError('config', 'No credits are held for this search');
      await markSearching(client, search.id, message.attempt);

      const result = await provider.search({
        keyword: search.keyword,
        depth: search.depth as SearchDepth,
        location: {
          id: search.location.id,
          name: search.location.name,
          regionName: search.location.region_name,
          countryCode: search.location.country_code,
          providerCode: search.location.provider_code,
          latitude: search.location.latitude,
          longitude: search.location.longitude,
        },
      });

      let businesses = result.businesses;
      if (search.category) businesses = filterExactCategory(businesses, search.category.display_name);
      // Never store more than was paid for (a partial hold covers fewer than `depth` results).
      businesses = businesses.slice(0, search.credits_reserved);

      stored = await storeResults(client, search.id, businesses, result.costUsd);
      resultsStored = true;
    }

    const charged = await settleCredits(client, {
      userId: search.user_id,
      reserveKey: creditKeys.reserve(search.id),
      used: Math.min(stored, search.credits_reserved),
      key: creditKeys.settle(search.id),
    });
    await finishSearch(client, search.id, charged);
    return DONE;
  } catch (err) {
    return handleFailure(deps, search.id, search.user_id, message, err, resultsStored);
  }
}

async function handleFailure(
  deps: ProcessDeps,
  searchId: string,
  userId: string,
  message: SearchMessage,
  err: unknown,
  resultsStored: boolean
): Promise<SearchOutcome> {
  const maxAttempts = deps.maxAttempts ?? 3;
  const delays = deps.retryDelaySeconds ?? ((attempt: number) => DEFAULT_DELAYS[Math.min(attempt - 1, DEFAULT_DELAYS.length - 1)]);
  const providerError = err instanceof ProviderError ? err : null;
  // Provider problems that retrying cannot fix fail at once; everything else is treated as transient.
  const retryable = providerError ? providerError.retryable : true;

  if (resultsStored) {
    // The customer already has results: keep trying to settle. Never refund these.
    if (message.attempt < maxAttempts * 3) return { retry: true, delaySeconds: delays(message.attempt) };
    console.error('search settlement keeps failing; leaving it for the sweeper');
    return DONE;
  }

  if (retryable && message.attempt < maxAttempts) return { retry: true, delaySeconds: delays(message.attempt) };

  try {
    await refundHold(deps.client, { userId, searchId });
    await failSearch(deps.client, searchId, providerError?.kind ?? 'internal', providerError?.message ?? 'The search failed. You were not charged.');
    return DONE;
  } catch {
    // Could not refund right now (for example the database is down): try again later.
    return { retry: true, delaySeconds: 60 };
  }
}
