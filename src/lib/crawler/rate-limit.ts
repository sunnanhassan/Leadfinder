export interface RateLimiter {
  wait(host: string, minDelayMs: number): Promise<void>;
}

// shortcut: per-isolate limiter, move to a Durable Object if one host sees heavy traffic.
export function createRateLimiter(
  now: () => number,
  sleep: (ms: number) => Promise<void>,
): RateLimiter {
  // Per-instance state. Holds only timestamps, never promises or I/O objects.
  const nextSlot = new Map<string, number>();

  return {
    async wait(host, minDelayMs) {
      const key = host.toLowerCase();
      const current = now();
      const slot = Math.max(current, nextSlot.get(key) ?? current);
      // Reserve the slot synchronously so concurrent callers queue behind it.
      nextSlot.set(key, slot + minDelayMs);
      const delay = slot - current;
      if (delay > 0) await sleep(delay);
    },
  };
}
