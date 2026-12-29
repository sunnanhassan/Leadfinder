import { afterEach, describe, expect, it } from 'vitest';
import { isGoogleAuthEnabled } from '@/lib/auth/config';
import { AUTH_MESSAGES, isAuthMessageCode } from '@/lib/auth/schemas';

const original = process.env.PUBLIC_GOOGLE_AUTH_ENABLED;
afterEach(() => {
  if (original === undefined) delete process.env.PUBLIC_GOOGLE_AUTH_ENABLED;
  else process.env.PUBLIC_GOOGLE_AUTH_ENABLED = original;
});

describe('isGoogleAuthEnabled', () => {
  it('is off unless explicitly set to true', () => {
    delete process.env.PUBLIC_GOOGLE_AUTH_ENABLED;
    expect(isGoogleAuthEnabled()).toBe(false);
    for (const value of ['', 'false', '0', 'yes', 'enabled']) {
      process.env.PUBLIC_GOOGLE_AUTH_ENABLED = value;
      expect(isGoogleAuthEnabled()).toBe(false);
    }
  });

  it('turns on for "true" in any case, ignoring spaces', () => {
    for (const value of ['true', 'TRUE', ' True ']) {
      process.env.PUBLIC_GOOGLE_AUTH_ENABLED = value;
      expect(isGoogleAuthEnabled()).toBe(true);
    }
  });

  it('has a message for the disabled case', () => {
    expect(isAuthMessageCode('oauth_unavailable')).toBe(true);
    expect(AUTH_MESSAGES.oauth_unavailable).toMatch(/not available/i);
  });
});
