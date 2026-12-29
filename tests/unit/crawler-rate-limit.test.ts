import { describe, expect, it } from 'vitest';
import { createRateLimiter } from '../../src/lib/crawler/rate-limit';

function fakeClock() {
  let t = 1_000_000;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    advance: (ms: number) => {
      t += ms;
    },
    sleeps,
  };
}

describe('createRateLimiter', () => {
  it('does not sleep on the first request to a host', async () => {
    const c = fakeClock();
    const rl = createRateLimiter(c.now, c.sleep);
    await rl.wait('example.com', 1000);
    expect(c.sleeps).toEqual([]);
  });

  it('sleeps the full delay for an immediate second request', async () => {
    const c = fakeClock();
    const rl = createRateLimiter(c.now, c.sleep);
    await rl.wait('example.com', 1000);
    await rl.wait('example.com', 1000);
    expect(c.sleeps).toEqual([1000]);
  });

  it('sleeps only the remaining time after partial elapse', async () => {
    const c = fakeClock();
    const rl = createRateLimiter(c.now, c.sleep);
    await rl.wait('example.com', 1000);
    c.advance(400);
    await rl.wait('example.com', 1000);
    expect(c.sleeps).toEqual([600]);
  });

  it('does not sleep when the delay already elapsed', async () => {
    const c = fakeClock();
    const rl = createRateLimiter(c.now, c.sleep);
    await rl.wait('example.com', 1000);
    c.advance(5000);
    await rl.wait('example.com', 1000);
    expect(c.sleeps).toEqual([]);
  });

  it('tracks hosts independently', async () => {
    const c = fakeClock();
    const rl = createRateLimiter(c.now, c.sleep);
    await rl.wait('a.example', 1000);
    await rl.wait('b.example', 1000);
    expect(c.sleeps).toEqual([]);
  });

  it('honors a longer declared delay', async () => {
    const c = fakeClock();
    const rl = createRateLimiter(c.now, c.sleep);
    await rl.wait('example.com', 5000);
    await rl.wait('example.com', 5000);
    expect(c.sleeps).toEqual([5000]);
  });

  it('keeps state per instance', async () => {
    const c = fakeClock();
    const a = createRateLimiter(c.now, c.sleep);
    const b = createRateLimiter(c.now, c.sleep);
    await a.wait('example.com', 1000);
    await b.wait('example.com', 1000);
    expect(c.sleeps).toEqual([]);
  });

  it('spaces concurrent waits for one host', async () => {
    const c = fakeClock();
    const rl = createRateLimiter(c.now, async (ms) => {
      c.sleeps.push(ms);
    });
    await Promise.all([
      rl.wait('example.com', 1000),
      rl.wait('example.com', 1000),
      rl.wait('example.com', 1000),
    ]);
    expect(c.sleeps).toEqual([1000, 2000]);
  });
});
