import { Injectable } from '@nestjs/common';
import type { NormalizedSubEvent } from '@pendi/types';
import type { BillingProvider } from '../billing-provider';

/**
 * The comp/access-code provider. Comp entitlement is internal (no card, no
 * remote provider), so there is nothing to reconcile — `getRemoteState`
 * returns null. Redemption + grant/revoke live in `EntitlementService`; this
 * exists so the registry is uniform and `percent_off`-at-checkout can hang off
 * it in the provider issues. Always registered (ships in #97).
 */
@Injectable()
export class CompCodeProvider implements BillingProvider {
  readonly kind = 'comp' as const;
  /** Comp is an internal grant channel, not a payment provider — it never
   *  counts toward "payments configured". */
  readonly configured = false;

  async getRemoteState(): Promise<NormalizedSubEvent | null> {
    return null;
  }
}
