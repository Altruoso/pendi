import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigRepository, type ConfigRow } from '@pendi/data';
import { AuditService } from '../audit/audit.service';
import type { AdminContext } from '../common/admin-request';
import { DbService } from '../db/db.service';

const KEY = 'support';
const RECORD_ID = 'config:support';

const BRAND_KEY = 'brand';
const BRAND_RECORD_ID = 'config:brand';

const ASSET_KEY = 'assets';
const ASSET_RECORD_ID = 'config:assets';

/**
 * Read-and-increment in ONE statement, evaluated by the store against the row it
 * writes. Computed in JS it would be two transactions, and two admins clicking
 * together both read n and both write n+1 — the epoch advances once for two
 * deliberate busts, silently. Inside the write, the store either serialises them
 * or refuses the loser with a conflict it says is retryable.
 *
 * `version ?? 0` covers no row AND a row without a version: `config` is one
 * table shared by every settings key, so nothing guarantees a bump created it.
 * The RETURN projection matches `ConfigRepository.get`, so the caller gets the
 * row THIS bump produced rather than a re-read showing someone else's later one.
 */
const BUMP_SQL = `UPSERT ONLY type::record('config', $key) SET
    version = (version ?? 0) + 1,
    enabled = true,
    updatedBy = $by,
    updatedAt = $at
  RETURN meta::id(id) AS id, version, enabled, updatedAt, updatedBy`;

/** SurrealDB answers a simultaneous second bump with "Transaction conflict:
 *  Resource busy. This transaction can be retried" rather than losing it, so
 *  retrying is what turns two clicks into two epochs instead of one error. */
const BUMP_ATTEMPTS = 5;

const isWriteConflict = (e: unknown): boolean =>
  /transaction conflict|resource busy|can be retried/i.test(
    e instanceof Error ? e.message : String(e),
  );

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** `version` is required here and optional on `ConfigRow` because the statement
 *  that returned this row is the one that just set it. */
type BumpedAssetRow = ConfigRow & { version: number };

/** Which illustration kit the SIGNED-OUT welcome screen uses. */
export type WelcomeKitValue = 'retro-warm' | 'pendulum';

/** Every mutation here is audit-logged, like the rest of the admin console. */
@Injectable()
export class SettingsService {
  constructor(
    private readonly config: ConfigRepository,
    private readonly audit: AuditService,
    private readonly db: DbService,
  ) {}

  getDiscord(): Promise<ConfigRow | null> {
    return this.config.get(KEY);
  }

  async setDiscord(
    url: string,
    enabled: boolean,
    admin: AdminContext,
  ): Promise<ConfigRow | null> {
    const before = await this.config.get(KEY);
    const after = await this.config.upsert(KEY, {
      discordUrl: url,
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

  /** Null until it has ever been bumped. */
  getAssets(): Promise<ConfigRow | null> {
    return this.config.get(ASSET_KEY);
  }

  /** Retries ONLY the conflict the store says is retryable; anything else is a
   *  real failure and propagates on the first attempt. */
  private async incrementAssetVersion(
    admin: AdminContext,
  ): Promise<BumpedAssetRow> {
    for (let attempt = 1; ; attempt++) {
      try {
        const [row] = await this.db.getDb().query<[BumpedAssetRow]>(BUMP_SQL, {
          key: ASSET_KEY,
          by: admin.email,
          at: new Date().toISOString(),
        });
        // The `query<[BumpedAssetRow]>` cast is an assertion about the
        // statement, not a validation of the answer. Checked here, where a bad
        // answer is still an error and not a toast reading "epoch is now
        // vundefined".
        if (typeof row?.version !== 'number') {
          throw new Error('The asset epoch bump returned no version.');
        }
        return row;
      } catch (e) {
        if (attempt >= BUMP_ATTEMPTS || !isWriteConflict(e)) throw e;
        // Spread the retries so two clients that collided do not collide again
        // on the same schedule.
        await sleep(10 * attempt + Math.random() * 10);
      }
    }
  }

  /**
   * The "make every browser re-fetch" button.
   *
   * Increments rather than accepting a value, because the number means nothing
   * on its own — its only job is to DIFFER from the one clients hold, and an
   * admin free to type it can type one already used, silently un-busting the
   * cache for everybody still on that version.
   *
   * Worth auditing more than most config writes: it leaves no visible diff on
   * any page, so the log is the only record that it happened and who did it.
   */
  async bustAssets(admin: AdminContext): Promise<ConfigRow> {
    // Labels the audit entry create-or-update and nothing more — the statement
    // decides the value — so the worst a race costs here is a wrong label.
    const before = await this.config.get(ASSET_KEY);
    const after = await this.incrementAssetVersion(admin);
    await this.audit.record({
      admin,
      action: before ? 'update' : 'create',
      entity: 'config',
      recordId: ASSET_RECORD_ID,
      // Derived from the write rather than from the read above, so it is the
      // value the statement actually incremented from.
      before: before ? { version: after.version - 1 } : null,
      after: { version: after.version },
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
