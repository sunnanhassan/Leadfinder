import { ProviderError } from './errors';
import type { Provider, ProviderSearchInput, ProviderSearchResult } from './types';

/** Reserves and corrects spend against a daily cap. The real one is atomic in Postgres. */
export interface BudgetPort {
  /** Adds amountUsd to today's total unless that would pass capUsd. Returns whether it was reserved. */
  tryReserve(provider: string, amountUsd: number, capUsd: number): Promise<boolean>;
  /** Adds deltaUsd (may be negative) to today's total. */
  adjust(provider: string, deltaUsd: number): Promise<void>;
}

/** Simple in-process budget for tests and local runs. Not shared between workers. */
export class InMemoryBudget implements BudgetPort {
  private spent = new Map<string, number>();

  async tryReserve(provider: string, amountUsd: number, capUsd: number): Promise<boolean> {
    const current = this.spent.get(provider) ?? 0;
    if (current + amountUsd > capUsd) return false;
    this.spent.set(provider, current + amountUsd);
    return true;
  }

  async adjust(provider: string, deltaUsd: number): Promise<void> {
    this.spent.set(provider, Math.max(0, (this.spent.get(provider) ?? 0) + deltaUsd));
  }

  total(provider: string): number {
    return this.spent.get(provider) ?? 0;
  }
}

export interface BudgetOptions {
  /** Most the provider may cost per UTC day. */
  capUsd: number;
  /** Worst-case cost of one page of 100 results. Used to reserve before the call. */
  costPer100Usd: number;
}

export function estimateCostUsd(depth: number, costPer100Usd: number): number {
  return Math.ceil(depth / 100) * costPer100Usd;
}

// After these the provider may still have billed us, so the reserved amount stays counted.
const KEEP_RESERVED_ON = new Set(['timeout', 'invalid_response']);

/**
 * Wraps a provider with the daily spend cap: reserve the worst case first, refuse when the cap
 * would be passed, then correct to the real cost. Failed calls give the reservation back.
 */
export function withBudget(inner: Provider, port: BudgetPort, options: BudgetOptions): Provider {
  if (!(options.capUsd > 0) || !(options.costPer100Usd >= 0)) {
    throw new ProviderError('config', 'Spend cap must be greater than zero');
  }
  return {
    name: inner.name,
    async search(input: ProviderSearchInput): Promise<ProviderSearchResult> {
      const estimate = estimateCostUsd(input.depth, options.costPer100Usd);
      const reserved = await port.tryReserve(inner.name, estimate, options.capUsd);
      if (!reserved) throw new ProviderError('budget_exceeded', 'Daily provider spend cap reached');

      let result: ProviderSearchResult;
      try {
        result = await inner.search(input);
      } catch (err) {
        const keep = err instanceof ProviderError && KEEP_RESERVED_ON.has(err.kind);
        if (!keep) await port.adjust(inner.name, -estimate).catch(() => undefined); // over-counting is the safe side
        throw err;
      }

      const actual = result.costUsd ?? estimate;
      if (actual !== estimate) await port.adjust(inner.name, actual - estimate).catch(() => undefined);
      return { ...result, costUsd: actual };
    },
  };
}
