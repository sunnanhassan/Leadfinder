import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { localDatabaseUrl } from '../setup/production-db-guard';

export const sql = postgres(localDatabaseUrl(), { max: 12, onnotice: () => {} });

export type DbRole = 'anon' | 'authenticated' | 'service_role';
type Tx = postgres.TransactionSql;

class Rollback extends Error {}

function claimsFor(role: DbRole, uid: string | null): string {
  return JSON.stringify(uid ? { sub: uid, role } : { role });
}

/** Runs fn in a transaction as a database role, then rolls everything back. */
export async function asRole<T>(role: DbRole, uid: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  let result!: T;
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claims', ${claimsFor(role, uid)}, true)`;
      await tx.unsafe(`set local role ${role}`);
      result = await fn(tx);
      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
  return result;
}

/** Runs fn in a transaction as a database role and COMMITS (for concurrency tests). */
export async function committedAs<T>(role: DbRole, uid: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  let result!: T;
  await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${claimsFor(role, uid)}, true)`;
    await tx.unsafe(`set local role ${role}`);
    result = await fn(tx);
  });
  return result;
}

const created: string[] = [];

/** Creates an auth user (the signup trigger adds the profile and the 100-credit grant). */
export async function createUser(): Promise<string> {
  const id = randomUUID();
  await sql`insert into auth.users (id, email, raw_user_meta_data) values (${id}, ${`dbtest-${id}@example.com`}, '{}'::jsonb)`;
  created.push(id);
  return id;
}

export async function cleanup(): Promise<void> {
  if (created.length) await sql`delete from auth.users where id in ${sql(created)}`;
  await sql.end();
}

export async function ledger(userId: string) {
  return sql`select entry_type, amount, idempotency_key from public.credit_ledger where user_id = ${userId} order by created_at, idempotency_key`;
}

export async function balanceOf(userId: string): Promise<number> {
  const rows = await sql`select coalesce(sum(amount), 0)::int as balance from public.credit_ledger where user_id = ${userId}`;
  return rows[0].balance;
}
