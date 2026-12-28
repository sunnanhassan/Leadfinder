import type { SupabaseClient } from '@supabase/supabase-js';
import { InsufficientCreditsError, creditKeys, reserveCredits } from '../credits/ledger';
import { refundHold } from './holds';
import type { SearchQueue } from './queue';
import { createSearch, discardSearch, failSearch, getCategoryName, loadSearch, setReserved } from './store';
import { InvalidSearchError, type SearchRequest, type SearchSummary } from './types';

export interface StartDeps {
  client: SupabaseClient;
  queue: SearchQueue;
  /** Name of the configured provider, recorded on the search. */
  providerName: string;
}

/**
 * Starts a search: records it, holds the credits, and queues the work. Order matters:
 *   1. record the search (so a crash can never leave credits held for a search nobody knows about),
 *   2. hold credits (429 insufficient_credits before any provider call; the record is dropped),
 *   3. queue it (if that fails, release the hold and mark the search failed).
 * Throws InsufficientCreditsError, TooManyActiveSearchesError or InvalidSearchError for the caller to map.
 */
export async function startSearch(deps: StartDeps, userId: string, request: SearchRequest): Promise<SearchSummary> {
  const { client, queue } = deps;

  const categoryKey = request.exact_category_key ?? null;
  let keyword = request.keyword;
  if (categoryKey) {
    const name = await getCategoryName(client, categoryKey);
    if (!name) throw new InvalidSearchError('unknown_category');
    keyword = keyword ?? name;
  }
  if (!keyword) throw new InvalidSearchError('unknown_category');

  const searchId = await createSearch(client, {
    userId,
    keyword,
    exactCategoryKey: categoryKey,
    locationId: request.location_id,
    depth: request.depth,
    provider: deps.providerName,
  });

  let held: number;
  try {
    held = await reserveCredits(client, {
      userId,
      amount: request.depth,
      key: creditKeys.reserve(searchId),
      reference: `search ${searchId}`,
      // A depth-100 search may use whatever balance is left (1 to 99 credits).
      allowPartial: request.depth === 100,
    });
  } catch (err) {
    // The reserve may or may not have happened if this was not a clean "insufficient credits".
    if (!(err instanceof InsufficientCreditsError)) await refundHold(client, { userId, searchId }).catch(() => undefined);
    await discardSearch(client, searchId).catch(() => undefined);
    throw err;
  }

  try {
    await setReserved(client, searchId, held);
    await queue.enqueue({ searchId, attempt: 1 });
  } catch (err) {
    await refundHold(client, { userId, searchId }).catch(() => undefined);
    await failSearch(client, searchId, 'queue_unavailable', 'We could not start the search. You were not charged.').catch(() => undefined);
    throw err;
  }

  const job = await loadSearch(client, searchId);
  if (!job) throw new Error('search disappeared after creation');
  return {
    id: job.id,
    keyword: job.keyword,
    exact_category_key: job.exact_category_key,
    location_id: job.location_id,
    depth: job.depth,
    status: job.status,
    credits_reserved: job.credits_reserved,
    credits_charged: job.credits_charged,
    results_count: job.results_count,
    error_code: job.error_code,
    error_message: job.error_message,
    created_at: job.created_at,
    started_at: job.started_at,
    completed_at: job.completed_at,
  };
}
