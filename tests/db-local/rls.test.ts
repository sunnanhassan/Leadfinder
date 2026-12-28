import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { localDatabaseUrl } from '../setup/production-db-guard';

const sql = postgres(localDatabaseUrl(), { max: 4, onnotice: () => {} });

class Rollback extends Error {}

/** Runs fn inside a transaction as a given role, then rolls everything back. */
async function asRole<T>(role: 'anon' | 'authenticated', uid: string | null, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  let result!: T;
  try {
    await sql.begin(async (tx) => {
      const claims = JSON.stringify(uid ? { sub: uid, role } : { role });
      await tx`select set_config('request.jwt.claims', ${claims}, true)`;
      await tx.unsafe(`set local role ${role}`);
      result = await fn(tx);
      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
  return result;
}

const created: string[] = [];
async function createUser(): Promise<string> {
  const id = randomUUID();
  await sql`insert into auth.users (id, email, raw_user_meta_data) values (${id}, ${`dbtest-${id}@example.com`}, '{}'::jsonb)`;
  created.push(id);
  return id;
}

afterAll(async () => {
  if (created.length) await sql`delete from auth.users where id in ${sql(created)}`;
  await sql.end();
});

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

describe('credit ledger', () => {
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

  it('counts negative entries and ignores expired ones in the balance', async () => {
    const a = await createUser();
    await sql`insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key) values (${a}, 'charge', -30, 'test-charge')`;
    await sql`insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key, expires_at) values (${a}, 'grant', 50, 'test-expired', now() - interval '1 day')`;
    const balance = await asRole('authenticated', a, (tx) => tx`select public.credit_balance() as balance`);
    expect(balance[0].balance).toBe(70);
  });

  it('rejects a non-positive grant', async () => {
    const a = await createUser();
    await expect(
      sql`insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key) values (${a}, 'grant', -5, 'bad-grant')`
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