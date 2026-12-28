import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

/**
 * Server-side credit operations. They call the SQL functions `credit_reserve` and `credit_settle`,
 * which are atomic, idempotent by key, and executable only by the service role.
 * Pass a service-role client (server only). Never import this from client code.
 */

const keySchema = z.string().min(1).max(200);
const reserveInput = z.object({
  userId: z.uuid(),
  amount: z.number().int().min(1).max(1_000_000),
  key: keySchema,
  reference: z.string().max(500).optional(),
  allowPartial: z.boolean().optional(),
});
const settleInput = z.object({
  userId: z.uuid(),
  reserveKey: keySchema,
  used: z.number().int().min(0).max(1_000_000),
  key: keySchema,
});

export type ReserveInput = z.input<typeof reserveInput>;
export type SettleInput = z.input<typeof settleInput>;

/** Thrown when the account cannot cover a reservation (maps to HTTP 429 insufficient_credits). */
export class InsufficientCreditsError extends Error {
  readonly code = 'insufficient_credits';
  constructor(
    readonly required: number,
    readonly available: number
  ) {
    super(`Not enough lead credits: ${required} required, ${available} available`);
    this.name = 'InsufficientCreditsError';
  }
}

/** Thrown for any other ledger failure. The message never contains user data. */
export class CreditLedgerError extends Error {
  constructor(
    readonly operation: 'reserve' | 'settle',
    readonly reason: string
  ) {
    super(`credit ${operation} failed: ${reason}`);
    this.name = 'CreditLedgerError';
  }
}

/** Idempotency keys for one job. Reusing a job id always yields the same keys, so retries are safe. */
export const creditKeys = {
  reserve: (jobId: string) => `job:${jobId}:reserve`,
  settle: (jobId: string) => `job:${jobId}:settle`,
};

type RpcError = { code?: string; message?: string; details?: string | null };

function parseInsufficient(error: RpcError, requested: number): InsufficientCreditsError {
  const match = /required (\d+), available (-?\d+)/.exec(error.details ?? '');
  return new InsufficientCreditsError(match ? Number(match[1]) : requested, match ? Number(match[2]) : 0);
}

/** Holds credits before a job. Returns how many were held (less than `amount` only with allowPartial). */
export async function reserveCredits(client: SupabaseClient, input: ReserveInput): Promise<number> {
  const v = reserveInput.parse(input);
  const { data, error } = await client.rpc('credit_reserve', {
    p_user: v.userId,
    p_amount: v.amount,
    p_key: v.key,
    p_reference: v.reference ?? null,
    p_allow_partial: v.allowPartial ?? false,
  });
  if (error) {
    if (error.message === 'insufficient_credits') throw parseInsufficient(error, v.amount);
    throw new CreditLedgerError('reserve', error.message ?? 'unknown');
  }
  if (typeof data !== 'number') throw new CreditLedgerError('reserve', 'unexpected response');
  return data;
}

/** Releases a hold and charges what was used (0 = full refund). Returns the credits charged. */
export async function settleCredits(client: SupabaseClient, input: SettleInput): Promise<number> {
  const v = settleInput.parse(input);
  const { data, error } = await client.rpc('credit_settle', {
    p_user: v.userId,
    p_reserve_key: v.reserveKey,
    p_used: v.used,
    p_key: v.key,
  });
  if (error) throw new CreditLedgerError('settle', error.message ?? 'unknown');
  if (typeof data !== 'number') throw new CreditLedgerError('settle', 'unexpected response');
  return data;
}

export interface ReservationOptions {
  userId: string;
  jobId: string;
  amount: number;
  allowPartial?: boolean;
  reference?: string;
}

/**
 * Reserve, run the work, then settle. `work` receives the credits held and returns how many it used.
 * If `work` throws, the reservation is released in full (used = 0) and the error is rethrown.
 * A failure to reserve never settles anything. Safe to retry with the same jobId.
 */
export async function runWithReservation<T extends { used: number }>(
  client: SupabaseClient,
  options: ReservationOptions,
  work: (held: number) => Promise<T>
): Promise<T & { held: number }> {
  const reserveKey = creditKeys.reserve(options.jobId);
  const settleKey = creditKeys.settle(options.jobId);
  const held = await reserveCredits(client, {
    userId: options.userId,
    amount: options.amount,
    key: reserveKey,
    reference: options.reference,
    allowPartial: options.allowPartial,
  });

  let outcome: T;
  try {
    outcome = await work(held);
  } catch (err) {
    await settleCredits(client, { userId: options.userId, reserveKey, used: 0, key: settleKey });
    throw err;
  }

  // A job can never be charged for more than it held.
  const used = Math.min(Math.max(0, Math.trunc(outcome.used)), held);
  await settleCredits(client, { userId: options.userId, reserveKey, used, key: settleKey });
  return { ...outcome, used, held };
}
