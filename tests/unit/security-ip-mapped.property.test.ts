import { describe, it } from 'vitest';
import * as fc from 'fast-check';
import { isBlockedAddress } from '../../src/lib/security/ip';

describe('ip property tests', () => {
  // Feature: safe-crawler-domain-cache, Property 3: IPv4-mapped equivalence
  it('Property 3: IPv4-mapped equivalence', () => {
    // **Validates: Requirements 1.8**
    fc.assert(
      fc.property(fc.ipV4(), (a) => {
        return isBlockedAddress('::ffff:' + a) === isBlockedAddress(a);
      }),
      { numRuns: 200 },
    );
  });
});
