import robotsParser from 'robots-parser';
import type { PublicFetchResult } from '../security/public-fetch';
import { USER_AGENT } from './user-agent';

/** Guarded fetch port. In production this is `publicFetch`; tests inject a fake. */
export type GuardedFetch = (url: string) => Promise<PublicFetchResult>;

export type RobotsPolicy = { isAllowed(url: string): boolean; crawlDelayMs: number };

const DEFAULT_DELAY_MS = 1000;
const MAX_DELAY_MS = 10_000;

/** Product token matched against `User-agent:` groups, e.g. `LeadFinderBot`. */
const UA_TOKEN = USER_AGENT.split('/')[0] ?? USER_AGENT;

/**
 * Declared Crawl-delay (seconds) to milliseconds. Used only when greater than 1 s and at
 * most 10 s; anything else (missing, invalid, 0 to 1 s, over 10 s) falls back to 1 s.
 */
export function crawlDelayMsFor(declaredSeconds: number | undefined | null): number {
  if (typeof declaredSeconds !== 'number' || !Number.isFinite(declaredSeconds)) {
    return DEFAULT_DELAY_MS;
  }
  const ms = declaredSeconds * 1000;
  return ms > DEFAULT_DELAY_MS && ms <= MAX_DELAY_MS ? ms : DEFAULT_DELAY_MS;
}

const ALLOW_ALL: RobotsPolicy = { isAllowed: () => true, crawlDelayMs: DEFAULT_DELAY_MS };
const DISALLOW_ALL: RobotsPolicy = { isAllowed: () => false, crawlDelayMs: DEFAULT_DELAY_MS };

/**
 * Status policy: 2xx parse, 4xx allow all, 5xx or fetch failure disallow all.
 * `publicFetch` returns non-2xx responses normally, but it throws `PublicFetchError`
 * (for example `unsupported_content_type` on a non-text error page), which fails closed.
 */
export async function loadRobots(
  origin: string,
  guardedFetch: GuardedFetch,
): Promise<RobotsPolicy> {
  const robotsUrl = new URL('/robots.txt', origin).href;
  let res: PublicFetchResult;
  try {
    res = await guardedFetch(robotsUrl);
  } catch {
    return DISALLOW_ALL;
  }

  if (res.status >= 200 && res.status < 300) {
    const parsed = robotsParser(robotsUrl, res.body);
    return {
      isAllowed: (url) => parsed.isAllowed(url, UA_TOKEN) === true,
      crawlDelayMs: crawlDelayMsFor(parsed.getCrawlDelay(UA_TOKEN)),
    };
  }
  if (res.status >= 400 && res.status < 500) return ALLOW_ALL;
  return DISALLOW_ALL;
}
