import { z } from 'zod';
import { getRuntimeEnv } from '../config/runtime-env';
import { withBudget, type BudgetPort } from './budget';
import { DataForSeoProvider } from './dataforseo';
import { ProviderError } from './errors';
import { FakeProvider } from './fake';
import type { Provider } from './types';

export * from './types';
export { ProviderError, type ProviderErrorKind } from './errors';
export { filterExactCategory } from './normalize';

const envSchema = z.object({
  PROVIDER: z.enum(['fake', 'dataforseo']).default('fake'),
  DATAFORSEO_LOGIN: z.string().optional(),
  DATAFORSEO_PASSWORD: z.string().optional(),
  PROVIDER_DAILY_SPEND_CAP_USD: z.coerce.number().positive().optional(),
  // Worst-case price of one page of 100 results. Conservative until measured on a live account.
  PROVIDER_COST_PER_100_USD: z.coerce.number().positive().default(0.01),
});

export type ProviderEnv = Partial<Record<keyof z.input<typeof envSchema>, string | undefined>>;

/** Reads provider settings from Worker vars/secrets, then process.env. Never from import.meta.env. */
export function readProviderEnv(): ProviderEnv {
  const runtime = getRuntimeEnv();
  const pick = (key: keyof z.input<typeof envSchema>): string | undefined => {
    const fromRuntime = runtime?.[key];
    if (typeof fromRuntime === 'string' && fromRuntime.trim()) return fromRuntime.trim();
    const fromProcess = typeof process !== 'undefined' ? process.env?.[key] : undefined;
    return fromProcess?.trim() || undefined;
  };
  return {
    PROVIDER: pick('PROVIDER'),
    DATAFORSEO_LOGIN: pick('DATAFORSEO_LOGIN'),
    DATAFORSEO_PASSWORD: pick('DATAFORSEO_PASSWORD'),
    PROVIDER_DAILY_SPEND_CAP_USD: pick('PROVIDER_DAILY_SPEND_CAP_USD'),
    PROVIDER_COST_PER_100_USD: pick('PROVIDER_COST_PER_100_USD'),
  };
}

export interface CreateProviderOptions {
  /** Required for a paid provider. Pass `supabaseBudgetPort()` in production. */
  budget?: BudgetPort;
  fetch?: typeof fetch;
}

/**
 * Builds the configured provider. A paid provider can only be created together with credentials,
 * an explicit daily spend cap and a budget port, so it can never run uncapped.
 */
export function createProvider(env: ProviderEnv, options: CreateProviderOptions = {}): Provider {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) throw new ProviderError('config', `Invalid provider settings: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`);
  const settings = parsed.data;

  if (settings.PROVIDER === 'fake') return new FakeProvider();

  if (!settings.DATAFORSEO_LOGIN || !settings.DATAFORSEO_PASSWORD) {
    throw new ProviderError('config', 'PROVIDER=dataforseo needs DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD');
  }
  if (!settings.PROVIDER_DAILY_SPEND_CAP_USD) {
    throw new ProviderError('config', 'PROVIDER=dataforseo needs PROVIDER_DAILY_SPEND_CAP_USD (a daily cap in USD)');
  }
  if (!options.budget) {
    throw new ProviderError('config', 'A paid provider needs a budget port to enforce the daily spend cap');
  }
  const inner = new DataForSeoProvider({ login: settings.DATAFORSEO_LOGIN, password: settings.DATAFORSEO_PASSWORD, fetch: options.fetch });
  return withBudget(inner, options.budget, {
    capUsd: settings.PROVIDER_DAILY_SPEND_CAP_USD,
    costPer100Usd: settings.PROVIDER_COST_PER_100_USD,
  });
}
