import { env as workersEnv } from 'cloudflare:workers';

/**
 * Cloudflare runtime vars and secrets (wrangler.toml [vars], `.dev.vars`, Worker secrets).
 * Returns undefined when unavailable. Secrets must be read from here or `process.env`,
 * never from `import.meta.env` (Vite inlines that into the bundle).
 */
export function getRuntimeEnv(): Record<string, unknown> | undefined {
  try {
    return workersEnv as unknown as Record<string, unknown>;
  } catch {
    return undefined;
  }
}