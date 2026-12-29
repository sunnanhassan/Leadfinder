import * as fc from 'fast-check';
import { describe, it } from 'vitest';
import { isBlockedAddress } from '../../src/lib/security/ip';

// Feature: safe-crawler-domain-cache, Property 2: Blocked address classification
// **Validates: Requirements 1.4**

const RUNS = { numRuns: 200 };

const octet = fc.integer({ min: 0, max: 255 });
const group = fc.integer({ min: 0, max: 0xffff });
const hex = (n: number) => n.toString(16);

const v4 = (o: number[]) => o.join('.');

/** Blocked IPv4 addresses, one arbitrary per blocked range. */
const blockedV4 = fc.oneof(
  fc.tuple(fc.constant(0), octet, octet, octet),
  fc.tuple(fc.constant(10), octet, octet, octet),
  fc.tuple(fc.constant(100), fc.integer({ min: 64, max: 127 }), octet, octet),
  fc.tuple(fc.constant(127), octet, octet, octet),
  fc.tuple(fc.constant(169), fc.constant(254), octet, octet),
  fc.tuple(fc.constant(172), fc.integer({ min: 16, max: 31 }), octet, octet),
  fc.tuple(fc.constant(192), fc.constant(0), fc.constant(0), octet),
  fc.tuple(fc.constant(192), fc.constant(168), octet, octet),
  fc.tuple(fc.constant(198), fc.integer({ min: 18, max: 19 }), octet, octet),
  fc.tuple(fc.integer({ min: 224, max: 255 }), octet, octet, octet),
);

/** Independent reference list of blocked ranges as [first, last] 32-bit bounds. */
const BLOCKED_RANGES: Array<[string, string]> = [
  ['0.0.0.0', '0.255.255.255'],
  ['10.0.0.0', '10.255.255.255'],
  ['100.64.0.0', '100.127.255.255'],
  ['127.0.0.0', '127.255.255.255'],
  ['169.254.0.0', '169.254.255.255'],
  ['172.16.0.0', '172.31.255.255'],
  ['192.0.0.0', '192.0.0.255'],
  ['192.168.0.0', '192.168.255.255'],
  ['198.18.0.0', '198.19.255.255'],
  ['224.0.0.0', '255.255.255.255'],
];
const toInt = (s: string) => s.split('.').reduce((acc, p) => acc * 256 + Number(p), 0);
const inReference = (o: number[]) => {
  const n = toInt(v4(o));
  return BLOCKED_RANGES.some(([lo, hi]) => n >= toInt(lo) && n <= toInt(hi));
};

const publicV4 = fc.tuple(octet, octet, octet, octet).filter((o) => !inReference(o));

const tail = (n: number) =>
  fc.array(group, { minLength: n, maxLength: n }).map((gs) => gs.map(hex).join(':'));

/** Blocked IPv6 addresses. */
const blockedV6 = fc.oneof(
  fc.constant('::'),
  fc.constant('::1'),
  fc.constant('0:0:0:0:0:0:0:1'),
  // fc00::/7 (fc00 to fdff)
  fc.tuple(fc.integer({ min: 0xfc00, max: 0xfdff }), tail(7)).map(([f, t]) => `${hex(f)}:${t}`),
  // fe80::/10 (fe80 to febf)
  fc.tuple(fc.integer({ min: 0xfe80, max: 0xfebf }), tail(7)).map(([f, t]) => `${hex(f)}:${t}`),
  // ff00::/8 (ff00 to ffff)
  fc.tuple(fc.integer({ min: 0xff00, max: 0xffff }), tail(7)).map(([f, t]) => `${hex(f)}:${t}`),
  // IPv4-mapped with a blocked IPv4
  blockedV4.map((o) => `::ffff:${v4(o)}`),
);

/** Public IPv6: global unicast 2000::/3 (never mapped, ULA, link-local or multicast). */
const publicV6 = fc
  .tuple(fc.integer({ min: 0x2000, max: 0x3fff }), tail(7))
  .map(([f, t]) => `${hex(f)}:${t}`);

const publicMappedV6 = publicV4.map((o) => `::ffff:${v4(o)}`);

/** Strings no IP parser may accept. */
const unparseable = fc.oneof(
  fc.constant(''),
  fc.constant('1.2.3'),
  fc.constant('1.2.3.4.5'),
  fc.constant('256.1.1.1'),
  fc.constant('01.2.3.4'),
  fc.constant(':::'),
  fc.constant('1::2::3'),
  fc.constant('12345::1'),
  fc.tuple(octet, octet, octet, fc.integer({ min: 256, max: 999 })).map(v4),
  fc
    .tuple(fc.string({ maxLength: 10 }), fc.constantFrom('g', 'x', 'z', '!', '@', '/', '_'), fc.string({ maxLength: 10 }))
    .map(([a, b, c]) => `${a}${b}${c}`)
    .filter((s) => s.trim() === s),
);

describe('Property 2: Blocked address classification', () => {
  it('blocks every IPv4 address inside a blocked range', () => {
    fc.assert(fc.property(blockedV4, (o) => isBlockedAddress(v4(o)) === true), RUNS);
  });

  it('allows every IPv4 address outside all blocked ranges', () => {
    fc.assert(fc.property(publicV4, (o) => isBlockedAddress(v4(o)) === false), RUNS);
  });

  it('blocks every IPv6 address inside a blocked range', () => {
    fc.assert(fc.property(blockedV6, (a) => isBlockedAddress(a) === true), RUNS);
  });

  it('allows every IPv6 address outside all blocked ranges', () => {
    fc.assert(
      fc.property(fc.oneof(publicV6, publicMappedV6), (a) => isBlockedAddress(a) === false),
      RUNS,
    );
  });

  it('blocks every unparseable string (fail closed)', () => {
    fc.assert(fc.property(unparseable, (s) => isBlockedAddress(s) === true), RUNS);
  });
});
