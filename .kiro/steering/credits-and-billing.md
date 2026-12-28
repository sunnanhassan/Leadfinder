---
inclusion: always
---
# Credits and billing

## Ledger
- `credit_ledger` is append-only. Balance is derived or kept by SQL functions, never edited by hand.
- Entry types: `grant`, `reserve`, `charge`, `refund`, `expire`, `adjust`.
- Every entry has an idempotency key (for example `search:<job_id>:reserve`). A repeated key does nothing.

## Search flow
1. Reserve `depth` credits (or the full positive balance when under 100 for a depth-100 search). Fail with `429 insufficient_credits` before any provider call if the reserve fails.
2. Call the provider.
3. Charge one credit per unique business returned. Refund the rest of the reservation.
4. On failure or crash: refund the full reservation. Retries must not double charge.

## Plans
- Monthly plan credits reset each period and do not roll over.
- Add-on credits never expire and are used after plan credits.
- Free credits expire after the configured number of days.

## Billing provider
- Creem. Verify the signature on the raw body first (read the Creem docs for the exact header and algorithm before building it), then dedupe by event id, then update state.
- Plan state lives in `subscriptions`. The webhook route is a danger zone.

## Spend caps
- Daily provider spend cap stops new searches when exceeded. Alert on 80%.
