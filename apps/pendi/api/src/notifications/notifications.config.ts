import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface ApnsConfig {
  /** The .p8 auth key — PEM contents, or a path to read them from. `apn`
   *  accepts either, distinguishing them by the PEM header. */
  key: string;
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

/** Each getter answers null when its transport is unconfigured, which is how a
 *  sender disables itself. */
@Injectable()
export class NotificationsConfig {
  constructor(private readonly cfg: ConfigService) {}

  /** A file path, or the parsed JSON — raw or base64. */
  fcmCredential(): string | Record<string, unknown> | null {
    const path = this.cfg.get<string>('FCM_SERVICE_ACCOUNT_PATH');
    if (path) return path; // firebase-admin's cert() reads a path string directly
    const inline = this.cfg.get<string>('FCM_SERVICE_ACCOUNT_JSON');
    if (!inline) return null;
    return parseJsonMaybeBase64(inline);
  }

  apns(): ApnsConfig | null {
    // Inline first: a container has an environment but rarely a filesystem to
    // put a key on, which is why FCM and Sign in with Apple both take theirs
    // this way too.
    const key =
      parsePemMaybeBase64(this.cfg.get<string>('APNS_KEY_VAL')) ??
      this.cfg.get<string>('APNS_KEY_PATH');
    const keyId = this.cfg.get<string>('APNS_KEY_ID');
    const teamId = this.cfg.get<string>('APNS_TEAM_ID');
    const bundleId = this.cfg.get<string>('APNS_BUNDLE_ID');
    if (!key || !keyId || !teamId || !bundleId) return null;
    return {
      key,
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
      subject: this.cfg.get<string>('VAPID_SUBJECT') ?? 'mailto:hello@pendi.io',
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

/**
 * A PEM private key however it survived the environment: raw, base64, or with
 * its newlines backslash-escaped. Null when unset or when the value does not
 * decode to a PEM block — the caller then falls back to `APNS_KEY_PATH`, rather
 * than handing `apn` a string it would try to open as a filename.
 */
function parsePemMaybeBase64(value: string | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  const unescaped = raw.replace(/\\n/g, '\n');
  if (unescaped.includes('-----BEGIN')) return unescaped;
  const decoded = Buffer.from(raw, 'base64').toString('utf8');
  return decoded.includes('-----BEGIN') ? decoded : null;
}
