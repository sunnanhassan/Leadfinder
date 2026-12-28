import { afterAll, describe, expect, it } from 'vitest';
import { asRole, balanceOf, cleanup, committedAs, createUser, ledger, sql } from './helpers';

afterAll(cleanup);

const reserve = (user: string, amount: number, key: string, partial = false) =>
  committedAs('service_role', null, (tx) => tx`select public.credit_reserve(${user}, ${amount}, ${key}, null, ${partial}) as held`).then((r) => r[0].held as number);

const settle = (user: string, reserveKey: string, used: number, key: string) =>
  committedAs('service_role', null, (tx) => tx`select public.credit_settle(${user}, ${reserveKey}, ${used}, ${key}) as charged`).then((r) => r[0].charged as number);

describe('credit_reserve', () => {
  it('holds credits and replays the same key without holding twice', async () => {
    const u = await createUser();
    expect(await reserve(u, 40, 'search:1:reserve')).toBe(40);
    expect(await balanceOf(u)).toBe(60);
    expect(await reserve(u, 40, 'search:1:reserve')).toBe(40);
    expect(await balanceOf(u)).toBe(60);
  });

  it('fails with insufficient_credits and writes nothing', async () => {
    const u = await createUser();
    const err = await reserve(u, 150, 'search:big:reserve').catch((e) => e);
    expect(err).toMatchObject({ code: 'P0001', message: 'insufficient_credits', detail: 'required 150, available 100' });
    expect(await balanceOf(u)).toBe(100);
    expect(await ledger(u)).toHaveLength(1);
  });

  it('holds the whole balance when partial is allowed, and still fails at zero', async () => {
    const u = await createUser();
    await reserve(u, 70, 'search:a:reserve');
    expect(await reserve(u, 100, 'search:b:reserve', true)).toBe(30);
    expect(await balanceOf(u)).toBe(0);
    await expect(reserve(u, 100, 'search:c:reserve', true)).rejects.toMatchObject({ message: 'insufficient_credits' });
  });

  it('rejects bad input and unknown users', async () => {
    const u = await createUser();
    await expect(reserve(u, 0, 'k')).rejects.toMatchObject({ message: 'invalid_input' });
    await expect(reserve(u, -5, 'k')).rejects.toMatchObject({ message: 'invalid_input' });
    await expect(reserve('00000000-0000-0000-0000-000000000000', 5, 'k')).rejects.toMatchObject({ message: 'unknown_user' });
  });

  it('refuses a key that already belongs to another kind of entry', async () => {
    const u = await createUser();
    await expect(reserve(u, 5, 'signup-grant')).rejects.toMatchObject({ message: 'idempotency_key_conflict' });
  });

  it('never lets parallel reservations push the balance below zero', async () => {
    const u = await createUser();
    const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => reserve(u, 30, `search:p${i}:reserve`)));
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(3);
    expect(failed).toHaveLength(7);
    expect(await balanceOf(u)).toBe(10);
  });
});

describe('credit_settle', () => {
  it('charges the used amount and refunds the rest', async () => {
    const u = await createUser();
    await reserve(u, 50, 'search:2:reserve');
    expect(await settle(u, 'search:2:reserve', 20, 'search:2:settle')).toBe(20);
    expect(await balanceOf(u)).toBe(80);
    expect((await ledger(u)).filter((r) => r.entry_type !== 'grant').map((r) => [r.entry_type, r.amount])).toEqual(
      expect.arrayContaining([['reserve', -50], ['refund', 50], ['charge', -20]])
    );
  });

  it('refunds everything when nothing was used (failed job)', async () => {
    const u = await createUser();
    await reserve(u, 50, 'search:3:reserve');
    expect(await settle(u, 'search:3:reserve', 0, 'search:3:settle')).toBe(0);
    expect(await balanceOf(u)).toBe(100);
    expect((await ledger(u)).some((r) => r.entry_type === 'charge')).toBe(false);
  });

  it('does not double charge or double refund on a replay', async () => {
    const u = await createUser();
    await reserve(u, 50, 'search:4:reserve');
    await settle(u, 'search:4:reserve', 30, 'search:4:settle');
    expect(await settle(u, 'search:4:reserve', 30, 'search:4:settle')).toBe(30);
    expect(await settle(u, 'search:4:reserve', 0, 'search:4:settle')).toBe(30);
    expect(await balanceOf(u)).toBe(70);
    expect(await ledger(u)).toHaveLength(4);
  });

  it('settles only once when called in parallel', async () => {
    const u = await createUser();
    await reserve(u, 60, 'search:5:reserve');
    const results = await Promise.all(Array.from({ length: 6 }, () => settle(u, 'search:5:reserve', 25, 'search:5:settle')));
    expect(new Set(results)).toEqual(new Set([25]));
    expect(await balanceOf(u)).toBe(75);
    expect((await ledger(u)).filter((r) => r.entry_type === 'charge')).toHaveLength(1);
  });

  it('rejects using more than was reserved and unknown reservations', async () => {
    const u = await createUser();
    await reserve(u, 10, 'search:6:reserve');
    await expect(settle(u, 'search:6:reserve', 11, 'search:6:settle')).rejects.toMatchObject({ message: 'used_exceeds_reserved' });
    await expect(settle(u, 'search:nope:reserve', 1, 'search:nope:settle')).rejects.toMatchObject({ message: 'reservation_not_found' });
    expect(await balanceOf(u)).toBe(90);
  });
});

describe('free credit expiry', () => {
  async function backdatedUser(): Promise<string> {
    const u = await createUser();
    // Replace the live signup grant with one that was issued 40 days ago and expired 12 days ago.
    await sql`delete from public.credit_ledger where user_id = ${u}`;
    await sql`insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key, created_at, expires_at)
      values (${u}, 'grant', 100, 'old-grant', now() - interval '40 days', now() - interval '12 days')`;
    return u;
  }
  const sweep = (u: string) => committedAs('service_role', null, (tx) => tx`select public.credit_expire_due(${u}) as forfeited`).then((r) => r[0].forfeited as number);

  it('does nothing while the grant is still valid', async () => {
    const u = await createUser();
    expect(await sweep(u)).toBe(0);
    expect(await balanceOf(u)).toBe(100);
  });

  it('forfeits an expired grant that was never used', async () => {
    const u = await backdatedUser();
    expect(await sweep(u)).toBe(100);
    expect(await balanceOf(u)).toBe(0);
  });

  it('forfeits only the unspent part, and a second sweep changes nothing', async () => {
    const u = await backdatedUser();
    await sql`insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key, created_at)
      values (${u}, 'charge', -30, 'old-charge', now() - interval '35 days')`;
    expect(await sweep(u)).toBe(70);
    expect(await balanceOf(u)).toBe(0);
    expect(await sweep(u)).toBe(0);
    expect(await ledger(u)).toHaveLength(3);
  });

  it('spends the expiring grant first, so a later non-expiring grant is kept', async () => {
    const u = await backdatedUser();
    await sql`insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key, created_at)
      values (${u}, 'charge', -30, 'old-charge', now() - interval '35 days'),
             (${u}, 'grant', 500, 'addon', now() - interval '20 days')`;
    expect(await sweep(u)).toBe(70);
    expect(await balanceOf(u)).toBe(500);
  });

  it('does not revive an expired grant when credits are spent after it expired', async () => {
    const u = await backdatedUser();
    await sql`insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key, created_at)
      values (${u}, 'grant', 500, 'addon', now() - interval '20 days'),
             (${u}, 'charge', -60, 'late-charge', now() - interval '5 days')`;
    expect(await sweep(u)).toBe(100);
    expect(await balanceOf(u)).toBe(440);
  });

  it('is applied automatically by reserve, so expired credits cannot be spent', async () => {
    const u = await backdatedUser();
    await expect(reserve(u, 10, 'search:exp:reserve')).rejects.toMatchObject({ message: 'insufficient_credits', detail: 'required 10, available 0' });
  });
});

describe('who may call what', () => {
  it('keeps reserve and settle away from signed-in users and anon', async () => {
    const u = await createUser();
    await expect(asRole('authenticated', u, (tx) => tx`select public.credit_reserve(${u}, 1, 'self', null, false)`)).rejects.toMatchObject({ code: '42501' });
    await expect(asRole('authenticated', u, (tx) => tx`select public.credit_settle(${u}, 'self', 0, 'self')`)).rejects.toMatchObject({ code: '42501' });
    await expect(asRole('anon', null, (tx) => tx`select public.credit_reserve(${u}, 1, 'anon', null, false)`)).rejects.toMatchObject({ code: '42501' });
  });

  it('lets a user refresh only their own balance', async () => {
    const a = await createUser();
    const b = await createUser();
    const own = await asRole('authenticated', a, (tx) => tx`select public.credit_balance_fresh() as balance`);
    expect(own[0].balance).toBe(100);
    await expect(asRole('authenticated', a, (tx) => tx`select public.credit_expire_due(${b})`)).rejects.toMatchObject({ message: 'forbidden' });
  });
});
