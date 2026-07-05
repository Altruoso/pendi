import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NormalizedSubEvent, SubStatus } from '@pendi/types';
import type { BillingProvider, BillingRef } from '../billing-provider';

/**
 * The single RevenueCat adapter for BOTH stores (iOS + Android). Store
 * attribution comes from the RC event's own `store` field, so there is nothing
 * platform-specific here — the mobile issues (#99/#100) own only their client.
 *
 * Reconcile-via-GET hits `GET /v1/subscribers/{app_user_id}` (app_user_id ===
 * our userId). Webhooks are parsed by `parseWebhook`; the public webhook
 * controller verifies the shared secret and hands events to `applyEvent`.
 */
@Injectable()
export class RevenueCatBillingProvider implements BillingProvider {
  readonly kind = 'rc' as const;
  private readonly log = new Logger(RevenueCatBillingProvider.name);
  private readonly apiKey?: string;
  private readonly entitlementId: string;

  constructor(private readonly config: ConfigService) {
    this.apiKey = this.config.get<string>('REVENUECAT_API_KEY');
    this.entitlementId =
      this.config.get<string>('REVENUECAT_ENTITLEMENT_ID') ?? 'pendi_ai';
  }

  /** Configured once an RC API key is present (mobile store validation live). */
  get configured(): boolean {
    return !!this.apiKey;
  }

  /** Authoritative remote state for a user. Null when RC is unconfigured or the
   *  subscriber has no relevant entitlement. Throws on a transient API failure
   *  so `applyEvent` releases its claim and RC retries. */
  async getRemoteState(userId: string): Promise<NormalizedSubEvent | null> {
    if (!this.apiKey) return null;
    const res = await fetch(
      `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`,
      { headers: { Authorization: `Bearer ${this.apiKey}` } },
    );
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`RevenueCat GET subscriber ${res.status}`);
    }
    const body = (await res.json()) as RcSubscriberResponse;
    const ent = body.subscriber?.entitlements?.[this.entitlementId];
    const env: NormalizedSubEvent['environment'] = 'production';
    if (!ent) {
      return {
        provider: 'rc',
        userId,
        status: 'expired',
        eventId: `rc-reconcile-${userId}-none`,
        environment: env,
      };
    }
    const expiresAt = ent.expires_date ?? undefined;
    const active = !expiresAt || Date.parse(expiresAt) > Date.now();
    return {
      provider: 'rc',
      userId,
      status: active ? 'active' : 'expired',
      expiresAt,
      store: ent.store,
      subId: ent.product_identifier,
      eventId: `rc-reconcile-${userId}-${expiresAt ?? 'na'}`,
      environment: env,
    };
  }

  /**
   * Delete the RC subscriber (GDPR erase + stop any re-grant). Keyed by
   * app_user_id === our userId, so the deletion retry cron can still call this
   * with the tombstone's userId after the account row is gone. A store sub may
   * still bill until the user cancels in the store — we can only stop OUR
   * re-grant, hence the warning surfaced elsewhere.
   */
  async deleteCustomer(ref: BillingRef): Promise<void> {
    if (!this.apiKey) return;
    const res = await fetch(
      `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(ref.userId)}`,
      { method: 'DELETE', headers: { Authorization: `Bearer ${this.apiKey}` } },
    );
    if (!res.ok && res.status !== 404) {
      throw new Error(`RevenueCat DELETE subscriber ${res.status}`);
    }
  }

  /** Map an RC webhook body to normalized event(s). */
  parseWebhook(payload: unknown): NormalizedSubEvent | null {
    const evt = (payload as { event?: RcWebhookEvent })?.event;
    if (!evt?.app_user_id || !evt.type) return null;
    const status = RC_STATUS[evt.type];
    if (!status) return null; // informational events (e.g. TEST) → ignore
    const expiresAt = evt.expiration_at_ms
      ? new Date(evt.expiration_at_ms).toISOString()
      : undefined;
    const graceUntil = evt.grace_period_expiration_at_ms
      ? new Date(evt.grace_period_expiration_at_ms).toISOString()
      : undefined;
    const trialing = evt.period_type === 'TRIAL';
    return {
      provider: 'rc',
      userId: evt.app_user_id,
      status: trialing && status === 'active' ? 'trialing' : status,
      expiresAt,
      graceUntil,
      store: evt.store,
      subId: evt.product_id,
      eventId:
        evt.id ??
        `${evt.type}-${evt.app_user_id}-${evt.event_timestamp_ms ?? ''}`,
      environment: evt.environment === 'SANDBOX' ? 'sandbox' : 'production',
    };
  }
}

/** RC status mapping — event type → normalized status. */
const RC_STATUS: Record<string, SubStatus | undefined> = {
  INITIAL_PURCHASE: 'active',
  RENEWAL: 'active',
  UNCANCELLATION: 'active',
  PRODUCT_CHANGE: 'active',
  SUBSCRIPTION_EXTENDED: 'active',
  NON_RENEWING_PURCHASE: 'active',
  CANCELLATION: 'canceled', // auto-renew off; access kept until expiration
  EXPIRATION: 'expired',
  BILLING_ISSUE: 'grace',
  SUBSCRIPTION_PAUSED: 'paused',
  REFUND_REVERSED: 'active',
};

interface RcEntitlement {
  expires_date?: string | null;
  product_identifier?: string;
  store?: string;
}
interface RcSubscriberResponse {
  subscriber?: { entitlements?: Record<string, RcEntitlement> };
}
interface RcWebhookEvent {
  id?: string;
  type: string;
  app_user_id: string;
  store?: string;
  product_id?: string;
  period_type?: string;
  environment?: string;
  expiration_at_ms?: number;
  grace_period_expiration_at_ms?: number;
  event_timestamp_ms?: number;
}
