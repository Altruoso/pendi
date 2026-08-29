import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Notification, Provider } from 'apn';
import type { DeviceTokenRow } from '@pendi/data';
import { NotificationsConfig } from '../notifications.config';
import {
  flattenData,
  type PushPayload,
  type PushSender,
  type SendOutcome,
} from './sender';

@Injectable()
export class ApnsSender implements PushSender {
  readonly transport = 'apns' as const;
  private readonly log = new Logger('ApnsSender');
  private provider: Provider | null = null;
  private topic = '';

  constructor(config: NotificationsConfig) {
    const a = config.apns();
    if (!a) return;
    try {
      this.provider = new Provider({
        token: { key: a.key, keyId: a.keyId, teamId: a.teamId },
        production: a.production,
      });
      this.topic = a.bundleId;
    } catch (err) {
      this.log.warn(`APNs disabled: ${(err as Error).message}`);
    }
  }

  get enabled(): boolean {
    return this.provider !== null;
  }

  async send(row: DeviceTokenRow, payload: PushPayload): Promise<SendOutcome> {
    if (!this.provider) return { prune: false };
    const note = new Notification();
    note.alert = { title: payload.title, body: payload.body };
    note.topic = this.topic;
    note.sound = 'default';
    note.payload = flattenData(payload.data);
    if (payload.data.collapseKey) {
      note.collapseId = collapseId(payload.data.collapseKey);
      // No length limit of its own, so it keeps the key whole.
      note.threadId = payload.data.conversationId ?? payload.data.collapseKey;
    }
    try {
      const res = await this.provider.send(note, row.token);
      const failure = res.failed[0];
      if (!failure) return { prune: false };
      const reason = failure.response?.reason ?? '';
      const prune =
        reason === 'BadDeviceToken' ||
        reason === 'Unregistered' ||
        reason === 'DeviceTokenNotForTopic' ||
        failure.status === '410';
      if (prune)
        this.log.warn(
          `APNs token dropped (${reason || failure.status}). A token minted ` +
            `against the other gateway reads as BadDeviceToken: check ` +
            `APNS_PRODUCTION against the build's aps-environment.`,
        );
      else this.log.warn(`APNs send failed: ${reason || failure.status}`);
      return { prune };
    } catch (err) {
      this.log.warn(`APNs send error: ${(err as Error).message}`);
      return { prune: false };
    }
  }
}

/**
 * APNs rejects an `apns-collapse-id` over 64 bytes with `InvalidCollapseId`,
 * dropping the notification. A DM's conversation id is 68 — `dm:` and two
 * 32-character user ids — so every direct-message push failed until this.
 *
 * Hashed rather than truncated: two conversations sharing a first participant
 * agree on their first 64 bytes, and collapsing them onto one id would let a
 * notification from one replace a notification from the other.
 */
export function collapseId(key: string): string {
  if (Buffer.byteLength(key, 'utf8') <= 64) return key;
  return createHash('sha256').update(key, 'utf8').digest('hex');
}
