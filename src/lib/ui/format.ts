/** Small display helpers for the app UI. Pure functions, so they are easy to test. */

/** Returns the URL only if it is plain http(s). Anything else (javascript:, data:, junk) becomes null. */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

export function formatRating(rating: number | null | undefined, reviews: number | null | undefined): string {
  if (rating == null) return 'No reviews';
  const count = reviews == null ? '' : ` (${reviews.toLocaleString('en-US')})`;
  return `${rating.toFixed(1)}${count}`;
}

export function formatLocation(city: string | null | undefined, region: string | null | undefined): string {
  return [city, region].filter(Boolean).join(', ') || '-';
}

export type SearchStatusName = 'queued' | 'searching' | 'enriching' | 'completed' | 'failed';

export const ACTIVE_STATUSES: readonly SearchStatusName[] = ['queued', 'searching', 'enriching'];

export function isActiveStatus(status: string): boolean {
  return (ACTIVE_STATUSES as readonly string[]).includes(status);
}

export function statusLabel(status: SearchStatusName): string {
  switch (status) {
    case 'queued':
      return 'Waiting to start';
    case 'searching':
      return 'Searching';
    case 'enriching':
      return 'Saving results';
    case 'completed':
      return 'Done';
    case 'failed':
      return 'Failed';
  }
}