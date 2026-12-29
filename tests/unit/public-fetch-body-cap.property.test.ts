import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { publicFetch } from '../../src/lib/security/public-fetch';

// Feature: safe-crawler-domain-cache, Property 7: Body cap
// **Validates: Requirements 3.2**

const CAP = 512 * 1024;

const bodyLength = fc.oneof(
  fc.integer({ min: 0, max: 2048 }),
  fc.integer({ min: CAP - 3, max: CAP + 3 }),
  fc.integer({ min: CAP - 4096, max: CAP + 4096 }),
);
const chunkSize = fc.integer({ min: 1, max: 200_000 });

function streamResponse(length: number, chunk: number): Response {
  const bytes = new Uint8Array(length).fill(0x61); // ASCII 'a': 1 byte per char
  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.subarray(offset, offset + chunk));
      offset += chunk;
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/plain' } });
}

describe('Property 7: Body cap', () => {
  it('returns at most 512 KiB and truncated iff the body exceeds 512 KiB', async () => {
    await fc.assert(
      fc.asyncProperty(bodyLength, chunkSize, async (length, chunk) => {
        const res = await publicFetch('https://example.test/', {
          resolver: { resolve: async () => ['93.184.216.34'] },
          fetchImpl: (async () => streamResponse(length, chunk)) as unknown as typeof fetch,
        });
        expect(res.body.length).toBeLessThanOrEqual(CAP);
        expect(res.truncated).toBe(length > CAP);
        expect(res.body.length).toBe(Math.min(length, CAP));
      }),
      { numRuns: 100 },
    );
  });
});
