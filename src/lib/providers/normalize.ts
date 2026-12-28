import type { Business } from './types';

/** Lowercase host without a leading "www.", or null when the input is not a usable host. */
export function normalizeDomain(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const host = new URL(withScheme).hostname.replace(/^www\./, '');
    return host.includes('.') ? host : null;
  } catch {
    return null;
  }
}

/** Keeps only plain http(s) URLs. Anything else (tel:, javascript:, garbage) becomes null. */
export function normalizeWebsite(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** Removes repeats of the same business. The first one (best rank) wins. */
export function dedupeBusinesses(businesses: Business[]): Business[] {
  const seen = new Set<string>();
  const out: Business[] = [];
  for (const business of businesses) {
    const keys = [business.cid && `cid:${business.cid}`, business.placeId && `place:${business.placeId}`].filter(
      (k): k is string => Boolean(k)
    );
    if (keys.some((k) => seen.has(k))) continue;
    keys.forEach((k) => seen.add(k));
    out.push(business);
  }
  return out;
}

/** Exact-category mode: keep only businesses whose PRIMARY category matches (case-insensitive). */
export function filterExactCategory(businesses: Business[], category: string): Business[] {
  const wanted = category.trim().toLowerCase();
  return businesses.filter((b) => b.category?.trim().toLowerCase() === wanted);
}
