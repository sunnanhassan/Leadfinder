import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { InsufficientCreditsError } from '@/lib/credits/ledger';
import { processSearch } from '@/lib/jobs/process-search';
import type { SearchQueue } from '@/lib/jobs/queue';
import { startSearch } from '@/lib/jobs/start-search';
import { loadSearch, markSearching, storeResults } from '@/lib/jobs/store';
import { InvalidSearchError, TooManyActiveSearchesError, type SearchMessage, type SearchRequest } from '@/lib/jobs/types';
import { ProviderError } from '@/lib/providers/errors';
import { FakeProvider } from '@/lib/providers/fake';
import type { Provider } from '@/lib/providers/types';
import { balanceOf, cleanup, createUser, ledger, sql } from './helpers';
import { localServiceClient } from './service-client';

const client = localServiceClient();
afterAll(cleanup);

let austin: number;
beforeAll(async () => {
  austin = Number((await sql`select id from public.locations where kind = 'city' and name = 'Austin' and region_code = 'TX'`)[0].id);
});

/** Collects queued messages so the test decides when each job runs. */
class RecordingQueue implements SearchQueue {
  messages: SearchMessage[] = [];
  failWith: Error | null = null;
  async enqueue(message: SearchMessage) {
    if (this.failWith) throw this.failWith;
    this.messages.push(message);
  }
}

const request = (over: Partial<SearchRequest> = {}): SearchRequest => ({ keyword: 'plumber', location_id: austin, depth: 100, ...over });

async function begin(userId: string, over: Partial<SearchRequest> = {}) {
  const queue = new RecordingQueue();
  const search = await startSearch({ client, queue, providerName: 'fake' }, userId, request(over));
  return { search, queue };
}

const spendDown = (userId: string, credits: number) =>
  sql`insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key) values (${userId}, 'adjust', ${-credits}, ${`test-spend-${credits}`})`;

const entries = async (userId: string) => (await ledger(userId)).filter((r) => r.entry_type !== 'grant').map((r) => [r.entry_type, r.amount]);

describe('a successful search', () => {
  it('holds the depth, stores the results, charges what was found and refunds the rest', async () => {
    const u = await createUser();
    const { search, queue } = await begin(u);
    expect(search).toMatchObject({ status: 'queued', depth: 100, credits_reserved: 100, results_count: null });
    expect(queue.messages).toEqual([{ searchId: search.id, attempt: 1 }]);
    expect(await balanceOf(u)).toBe(0); // 100 credits are held while the job is queued

    const provider = new FakeProvider({ total: 37 });
    expect(await processSearch({ client, provider }, queue.messages[0])).toEqual({ done: true });

    const done = await loadSearch(client, search.id);
    expect(done).toMatchObject({ status: 'completed', results_count: 37, credits_charged: 37, error_code: null });
    expect(done?.started_at).toBeTruthy();
    expect(done?.completed_at).toBeTruthy();
    expect(await balanceOf(u)).toBe(63);
    expect(await entries(u)).toEqual(expect.arrayContaining([['reserve', -100], ['refund', 100], ['charge', -37]]));
    expect(await sql`select 1 from public.search_results where search_id = ${search.id}`).toHaveLength(37);
    expect(await sql`select 1 from public.businesses where user_id = ${u}`).toHaveLength(37);
  });

  it('is safe to process the same message twice', async () => {
    const u = await createUser();
    const { search, queue } = await begin(u);
    const provider = new FakeProvider({ total: 10 });
    const spy = vi.spyOn(provider, 'search');
    await processSearch({ client, provider }, queue.messages[0]);
    await processSearch({ client, provider }, queue.messages[0]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await balanceOf(u)).toBe(90);
    expect((await ledger(u)).filter((r) => r.entry_type === 'charge')).toHaveLength(1);
    expect((await loadSearch(client, search.id))?.status).toBe('completed');
  });

  it('keeps only the primary-category matches in exact-category mode, and charges only for those', async () => {
    const u = await createUser();
    const { search, queue } = await begin(u, { keyword: 'plumber', exact_category_key: 'electrician' });
    await processSearch({ client, provider: new FakeProvider({ total: 25 }) }, queue.messages[0]);
    expect(await loadSearch(client, search.id)).toMatchObject({ status: 'completed', results_count: 0, credits_charged: 0 });
    expect(await balanceOf(u)).toBe(100);

    const second = await begin(u, { keyword: undefined, exact_category_key: 'plumber' });
    expect(second.search.keyword).toBe('Plumber'); // keyword defaults to the category name
    await processSearch({ client, provider: new FakeProvider({ total: 25 }) }, second.queue.messages[0]);
    expect((await loadSearch(client, second.search.id))?.results_count).toBe(25);
  });
});

describe('credits', () => {
  it('holds only what is left for a depth-100 search and stores no more than was paid for', async () => {
    const u = await createUser();
    await spendDown(u, 70);
    const { search, queue } = await begin(u);
    expect(search.credits_reserved).toBe(30);
    await processSearch({ client, provider: new FakeProvider({ total: 60 }) }, queue.messages[0]);
    expect(await loadSearch(client, search.id)).toMatchObject({ status: 'completed', results_count: 30, credits_charged: 30 });
    expect(await balanceOf(u)).toBe(0);
    expect(await sql`select 1 from public.search_results where search_id = ${search.id}`).toHaveLength(30);
  });

  it('refuses a deeper search it cannot cover, before anything is held or queued', async () => {
    const u = await createUser();
    await spendDown(u, 50);
    const queue = new RecordingQueue();
    const error = await startSearch({ client, queue, providerName: 'fake' }, u, request({ depth: 300 })).catch((e) => e);
    expect(error).toBeInstanceOf(InsufficientCreditsError);
    expect(error).toMatchObject({ required: 300, available: 50 });
    expect(queue.messages).toHaveLength(0);
    expect(await balanceOf(u)).toBe(50);
    expect(await sql`select 1 from public.searches where user_id = ${u}`).toHaveLength(0);
  });

  it('refuses at zero even for depth 100', async () => {
    const u = await createUser();
    await spendDown(u, 100);
    await expect(startSearch({ client, queue: new RecordingQueue(), providerName: 'fake' }, u, request())).rejects.toBeInstanceOf(InsufficientCreditsError);
  });

  it('never lets parallel searches hold more than the balance', async () => {
    const u = await createUser();
    const results = await Promise.allSettled(
      Array.from({ length: 3 }, () => startSearch({ client, queue: new RecordingQueue(), providerName: 'fake' }, u, request({ depth: 100 })))
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await balanceOf(u)).toBe(0);
  });
});

describe('failures', () => {
  it('refunds in full and records why when the provider rejects the search', async () => {
    const u = await createUser();
    const { search, queue } = await begin(u);
    const provider = new FakeProvider({ failWith: new ProviderError('auth', 'Provider rejected the credentials') });
    expect(await processSearch({ client, provider }, queue.messages[0])).toEqual({ done: true });
    expect(await loadSearch(client, search.id)).toMatchObject({ status: 'failed', error_code: 'auth', credits_charged: 0, error_message: 'Provider rejected the credentials' });
    expect(await balanceOf(u)).toBe(100);
    expect((await ledger(u)).some((r) => r.entry_type === 'charge')).toBe(false);
  });

  it('keeps the hold and asks for a retry on a temporary failure, then refunds when attempts run out', async () => {
    const u = await createUser();
    const { search, queue } = await begin(u);
    const provider = new FakeProvider({ failWith: new ProviderError('upstream', 'Provider failed') });
    const deps = { client, provider, maxAttempts: 3, retryDelaySeconds: () => 5 };

    expect(await processSearch(deps, { searchId: search.id, attempt: 1 })).toEqual({ retry: true, delaySeconds: 5 });
    expect((await loadSearch(client, search.id))?.status).toBe('searching');
    expect(await balanceOf(u)).toBe(0);
    expect(await processSearch(deps, { searchId: search.id, attempt: 2 })).toEqual({ retry: true, delaySeconds: 5 });
    expect(await processSearch(deps, { searchId: search.id, attempt: 3 })).toEqual({ done: true });
    expect(await loadSearch(client, search.id)).toMatchObject({ status: 'failed', error_code: 'upstream', attempts: 3 });
    expect(await balanceOf(u)).toBe(100);
    expect(queue.messages).toHaveLength(1);
  });

  it('does not retry the daily spend cap, and refunds', async () => {
    const u = await createUser();
    const { search, queue } = await begin(u);
    const provider = new FakeProvider({ failWith: new ProviderError('budget_exceeded', 'Daily provider spend cap reached') });
    await processSearch({ client, provider }, queue.messages[0]);
    expect(await loadSearch(client, search.id)).toMatchObject({ status: 'failed', error_code: 'budget_exceeded' });
    expect(await balanceOf(u)).toBe(100);
  });

  it('treats an unexpected crash as temporary and never stores a raw error message', async () => {
    const u = await createUser();
    const { search } = await begin(u);
    const provider: Provider = { name: 'broken', search: async () => Promise.reject(new Error('secret connection string postgres://x')) };
    const deps = { client, provider, maxAttempts: 2, retryDelaySeconds: () => 1 };
    expect(await processSearch(deps, { searchId: search.id, attempt: 1 })).toEqual({ retry: true, delaySeconds: 1 });
    expect(await processSearch(deps, { searchId: search.id, attempt: 2 })).toEqual({ done: true });
    const failed = await loadSearch(client, search.id);
    expect(failed).toMatchObject({ status: 'failed', error_code: 'internal' });
    expect(failed?.error_message).not.toContain('postgres://');
    expect(await balanceOf(u)).toBe(100);
  });

  it('releases the hold and fails the search when it cannot be queued', async () => {
    const u = await createUser();
    const queue = new RecordingQueue();
    queue.failWith = new Error('queue down');
    await expect(startSearch({ client, queue, providerName: 'fake' }, u, request())).rejects.toThrow('queue down');
    expect(await balanceOf(u)).toBe(100);
    const [row] = await sql`select status, error_code from public.searches where user_id = ${u}`;
    expect(row).toMatchObject({ status: 'failed', error_code: 'queue_unavailable' });
  });
});

describe('crash recovery', () => {
  it('after results were stored, never calls the provider again and only settles', async () => {
    const u = await createUser();
    const { search } = await begin(u);
    // Simulate a worker that stored its results and then crashed before settling.
    const fake = new FakeProvider({ total: 12 });
    await markSearching(client, search.id, 1);
    const found = await fake.search({ keyword: 'plumber', depth: 100, location: { id: austin, name: 'Austin', regionName: 'Texas', countryCode: 'US' } });
    expect(await storeResults(client, search.id, found.businesses, 0)).toBe(12);
    expect(await balanceOf(u)).toBe(0);

    const provider = new FakeProvider({ failWith: new ProviderError('upstream', 'must not be called') });
    const spy = vi.spyOn(provider, 'search');
    expect(await processSearch({ client, provider }, { searchId: search.id, attempt: 2 })).toEqual({ done: true });
    expect(spy).not.toHaveBeenCalled();
    expect(await loadSearch(client, search.id)).toMatchObject({ status: 'completed', credits_charged: 12 });
    expect(await balanceOf(u)).toBe(88);
  });

  it('ignores messages for searches that are gone or finished', async () => {
    const provider = new FakeProvider();
    const spy = vi.spyOn(provider, 'search');
    expect(await processSearch({ client, provider }, { searchId: '00000000-0000-4000-8000-000000000000', attempt: 1 })).toEqual({ done: true });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('limits and validation', () => {
  it('allows at most 3 active searches per user and holds nothing for the refused one', async () => {
    const u = await createUser();
    await sql`insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key) values (${u}, 'grant', 500, 'test-top-up')`;
    for (let i = 0; i < 3; i += 1) {
      await startSearch({ client, queue: new RecordingQueue(), providerName: 'fake' }, u, request({ keyword: `k${i}` }));
    }
    const before = await balanceOf(u);
    await expect(startSearch({ client, queue: new RecordingQueue(), providerName: 'fake' }, u, request())).rejects.toBeInstanceOf(TooManyActiveSearchesError);
    expect(await balanceOf(u)).toBe(before);
  });

  it('rejects unknown locations and categories without holding credits', async () => {
    const u = await createUser();
    await expect(startSearch({ client, queue: new RecordingQueue(), providerName: 'fake' }, u, request({ location_id: 123 }))).rejects.toMatchObject({ code: 'unknown_location' });
    await expect(startSearch({ client, queue: new RecordingQueue(), providerName: 'fake' }, u, request({ exact_category_key: 'no_such_category' }))).rejects.toBeInstanceOf(InvalidSearchError);
    expect(await balanceOf(u)).toBe(100);
  });
});
