import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { asRole, cleanup, committedAs, createUser, sql } from './helpers';

const provider = () => `test-${randomUUID()}`;
const trySpend = (name: string, amount: number, cap: number) =>
  committedAs('service_role', null, (tx) => tx`select public.provider_budget_try_spend(${name}, ${amount}, ${cap}) as ok`).then((r) => r[0].ok as boolean);
const adjust = (name: string, delta: number) => committedAs('service_role', null, (tx) => tx`select public.provider_budget_adjust(${name}, ${delta})`);
const today = (name: string) =>
  committedAs('service_role', null, (tx) => tx`select public.provider_spend_today(${name}) as total`).then((r) => Number(r[0].total));

afterAll(async () => {
  await sql`delete from public.provider_spend where provider like 'test-%'`;
  await cleanup();
});

describe('provider spend cap', () => {
  it('allows spending up to the cap, exactly, and refuses beyond it without changing the total', async () => {
    const p = provider();
    expect(await trySpend(p, 0.4, 1)).toBe(true);
    expect(await trySpend(p, 0.6, 1)).toBe(true);
    expect(await today(p)).toBeCloseTo(1);
    expect(await trySpend(p, 0.000001, 1)).toBe(false);
    expect(await today(p)).toBeCloseTo(1);
  });

  it('refuses a single amount larger than the cap and writes nothing', async () => {
    const p = provider();
    expect(await trySpend(p, 2, 1)).toBe(false);
    expect(await today(p)).toBe(0);
    expect(await sql`select 1 from public.provider_spend where provider = ${p}`).toHaveLength(0);
  });

  it('corrects the total with adjust and never goes below zero', async () => {
    const p = provider();
    await trySpend(p, 0.5, 5);
    await adjust(p, -0.2);
    expect(await today(p)).toBeCloseTo(0.3);
    await adjust(p, -10);
    expect(await today(p)).toBe(0);
  });

  it('never passes the cap under parallel calls', async () => {
    const p = provider();
    const results = await Promise.all(Array.from({ length: 12 }, () => trySpend(p, 0.3, 1)));
    expect(results.filter(Boolean)).toHaveLength(3);
    expect(await today(p)).toBeCloseTo(0.9);
    const row = await sql`select calls from public.provider_spend where provider = ${p}`;
    expect(row[0].calls).toBe(3);
  });

  it('rejects invalid input', async () => {
    const p = provider();
    await expect(trySpend(p, -1, 1)).rejects.toMatchObject({ code: '22023' });
    await expect(trySpend(p, 1, 0)).rejects.toMatchObject({ code: '22023' });
    await expect(trySpend('', 1, 1)).rejects.toMatchObject({ code: '22023' });
  });

  it('is server-only', async () => {
    const user = await createUser();
    const p = provider();
    await expect(asRole('authenticated', user, (tx) => tx`select public.provider_budget_try_spend(${p}, 1, 5)`)).rejects.toMatchObject({ code: '42501' });
    await expect(asRole('anon', null, (tx) => tx`select public.provider_spend_today(${p})`)).rejects.toMatchObject({ code: '42501' });
    await expect(asRole('authenticated', user, (tx) => tx`select * from public.provider_spend`)).rejects.toMatchObject({ code: '42501' });
  });
});
