import { describe, expect, it } from 'vitest';
import { BRAND } from '@/lib/brand';

describe('brand', () => {
  it('has a name and never reuses another product name', () => {
    expect(BRAND.name.length).toBeGreaterThan(0);
    expect(BRAND.name.toLowerCase()).not.toContain('localprospects');
  });
});