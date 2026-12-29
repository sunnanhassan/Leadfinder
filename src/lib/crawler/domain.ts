import { z } from 'zod';

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Host name with at least two labels, ASCII (punycode) only, alphabetic TLD (rejects IP literals). */
const hostSchema = z
  .string()
  .max(253)
  .refine((h) => {
    const labels = h.split('.');
    return labels.length >= 2 && labels.every((l) => LABEL.test(l)) && /[a-z]/.test(labels[labels.length - 1]!);
  }, 'invalid host name');

/**
 * Normalize user input to the cache key: lower case, no scheme, userinfo, path,
 * query, fragment, port, trailing dot or leading `www.`. Throws on invalid hosts.
 */
export function normalizeDomain(input: string): string {
  let host = input.trim().toLowerCase();
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^\/\//, '');
  host = host.split(/[/?#]/, 1)[0] ?? '';
  host = host.slice(host.lastIndexOf('@') + 1);
  host = host.replace(/:\d*$/, '');
  host = host.replace(/\.+$/, '');
  while (host.startsWith('www.')) host = host.slice(4);
  return hostSchema.parse(host);
}
