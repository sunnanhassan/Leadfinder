import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Spendable credits for the signed-in user: the sum of non-expired ledger entries, computed by
 * `public.credit_balance()` (SECURITY INVOKER, so RLS limits it to the caller's rows).
 * Read-only. Reserve, charge and refund arrive in Task 4.
 */
export async function getCreditBalance(supabase: SupabaseClient): Promise<number> {
  const { data, error } = await supabase.rpc('credit_balance');
  if (error) throw new Error(`credit_balance failed: ${error.message}`);
  if (typeof data !== 'number') throw new Error('credit_balance returned an unexpected value');
  return data;
}