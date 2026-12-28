/**
 * Database tests may only run against a local database. This guard refuses any other host so a
 * misconfigured DB_LOCAL_URL can never point tests at a hosted or production project.
 * Never weaken it.
 */
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]', 'host.docker.internal']);

const DEFAULT_URL = 'postgresql://postgres:postgres@127.0.0.1:54422/postgres';

export function assertLocalDatabaseUrl(raw: string): void {
  let host: string;
  try {
    host = new URL(raw).hostname;
  } catch {
    throw new Error('Refusing to run database tests: DB_LOCAL_URL is not a valid URL.');
  }
  if (!LOCAL_HOSTS.has(host)) {
    // Host only: never echo credentials.
    throw new Error(`Refusing to run database tests against non-local host "${host}".`);
  }
}

/** Returns the local test database URL after asserting it is local. */
export function localDatabaseUrl(): string {
  const url = process.env.DB_LOCAL_URL || DEFAULT_URL;
  assertLocalDatabaseUrl(url);
  return url;
}