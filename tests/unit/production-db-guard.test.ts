import { describe, expect, it } from 'vitest';
import { assertLocalDatabaseUrl } from '../setup/production-db-guard';

describe('production DB guard', () => {
  it.each(['postgresql://postgres:postgres@127.0.0.1:54422/postgres', 'postgresql://u:p@localhost:5432/db'])('allows %s', (url) => {
    expect(() => assertLocalDatabaseUrl(url)).not.toThrow();
  });

  it('refuses a hosted database and never echoes the password', () => {
    const url = 'postgresql://postgres:s3cret@db.abcdefgh.supabase.co:5432/postgres';
    expect(() => assertLocalDatabaseUrl(url)).toThrow(/non-local host "db\.abcdefgh\.supabase\.co"/);
    try {
      assertLocalDatabaseUrl(url);
    } catch (err) {
      expect(String(err)).not.toContain('s3cret');
    }
  });

  it('refuses garbage', () => {
    expect(() => assertLocalDatabaseUrl('not a url')).toThrow(/not a valid URL/);
  });
});