import { describe, expect, it, vi } from 'vitest';
import { InlineSearchQueue, cloudflareSearchQueue, handleSearchBatch } from '@/lib/jobs/queue';
import { searchMessageSchema, searchRequestSchema, type SearchMessage, type SearchOutcome } from '@/lib/jobs/types';

const ID = '11111111-1111-4111-8111-111111111111';
const msg = (attempt = 1): SearchMessage => ({ searchId: ID, attempt });

describe('InlineSearchQueue', () => {
  function setup(outcomes: (SearchOutcome | Error)[]) {
    const scheduled: Promise<unknown>[] = [];
    const sleeps: number[] = [];
    const seen: SearchMessage[] = [];
    const handler = vi.fn(async (m: SearchMessage) => {
      seen.push(m);
      const next = outcomes.shift() ?? { done: true as const };
      if (next instanceof Error) throw next;
      return next;
    });
    const queue = new InlineSearchQueue(handler, (work) => scheduled.push(work), async (ms) => void sleeps.push(ms));
    return { queue, scheduled, sleeps, seen };
  }

  it('hands the work to the scheduler instead of blocking the caller', async () => {
    const { queue, scheduled, seen } = setup([{ done: true }]);
    await queue.enqueue(msg());
    expect(scheduled).toHaveLength(1);
    await Promise.all(scheduled);
    expect(seen).toEqual([msg()]);
  });

  it('re-runs with the next attempt after the requested delay', async () => {
    const { queue, scheduled, sleeps, seen } = setup([{ retry: true, delaySeconds: 15 }, { retry: true, delaySeconds: 60 }, { done: true }]);
    await queue.enqueue(msg());
    await Promise.all(scheduled);
    expect(seen.map((m) => m.attempt)).toEqual([1, 2, 3]);
    expect(sleeps).toEqual([15_000, 60_000]);
  });

  it('applies an initial delay', async () => {
    const { queue, scheduled, sleeps } = setup([{ done: true }]);
    await queue.enqueue(msg(), { delaySeconds: 7 });
    await Promise.all(scheduled);
    expect(sleeps).toEqual([7000]);
  });

  it('swallows a crashing handler so one bad job cannot take the worker down', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { queue, scheduled } = setup([new Error('boom secret=abc')]);
    await queue.enqueue(msg());
    await expect(Promise.all(scheduled)).resolves.toBeTruthy();
    expect(log).toHaveBeenCalled();
    expect(String(log.mock.calls[0])).not.toContain('secret=abc');
    log.mockRestore();
  });

  it('stops after a bounded number of retries', async () => {
    const { queue, scheduled, seen } = setup(Array.from({ length: 50 }, () => ({ retry: true as const, delaySeconds: 0 })));
    await queue.enqueue(msg());
    await Promise.all(scheduled);
    expect(seen.length).toBeLessThanOrEqual(10);
  });
});

describe('Cloudflare queue glue', () => {
  it('sends messages through the binding, with a delay only when asked', async () => {
    const send = vi.fn(async () => {});
    const queue = cloudflareSearchQueue({ send });
    await queue.enqueue(msg());
    await queue.enqueue(msg(2), { delaySeconds: 30 });
    expect(send).toHaveBeenNthCalledWith(1, msg(), undefined);
    expect(send).toHaveBeenNthCalledWith(2, msg(2), { delaySeconds: 30 });
  });

  function batchOf(...bodies: unknown[]) {
    const items = bodies.map((body) => ({ body, ack: vi.fn(), retry: vi.fn() }));
    return { items, batch: { messages: items } };
  }

  it('acks finished jobs, retries with the requested delay, and retries crashes', async () => {
    const { items, batch } = batchOf(msg(), msg(), msg());
    const outcomes: (SearchOutcome | Error)[] = [{ done: true }, { retry: true, delaySeconds: 60 }, new Error('db down')];
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await handleSearchBatch(batch, async () => {
      const next = outcomes.shift()!;
      if (next instanceof Error) throw next;
      return next;
    });
    log.mockRestore();
    expect(items[0].ack).toHaveBeenCalledOnce();
    expect(items[1].retry).toHaveBeenCalledWith({ delaySeconds: 60 });
    expect(items[2].retry).toHaveBeenCalledWith({ delaySeconds: 30 });
    expect(items[1].ack).not.toHaveBeenCalled();
  });

  it('drops poison messages without calling the handler', async () => {
    const { items, batch } = batchOf({ searchId: 'nope' }, null, 'text');
    const handler = vi.fn(async () => ({ done: true as const }));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await handleSearchBatch(batch, handler);
    log.mockRestore();
    expect(handler).not.toHaveBeenCalled();
    items.forEach((item) => expect(item.ack).toHaveBeenCalledOnce());
  });

  it('keeps going after a failure in one message', async () => {
    const { items, batch } = batchOf(msg(), msg());
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    let call = 0;
    await handleSearchBatch(batch, async () => {
      call += 1;
      if (call === 1) throw new Error('first fails');
      return { done: true };
    });
    log.mockRestore();
    expect(items[0].retry).toHaveBeenCalled();
    expect(items[1].ack).toHaveBeenCalled();
  });
});

describe('request and message schemas', () => {
  it('defaults depth to 300 and accepts a keyword or a category', () => {
    expect(searchRequestSchema.parse({ keyword: ' plumber ', location_id: 5 })).toEqual({ keyword: 'plumber', location_id: 5, depth: 300 });
    expect(searchRequestSchema.parse({ exact_category_key: 'dentist', location_id: 5, depth: 100 })).toMatchObject({ exact_category_key: 'dentist', depth: 100 });
  });

  it.each([
    {},
    { location_id: 5 },
    { keyword: 'x'.repeat(101), location_id: 5 },
    { keyword: 'plumber', location_id: 0 },
    { keyword: 'plumber', location_id: '5' },
    { keyword: 'plumber', location_id: 5, depth: 150 },
    { exact_category_key: 'Bad Key!', location_id: 5 },
  ])('rejects %j', (input) => {
    expect(searchRequestSchema.safeParse(input).success).toBe(false);
  });

  it('validates queue messages', () => {
    expect(searchMessageSchema.safeParse(msg()).success).toBe(true);
    expect(searchMessageSchema.safeParse({ searchId: ID, attempt: 0 }).success).toBe(false);
    expect(searchMessageSchema.safeParse({ searchId: 'x', attempt: 1 }).success).toBe(false);
  });
});
