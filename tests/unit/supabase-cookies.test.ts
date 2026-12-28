import { describe, expect, it } from 'vitest';
import { hasSupabaseAuthCookie, parseCookieHeader } from '@/lib/supabase/server';

describe('parseCookieHeader', () => {
  it('splits names and values, keeping "=" inside values', () => {
    expect(parseCookieHeader('a=1; b=x=y; c')).toEqual([
      { name: 'a', value: '1' },
      { name: 'b', value: 'x=y' },
      { name: 'c', value: '' },
    ]);
  });
});

describe('hasSupabaseAuthCookie', () => {
  it('detects a session cookie, including chunked ones', () => {
    expect(hasSupabaseAuthCookie('sb-abc-auth-token=base64-xyz')).toBe(true);
    expect(hasSupabaseAuthCookie('theme=dark; sb-abc-auth-token.0=aaa; sb-abc-auth-token.1=bbb')).toBe(true);
  });

  it('ignores unrelated cookies and the PKCE verifier', () => {
    expect(hasSupabaseAuthCookie('theme=dark')).toBe(false);
    expect(hasSupabaseAuthCookie('sb-abc-auth-token-code-verifier=xyz')).toBe(false);
    expect(hasSupabaseAuthCookie('')).toBe(false);
  });
});