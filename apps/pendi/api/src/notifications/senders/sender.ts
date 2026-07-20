import type { DeviceTokenRow } from '@pendi/data';
import type { PushNotificationData, PushTransport } from '@pendi/types';

/** A built notification ready to dispatch to one device. */
export interface PushPayload {
  title: string;
  body: string;
  data: PushNotificationData;
}

/** A send result. `prune: true` means the token is permanently dead — drop it. */
export interface SendOutcome {
  prune: boolean;
}

/**
 * One transport adapter (FCM / APNs / Web Push). Each initializes lazily in its
 * constructor and reports `enabled: false` (never throws) when its credentials
 * aren't configured, so a deployment can run any subset of transports.
 */
export interface PushSender {
  readonly transport: PushTransport;
  readonly enabled: boolean;
  send(row: DeviceTokenRow, payload: PushPayload): Promise<SendOutcome>;
}

/** Flatten the typed deep-link data to the string-only map every transport wants. */
export function flattenData(
  data: PushNotificationData,
): Record<string, string> {
  const out: Record<string, string> = { kind: data.kind };
  for (const key of [
    'conversationId',
    'circleId',
    'actorId',
    'storyId',
    'projectId',
    'entityId',
    'date',
    'collapseKey',
  ] as const) {
    const value = data[key];
    if (value) out[key] = value;
  }
  return out;
}
