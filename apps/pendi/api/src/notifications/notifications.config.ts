import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync } from 'node:fs';

export interface ApnsConfig {
  /** Path to the .p8 auth key (apn reads it). */
  keyPath: string;
  keyId: string;
  teamId: string;
  bundleId: string;
  production: boolean;
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/**
 * Reads optional push-transport credentials from the environment. Each getter
 * returns null when its transport isn't configured, so senders disable cleanly.
 */
@Injectable()
export class NotificationsConfig {
  constructor(private readonly cfg: ConfigService) {}

  /** FCM service account: a file path, or the parsed JSON (raw or base64). */
  fcmCredential(): string | Record<string, unknown> | null {
    const path = this.cfg.get<string>('FCM_SERVICE_ACCOUNT_PATH');
    if (path) return path; // firebase-admin's cert() reads a path string directly
    const inline = this.cfg.get<string>('FCM_SERVICE_ACCOUNT_JSON');
    if (!inline) return null;
    return parseJsonMaybeBase64(inline);
  }

  apns(): ApnsConfig | null {
    const keyPath = this.cfg.get<string>('APNS_KEY_PATH');
    const keyId = this.cfg.get<string>('APNS_KEY_ID');
    const teamId = this.cfg.get<string>('APNS_TEAM_ID');
    const bundleId = this.cfg.get<string>('APNS_BUNDLE_ID');
    if (!keyPath || !keyId || !teamId || !bundleId) return null;
    return {
      keyPath,
      keyId,
      teamId,
      bundleId,
      production:
        (this.cfg.get<string>('APNS_PRODUCTION') ?? '').toLowerCase() ===
        'true',
    };
  }

  vapid(): VapidConfig | null {
    const publicKey = this.cfg.get<string>('VAPID_PUBLIC_KEY');
    const privateKey = this.cfg.get<string>('VAPID_PRIVATE_KEY');
    if (!publicKey || !privateKey) return null;
    return {
      publicKey,
      privateKey,
      subject:
        this.cfg.get<string>('VAPID_SUBJECT') ?? 'mailto:hello@pendi.app',
    };
  }
}

function parseJsonMaybeBase64(value: string): Record<string, unknown> | null {
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    try {
      return JSON.parse(
        Buffer.from(value, 'base64').toString('utf8'),
      ) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
}

export function readApnsKey(keyPath: string): string {
  return readFileSync(keyPath, 'utf8');
}
