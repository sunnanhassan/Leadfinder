export type ProviderErrorKind =
  | 'config' // missing or invalid settings
  | 'auth' // credentials rejected
  | 'quota' // provider account out of funds
  | 'rate_limit' // too many requests
  | 'bad_request' // our request was rejected
  | 'upstream' // provider-side failure
  | 'timeout' // no answer in time (the call may still have been billed)
  | 'invalid_response' // response did not match the expected shape
  | 'budget_exceeded'; // our own daily spend cap

const RETRYABLE: ReadonlySet<ProviderErrorKind> = new Set(['rate_limit', 'upstream']);

/**
 * Any provider failure. The message never contains credentials or raw response bodies.
 * `retryable` is true only where retrying the same call is safe and likely to help.
 */
export class ProviderError extends Error {
  readonly retryable: boolean;

  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    readonly status?: number,
    /** Seconds the provider asked us to wait (Retry-After). */
    readonly retryAfterSeconds?: number
  ) {
    super(message.slice(0, 200));
    this.name = 'ProviderError';
    this.retryable = RETRYABLE.has(kind);
  }
}
