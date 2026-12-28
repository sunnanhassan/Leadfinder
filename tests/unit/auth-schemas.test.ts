import { describe, expect, it } from 'vitest';
import { AUTH_MESSAGES, credentialsSchema, isAuthMessageCode } from '@/lib/auth/schemas';

describe('credentialsSchema', () => {
  it('trims and lowercases the email', () => {
    const parsed = credentialsSchema.parse({ email: '  Ada@Example.COM ', password: 'correct-horse' });
    expect(parsed.email).toBe('ada@example.com');
  });

  it.each([
    { email: 'not-an-email', password: 'correct-horse' },
    { email: 'a@example.com', password: 'short' },
    { email: 'a@example.com', password: 'x'.repeat(73) },
    { email: 'a@example.com' },
  ])('rejects %j', (input) => {
    expect(credentialsSchema.safeParse(input).success).toBe(false);
  });
});

describe('isAuthMessageCode', () => {
  it('accepts only known codes', () => {
    expect(isAuthMessageCode('invalid_credentials')).toBe(true);
    expect(isAuthMessageCode('<script>')).toBe(false);
    expect(Object.keys(AUTH_MESSAGES)).toContain('check_email');
  });
});