import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  CreditLedgerError,
  InsufficientCreditsError,
  creditKeys,
  reserveCredits,
  runWithReservation,
  settleCredits,
} from '@/lib/credits/ledger';

const USER = '11111111-1111-4111-8111-111111111111';

type RpcResult = { data: unknown; error: { code?: string; message?: string; details?: string } | null };

/** Fake client: answers each rpc call from a handler and records calls. */
function fakeClient(handler: (name: string, args: Record<string, unknown>) => RpcResult) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    return handler(name, args);
  });
  return { client: { rpc } as unknown as SupabaseClient, calls };
}

describe('reserveCredits', () => {
  it('sends the right arguments and returns the credits held', async () => {
    const { client, calls } = fakeClient(() => ({ data: 100, error: null }));
    await expect(reserveCredits(client, { userId: USER, amount: 100, key: 'k1', allowPartial: true })).resolves.toBe(100);
    expect(calls[0]).toEqual({
      name: 'credit_reserve',
      args: { p_user: USER, p_amount: 100, p_key: 'k1', p_reference: null, p_allow_partial: true },
    });
  });

  it('maps insufficient_credits to a typed error with the numbers', async () => {
    const { client } = fakeClient(() => ({
      data: null,
      error: { code: 'P0001', message: 'insufficient_credits', details: 'required 300, available 40' },
    }));
    const err = await reserveCredits(client, { userId: USER, amount: 300, key: 'k' }).catch((e) => e);
    expect(err).toBeInstanceOf(InsufficientCreditsError);
    expect(err).toMatchObject({ code: 'insufficient_credits', required: 300, available: 40 });
  });

  it('wraps other database errors without leaking details', async () => {
    const { client } = fakeClient(() => ({ data: null, error: { message: 'unknown_user', details: 'secret detail' } }));
    const err = await reserveCredits(client, { userId: USER, amount: 5, key: 'k' }).catch((e) => e);
    expect(err).toBeInstanceOf(CreditLedgerError);
    expect(String(err.message)).not.toContain('secret detail');
  });

  it.each([
    { userId: 'not-a-uuid', amount: 5, key: 'k' },
    { userId: USER, amount: 0, key: 'k' },
    { userId: USER, amount: 1.5, key: 'k' },
    { userId: USER, amount: 5, key: '' },
  ])('rejects invalid input before calling the database: %j', async (input) => {
    const { client, calls } = fakeClient(() => ({ data: 1, error: null }));
    await expect(reserveCredits(client, input)).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe('runWithReservation', () => {
  function ledgerFake(options: { held?: number } = {}) {
    return fakeClient((name) => (name === 'credit_reserve' ? { data: options.held ?? 100, error: null } : { data: 0, error: null }));
  }

  it('settles with the amount the work reports', async () => {
    const { client, calls } = ledgerFake();
    const result = await runWithReservation(client, { userId: USER, jobId: 'j1', amount: 100 }, async () => ({ used: 42, rows: 42 }));
    expect(result).toMatchObject({ used: 42, held: 100, rows: 42 });
    expect(calls.map((c) => c.name)).toEqual(['credit_reserve', 'credit_settle']);
    expect(calls[1].args).toMatchObject({ p_reserve_key: creditKeys.reserve('j1'), p_used: 42, p_key: creditKeys.settle('j1') });
  });

  it('passes the held amount to the work (partial reservation)', async () => {
    const { client } = ledgerFake({ held: 30 });
    const work = vi.fn(async (held: number) => ({ used: held }));
    await runWithReservation(client, { userId: USER, jobId: 'j2', amount: 100, allowPartial: true }, work);
    expect(work).toHaveBeenCalledWith(30);
  });

  it('never charges more than was held', async () => {
    const { client, calls } = ledgerFake({ held: 30 });
    const result = await runWithReservation(client, { userId: USER, jobId: 'j3', amount: 100 }, async () => ({ used: 500 }));
    expect(result.used).toBe(30);
    expect(calls[1].args.p_used).toBe(30);
  });

  it('refunds in full and rethrows when the work fails', async () => {
    const { client, calls } = ledgerFake();
    await expect(
      runWithReservation(client, { userId: USER, jobId: 'j4', amount: 100 }, async () => {
        throw new Error('provider down');
      })
    ).rejects.toThrow('provider down');
    expect(calls.map((c) => c.name)).toEqual(['credit_reserve', 'credit_settle']);
    expect(calls[1].args.p_used).toBe(0);
  });

  it('does not run the work or settle when the reservation fails', async () => {
    const { client, calls } = fakeClient(() => ({
      data: null,
      error: { message: 'insufficient_credits', details: 'required 100, available 0' },
    }));
    const work = vi.fn(async () => ({ used: 1 }));
    await expect(runWithReservation(client, { userId: USER, jobId: 'j5', amount: 100 }, work)).rejects.toBeInstanceOf(InsufficientCreditsError);
    expect(work).not.toHaveBeenCalled();
    expect(calls.map((c) => c.name)).toEqual(['credit_reserve']);
  });

  it('uses stable keys per job so a retry reuses the same reservation', async () => {
    expect(creditKeys.reserve('abc')).toBe(creditKeys.reserve('abc'));
    expect(creditKeys.reserve('abc')).not.toBe(creditKeys.settle('abc'));
  });
});

describe('settleCredits', () => {
  it('surfaces ledger errors as CreditLedgerError', async () => {
    const { client } = fakeClient(() => ({ data: null, error: { message: 'reservation_not_found' } }));
    await expect(settleCredits(client, { userId: USER, reserveKey: 'r', used: 1, key: 's' })).rejects.toBeInstanceOf(CreditLedgerError);
  });
});
