import { afterAll, describe, expect, it } from 'vitest';
import { asRole, cleanup, createUser, sql } from './helpers';

afterAll(cleanup);

describe('row level security', () => {
  it('is enabled on every public table', async () => {
    const rows = await sql`select tablename from pg_tables where schemaname = 'public' and not rowsecurity`;
    expect(rows.map((r) => r.tablename)).toEqual([]);
  });

  it('hides profiles and the ledger from anon', async () => {
    await expect(asRole('anon', null, (tx) => tx`select * from public.profiles`)).rejects.toMatchObject({ code: '42501' });
    await expect(asRole('anon', null, (tx) => tx`select * from public.credit_ledger`)).rejects.toMatchObject({ code: '42501' });
  });

  it("does not show one user another user's rows", async () => {
    const a = await createUser();
    const b = await createUser();
    const profiles = await asRole('authenticated', a, (tx) => tx`select id from public.profiles`);
    expect(profiles.map((r) => r.id)).toEqual([a]);
    const ledger = await asRole('authenticated', a, (tx) => tx`select user_id from public.credit_ledger`);
    expect(ledger.every((r) => r.user_id === a)).toBe(true);
    expect(ledger.some((r) => r.user_id === b)).toBe(false);
  });

  it('lets users change only their display name', async () => {
    const a = await createUser();
    const updated = await asRole('authenticated', a, (tx) => tx`update public.profiles set display_name = 'Ada' where id = ${a} returning display_name`);
    expect(updated[0].display_name).toBe('Ada');
    await expect(
      asRole('authenticated', a, (tx) => tx`update public.profiles set email = 'x@example.com' where id = ${a}`)
    ).rejects.toMatchObject({ code: '42501' });
  });
});

describe('credit ledger table', () => {
  it('grants 100 credits that expire in 28 days when a user signs up', async () => {
    const a = await createUser();
    const rows = await sql`select entry_type, amount, idempotency_key, expires_at from public.credit_ledger where user_id = ${a}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entry_type: 'grant', amount: 100, idempotency_key: 'signup-grant' });
    const days = (new Date(rows[0].expires_at).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(27.9);
    expect(days).toBeLessThan(28.1);
    const balance = await asRole('authenticated', a, (tx) => tx`select public.credit_balance() as balance`);
    expect(balance[0].balance).toBe(100);
  });

  it('rejects a repeated idempotency key', async () => {
    const a = await createUser();
    await expect(
      sql`insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key) values (${a}, 'grant', 100, 'signup-grant')`
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('rejects a non-positive grant and a grant that is already expired', async () => {
    const a = await createUser();
    await expect(
      sql`insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key) values (${a}, 'grant', -5, 'bad-grant')`
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      sql`insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key, expires_at) values (${a}, 'grant', 5, 'dead-grant', now() - interval '1 day')`
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('cannot be written to by signed-in users', async () => {
    const a = await createUser();
    await expect(
      asRole('authenticated', a, (tx) => tx`insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key) values (${a}, 'grant', 999, 'self-grant')`)
    ).rejects.toMatchObject({ code: '42501' });
    await expect(asRole('authenticated', a, (tx) => tx`update public.credit_ledger set amount = 999 where user_id = ${a}`)).rejects.toMatchObject({ code: '42501' });
    await expect(asRole('authenticated', a, (tx) => tx`delete from public.credit_ledger where user_id = ${a}`)).rejects.toMatchObject({ code: '42501' });
  });
});
