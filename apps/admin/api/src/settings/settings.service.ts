import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigRepository, type ConfigRow } from '@pendi/data';
import { AuditService } from '../audit/audit.service';
import type { AdminContext } from '../common/admin-request';

/** The config singleton key for the community/support settings. */
const KEY = 'support';
const RECORD_ID = 'config:support';

/** The config singleton key for brand/appearance settings. */
const BRAND_KEY = 'brand';
const BRAND_RECORD_ID = 'config:brand';

/** Which illustration kit the signed-out welcome screen uses. */
export type WelcomeKitValue = 'retro-warm' | 'pendulum';

/** Reads/writes the global support config (Discord URL + enabled flag). Every
 *  mutation is audit-logged, like the rest of the admin console. */
@Injectable()
export class SettingsService {
  constructor(
    private readonly config: ConfigRepository,
    private readonly audit: AuditService,
  ) {}

  getDiscord(): Promise<ConfigRow | null> {
    return this.config.get(KEY);
  }

  /** Set or update the URL + whether it's live (set/update/disable in one call). */
  async setDiscord(
    url: string,
    enabled: boolean,
    admin: AdminContext,
  ): Promise<ConfigRow | null> {
    const before = await this.config.get(KEY);
    const after = await this.config.upsert(KEY, {
      discordUrl: url,
      // A blank URL can never be "enabled".
      enabled: enabled && url.trim().length > 0,
      updatedBy: admin.email,
    });
    await this.audit.record({
      admin,
      action: before ? 'update' : 'create',
      entity: 'config',
      recordId: RECORD_ID,
      before: before
        ? { discordUrl: before.discordUrl, enabled: before.enabled }
        : null,
      after: after
        ? { discordUrl: after.discordUrl, enabled: after.enabled }
        : null,
    });
    return after;
  }

  getBrand(): Promise<ConfigRow | null> {
    return this.config.get(BRAND_KEY);
  }

  /** Set which illustration kit the signed-out welcome screen uses. */
  async setBrand(
    welcomeKit: WelcomeKitValue,
    admin: AdminContext,
  ): Promise<ConfigRow | null> {
    const before = await this.config.get(BRAND_KEY);
    const after = await this.config.upsert(BRAND_KEY, {
      welcomeKit,
      enabled: true,
      updatedBy: admin.email,
    });
    await this.audit.record({
      admin,
      action: before ? 'update' : 'create',
      entity: 'config',
      recordId: BRAND_RECORD_ID,
      before: before ? { welcomeKit: before.welcomeKit } : null,
      after: after ? { welcomeKit: after.welcomeKit } : null,
    });
    return after;
  }

  async deleteDiscord(admin: AdminContext): Promise<{ ok: true }> {
    const before = await this.config.get(KEY);
    if (!before) throw new NotFoundException('No Discord URL is set');
    await this.config.remove(KEY);
    await this.audit.record({
      admin,
      action: 'delete',
      entity: 'config',
      recordId: RECORD_ID,
      before: { discordUrl: before.discordUrl, enabled: before.enabled },
      after: null,
    });
    return { ok: true };
  }
}
