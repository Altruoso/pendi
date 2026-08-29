import type { ConfigService } from '@nestjs/config';
import { NotificationsConfig } from './notifications.config';

const PEM = [
  '-----BEGIN PRIVATE KEY-----',
  'MIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQg',
  '-----END PRIVATE KEY-----',
].join('\n');

/** Compose forwards an unset variable as the empty string, so absence is `''`
 *  here rather than `undefined`. */
function config(env: Record<string, string>): NotificationsConfig {
  const cfg = {
    get: (key: string) => env[key] ?? '',
  } as unknown as ConfigService;
  return new NotificationsConfig(cfg);
}

const IDS = {
  APNS_KEY_ID: 'K1',
  APNS_TEAM_ID: 'T1',
  APNS_BUNDLE_ID: 'io.pendi.app',
};

describe('NotificationsConfig.apns', () => {
  it('takes the key inline as raw PEM', () => {
    expect(config({ ...IDS, APNS_KEY_VAL: PEM })?.apns()?.key).toBe(PEM);
  });

  it('takes the key inline as base64', () => {
    const encoded = Buffer.from(PEM, 'utf8').toString('base64');
    expect(config({ ...IDS, APNS_KEY_VAL: encoded })?.apns()?.key).toBe(PEM);
  });

  it('restores newlines a single-line env value escaped', () => {
    const escaped = PEM.replace(/\n/g, '\\n');
    expect(config({ ...IDS, APNS_KEY_VAL: escaped })?.apns()?.key).toBe(PEM);
  });

  it('falls back to the path when no key is inlined', () => {
    const c = config({ ...IDS, APNS_KEY_PATH: '/keys/AuthKey.p8' });
    expect(c.apns()?.key).toBe('/keys/AuthKey.p8');
  });

  // `apn` reads anything without a PEM header as a FILENAME, so a value that
  // decodes to neither must not reach it — the path is the better guess.
  it('ignores an inline value that is not a key', () => {
    const c = config({
      ...IDS,
      APNS_KEY_VAL: 'not-a-key',
      APNS_KEY_PATH: '/keys/AuthKey.p8',
    });
    expect(c.apns()?.key).toBe('/keys/AuthKey.p8');
  });

  it('disables itself when neither the key nor the path is set', () => {
    expect(config(IDS).apns()).toBeNull();
  });

  it('disables itself when the key is present but an id is missing', () => {
    expect(config({ APNS_KEY_VAL: PEM }).apns()).toBeNull();
  });

  it('reads production as an explicit opt-in', () => {
    const base = { ...IDS, APNS_KEY_VAL: PEM };
    expect(config(base).apns()?.production).toBe(false);
    expect(
      config({ ...base, APNS_PRODUCTION: 'TRUE' }).apns()?.production,
    ).toBe(true);
  });
});
