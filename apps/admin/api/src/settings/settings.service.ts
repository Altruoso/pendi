import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigRepository, type ConfigRow } from '@pendi/data';
import { AuditService } from '../audit/audit.service';
import type { AdminContext } from '../common/admin-request';
import { DbService } from '../db/db.service';

/** The config singleton key for the community/support settings. */
const KEY = 'support';
const RECORD_ID = 'config:support';

/** The config singleton key for brand/appearance settings. */
const BRAND_KEY = 'brand';
const BRAND_RECORD_ID = 'config:brand';

/** The config singleton key for the static-asset cache epoch. */
const ASSET_KEY = 'assets';
const ASSET_RECORD_ID = 'config:assets';

/**
 * Read-and-increment in ONE statement, evaluated by the store against the row it
 * is writing. That is the whole point: a bump computed in JS between a read and
 * a write is two transactions, and two admins clicking together both read n and
 * both write n+1 — the epoch advances once for two deliberate busts, silently.
 * Here the arithmetic happens inside the write, so the store either serialises
 * the two or refuses the loser with a conflict it tells us is retryable.
 *
 * `version ?? 0` covers both empty cases — no row yet, and a row that exists
 * without a version — because `config` is one table shared by every settings key
 * and nothing guarantees this one was created by a bump.
 *
 * The RETURN projection is deliberately the shape `ConfigRepository.get` hands
 * back (`meta::id(id) AS id`), so the caller gets the row THIS bump produced
 * rather than a re-read that may already show someone else's later one.
 */
const BUMP_SQL = `UPSERT ONLY type::record('config', $key) SET
    version = (version ?? 0) + 1,
    enabled = true,
    updatedBy = $by,
    updatedAt = $at
  RETURN meta::id(id) AS id, version, enabled, updatedAt, updatedBy`;

/**
 * How many times a bump re-runs when the store rejects it for a write conflict.
 * SurrealDB answers a genuinely simultaneous second bump with "Transaction
 * conflict: Resource busy. This transaction can be retried" instead of losing
 * one of them, so retrying is how that promise gets kept and how two admins
 * clicking at once end up with two epochs rather than one error.
 */
const BUMP_ATTEMPTS = 5;

/** The store's own words for "you lost a race; run it again". */
const isWriteConflict = (e: unknown): boolean =>
  /transaction conflict|resource busy|can be retried/i.test(
    e instanceof Error ? e.message : String(e),
  );

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The `assets` row as the bump statement returns it. `version` is not optional
 * here the way it is on `ConfigRow`, because the statement that produced this
 * row is the one that just set it.
 */
type BumpedAssetRow = ConfigRow & { version: number };

/** Which illustration kit the signed-out welcome screen uses. */
export type WelcomeKitValue = 'retro-warm' | 'pendulum';

/** Reads/writes the global support config (Discord URL + enabled flag). Every
 *  mutation is audit-logged, like the rest of the admin console. */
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

  /** The current static-asset cache epoch (null until it has ever been bumped). */
  getAssets(): Promise<ConfigRow | null> {
    return this.config.get(ASSET_KEY);
  }

  /**
   * Run BUMP_SQL, retrying only the conflict the store says is retryable. Any
   * other failure is a real failure and propagates on the first attempt.
   */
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
        // The `query<[BumpedAssetRow]>` cast above is unchecked — it is an
        // assertion about the statement, not a validation of the answer — and
        // the console is promised a number it renders straight into a toast. So
        // check it once, here, where the failure is still an error rather than a
        // toast reading "epoch is now vundefined".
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
   * Bump the asset cache epoch — the "make every browser re-fetch" button.
   *
   * Increments rather than taking a value from the caller, because the number
   * means nothing on its own: its only job is to DIFFER from the one clients
   * already have. Letting an admin type it invites typing one that has been used
   * before, which silently un-busts the cache for anyone still holding that
   * version. Monotonic and server-side — see BUMP_SQL for how the increment
   * stays monotonic when two admins press the button at the same moment.
   *
   * Audited like every other config write, and worth auditing more than most:
   * this is a change with no visible diff on any page, so the log is the only
   * record that it happened and who did it.
   */
  async bustAssets(admin: AdminContext): Promise<ConfigRow> {
    // This read no longer decides the new value — the statement does. It only
    // labels the audit entry as having created the row or updated an existing
    // one, so the worst a race can cost here is a wrong label, never a repeated
    // epoch.
    const before = await this.config.get(ASSET_KEY);
    const after = await this.incrementAssetVersion(admin);
    await this.audit.record({
      admin,
      action: before ? 'update' : 'create',
      entity: 'config',
      recordId: ASSET_RECORD_ID,
      // The statement computed `after = before + 1` itself, so this is the value
      // it actually incremented from, rather than whatever the read above
      // happened to catch a moment earlier. It is 0 only when the statement
      // genuinely incremented from nothing — a row that existed without a
      // version — which is the same 0 the old read-then-add recorded, arrived at
      // by measuring the write instead of guessing ahead of it.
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
