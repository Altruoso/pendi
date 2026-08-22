# Track B, batch 5 — reasoning lifted out of source

## For `docs/ARCHITECTURE.md`, near the deployment/boot section

**When a bootstrap guard fails open and when it fails closed.** The API's
`bootstrap()` carries three guards that answer this question differently, and the
criterion is the CONDITION, not how much the feature matters:

- **Environmental and momentary → fail OPEN.** A missing broker, a stumbling
  session lookup: the next request or the next reconnect can succeed, so refusing
  to serve throws away everything a retry was about to recover. (The
  entitlement-guard and event-bus guards in `main.ts`.)
- **Deterministic and carried by the build → fail CLOSED.** A cron-name collision
  is present on every start of this image and no other, so no restart, wait or
  reconnect changes the answer; serving anyway buys a live API with a sweep that
  will never run, and refusing forfeits nothing that waiting would have saved.
  (`assertEveryCronRegistered`.)

The source now states which side each guard is on and why, but not the general
rule — this is the general rule, and it governs any guard added to a boot path.
