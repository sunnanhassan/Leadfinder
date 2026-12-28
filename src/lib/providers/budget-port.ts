import type { SupabaseClient } from '@supabase/supabase-js';
import { getServiceClient } from '../supabase/service-client';
import { ProviderError } from './errors';
import type { BudgetPort } from './budget';

const round6 = (value: number) => Math.round(value * 1_000_000) / 1_000_000;

/** Daily spend cap stored in Postgres, shared by every worker (see provider_budget_* functions). */
export function supabaseBudgetPort(client: SupabaseClient = getServiceClient()): BudgetPort {
  return {
    async tryReserve(provider, amountUsd, capUsd) {
      const { data, error } = await client.rpc('provider_budget_try_spend', {
        p_provider: provider,
        p_amount: round6(amountUsd),
        p_cap: round6(capUsd),
      });
      if (error) throw new ProviderError('config', 'Could not check the provider spend cap');
      return data === true;
    },
    async adjust(provider, deltaUsd) {
      const { error } = await client.rpc('provider_budget_adjust', { p_provider: provider, p_delta: round6(deltaUsd) });
      if (error) throw new ProviderError('config', 'Could not update the provider spend');
    },
  };
}
