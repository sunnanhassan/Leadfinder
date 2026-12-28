import type { SupabaseClient } from '@supabase/supabase-js';
import { CreditLedgerError, creditKeys, settleCredits } from '../credits/ledger';

/**
 * Gives back everything held for a search (a full refund). Safe to call twice, and a no-op when
 * nothing was ever held. Any other ledger failure is thrown so the caller can retry.
 */
export async function refundHold(client: SupabaseClient, input: { userId: string; searchId: string }): Promise<void> {
  try {
    await settleCredits(client, {
      userId: input.userId,
      reserveKey: creditKeys.reserve(input.searchId),
      used: 0,
      key: creditKeys.settle(input.searchId),
    });
  } catch (err) {
    if (err instanceof CreditLedgerError && err.reason === 'reservation_not_found') return;
    throw err;
  }
}
