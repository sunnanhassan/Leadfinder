import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { createRateLimiter } from '../../src/lib/crawler/rate-limit';

// Local oracle for the delay-selection rule (design: Property 11). Used only
// because the rule lives in robots.ts (task 5.3), which is not implemented yet.
function effectiveDelayMs(declaredSeconds: number | undefined): number {
  return declaredSeconds !== undefined && declaredSeconds > 1 && declaredSeconds <= 10
    ? declaredSeconds * 1000
    : 1000;
}

function fakeClock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
    advance: (ms: number) => {
      t += ms;
    },
  };
}

describe('Property 11: Request spacing', () => {
  /** **Validates: Requirements 5.3, 5.4** */
  it('spaces consecutive requests to one host by at least the effective delay', async () => {
    const declared = fc.option(fc.double({ min: 0, max: 20, noNaN: true }), { nil: undefined });
    const gaps = fc.array(fc.integer({ min: 0, max: 15000 }), { minLength: 2, maxLength: 20 });
    await fc.assert(
      fc.asyncProperty(declared, gaps, async (decl, arrivalGaps) => {
        const clock = fakeClock();
        const limiter = createRateLimiter(clock.now, clock.sleep);
        const delay = effectiveDelayMs(decl);
        const times: number[] = [];
        for (const gap of arrivalGaps) {
          clock.advance(gap);
          await limiter.wait('Example.com', delay);
          times.push(clock.now());
        }
        for (let i = 1; i < times.length; i++) {
          expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(delay);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('spaces concurrent callers on one host', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1000, max: 10000 }),
        fc.integer({ min: 2, max: 10 }),
        async (delay, n) => {
          const clock = fakeClock();
          // Sleep records the wake time without sharing a mutable clock.
          const times: number[] = [];
          const limiter = createRateLimiter(clock.now, async (ms) => {
            times.push(clock.now() + ms);
          });
          await Promise.all(
            Array.from({ length: n }, () => limiter.wait('example.com', delay)),
          );
          // First caller does not sleep; the rest wake at delay, 2*delay, ...
          const all = [0, ...times].sort((a, b) => a - b);
          for (let i = 1; i < all.length; i++) {
            expect(all[i] - all[i - 1]).toBeGreaterThanOrEqual(delay);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
