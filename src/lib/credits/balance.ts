import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Spendable credits for the signed-in user. `public.credit_balance_fresh()` first forfeits any
 * expired, unspent free credits, then returns the ledger sum. Read-only from the caller's view.
 */
export async function getCreditBalance(supabase: SupabaseClient): Promise<number> {
  const { data, error } = await supabase.rpc('credit_balance_fresh');
  if (error) throw new Error(`credit_balance_fresh failed: ${error.message}`);
  if (typeof data !== 'number') throw new Error('credit_balance_fresh returned an unexpected value');
  return data;
}
