import type { DeviceTokenRow } from '@pendi/data';
import type { PushNotificationData, PushTransport } from '@pendi/types';

export interface PushPayload {
  title: string;
  body: string;
  data: PushNotificationData;
}

/** `prune: true` means the token is permanently dead and must be dropped. */
export interface SendOutcome {
  prune: boolean;
}

/**
 * An implementation reports `enabled: false` rather than throwing when its
 * credentials are unconfigured, so a deployment can run any subset of
 * transports.
 */
export interface PushSender {
  readonly transport: PushTransport;
  readonly enabled: boolean;
  send(row: DeviceTokenRow, payload: PushPayload): Promise<SendOutcome>;
}

/** Every transport takes string-only data. */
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
