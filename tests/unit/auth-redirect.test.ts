import { describe, expect, it } from 'vitest';
import { safeNextPath } from '@/lib/auth/redirect';

describe('safeNextPath', () => {
  it('keeps plain absolute paths', () => {
    expect(safeNextPath('/search?q=roofer')).toBe('/search?q=roofer');
  });

  it.each(['//evil.com', '/\\evil.com', 'https://evil.com', 'javascript:alert(1)', '/ok\nbad', '', null, undefined, 42])(
    'rejects %j',
    (value) => {
      expect(safeNextPath(value)).toBe('/dashboard');
    }
  );

  it('uses a custom fallback', () => {
    expect(safeNextPath('//x', '/login')).toBe('/login');
  });
});