import { z } from 'zod';

/** Credentials posted by the sign-in and sign-up forms. Password max 72 bytes is the bcrypt limit. */
export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(72),
});

export type Credentials = z.infer<typeof credentialsSchema>;

/** Error and notice codes the auth pages can show. Only these fixed codes are ever rendered. */
export const AUTH_MESSAGES = {
  invalid_credentials: 'Invalid email or password.',
  invalid_input: 'Enter a valid email and a password of 8 to 72 characters.',
  signup_failed: 'We could not create that account. Try a different email or sign in.',
  oauth_failed: 'Google sign-in failed. Try again or use email and password.',
  oauth_unavailable: 'Google sign-in is not available yet. Use your email and password.',
  server_error: 'Something went wrong on our side. Try again in a moment.',
  check_email: 'Check your email to confirm your account, then sign in.',
} as const;

export type AuthMessageCode = keyof typeof AUTH_MESSAGES;

export function isAuthMessageCode(value: unknown): value is AuthMessageCode {
  return typeof value === 'string' && value in AUTH_MESSAGES;
}