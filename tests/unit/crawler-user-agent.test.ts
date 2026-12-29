import { describe, expect, it } from 'vitest';
import { BRAND } from '../../src/lib/brand';
import { USER_AGENT } from '../../src/lib/crawler/user-agent';

describe('USER_AGENT', () => {
  it('contains the product name and an https contact URL', () => {
    expect(USER_AGENT).toContain(BRAND.name);
    expect(USER_AGENT).toMatch(/\(\+https:\/\/[^)\s]+\)$/);
    expect(USER_AGENT).toBe(`LeadFinderBot/1.0 (+${BRAND.botInfoUrl})`);
  });
});
