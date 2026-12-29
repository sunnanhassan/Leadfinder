import { describe, expect, it } from 'vitest';
import { isBlockedAddress, parseHostLiteral } from '../../src/lib/security/ip';

describe('isBlockedAddress', () => {
  it.each([
    '0.0.0.0',
    '0.1.2.3',
    '10.0.0.1',
    '100.64.0.1',
    '100.127.255.255',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.8',
    '192.168.1.1',
    '198.18.0.1',
    '198.19.255.255',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '0:0:0:0:0:0:0:1',
    'fc00::1',
    'fd00::1',
    'fe80::1',
    'febf::1',
    'ff02::1',
    '::ffff:10.0.0.1',
    '::ffff:127.0.0.1',
    '::ffff:a00:1',
    '[::1]',
  ])('blocks %s', (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '100.63.255.255',
    '100.128.0.1',
    '172.15.0.1',
    '172.32.0.1',
    '192.0.1.1',
    '198.17.0.1',
    '198.20.0.1',
    '223.255.255.255',
    '2606:4700:4700::1111',
    '2001:db8::1',
    'fec0::1',
    '::ffff:8.8.8.8',
  ])('allows %s', (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });

  it.each(['', 'example.com', '1.2.3', '1.2.3.4.5', '256.1.1.1', '01.2.3.4', '::g', '1::2::3', ':::', '1:2:3:4:5:6:7:8:9', 'fe80::1%eth0', '2130706433', '0x7f.0.0.1'])(
    'fails closed on unparseable %j',
    (ip) => {
      expect(isBlockedAddress(ip)).toBe(true);
    },
  );
});

describe('parseHostLiteral', () => {
  it('detects IPv4', () => {
    expect(parseHostLiteral('169.254.169.254')).toEqual({ kind: 'ipv4', value: '169.254.169.254' });
  });
  it('unwraps bracketed IPv6', () => {
    expect(parseHostLiteral('[::1]')).toEqual({ kind: 'ipv6', value: '::1' });
    expect(parseHostLiteral('[FD00::1]')).toEqual({ kind: 'ipv6', value: 'fd00::1' });
  });
  it('detects bare IPv6', () => {
    expect(parseHostLiteral('::ffff:10.0.0.1').kind).toBe('ipv6');
  });
  it('treats names as names, lower-cased', () => {
    expect(parseHostLiteral('Example.COM')).toEqual({ kind: 'name', value: 'example.com' });
  });
  it('reports non-canonical numeric hosts as ipv4 so they are blocked', () => {
    const lit = parseHostLiteral('2130706433');
    expect(lit.kind).toBe('ipv4');
    expect(isBlockedAddress(lit.value)).toBe(true);
  });
});
