import { type ChatPlatformKind, IntegrationLink } from "@pendi/types";
import { BaseRepository } from "../base.repository";
import { resultCarrying, runQuery } from "../internal/query";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/**
 * The one clock this file reads. A stamp written onto a row IS a wall-clock
 * read, so it is taken here rather than accepted from a caller — the same rule
 * `todos.repository.ts` states in full.
 */
const nowIso = () => new Date().toISOString();

/** Wrap a batch so it applies all-or-nothing. SurrealDB commits each statement
 *  of an unwrapped multi-statement query SEPARATELY, so the displace-then-link
 *  write below would otherwise be interruptible exactly between the two — and
 *  the interruption leaves a platform account linked to NOBODY, which no later
 *  write repairs because the link it would have replaced is already gone. The
 *  same idiom guards the other delete-then-insert writes in this package
 *  (`AvailabilityMarksRepository.atomically`, `CalendarRepository`). */
const atomically = (stmts: readonly string[]): string =>
  ["BEGIN TRANSACTION;", ...stmts, "COMMIT TRANSACTION;"].join("\n");

/**
 * A stored link, plus the owner the wire shape deliberately omits.
 *
 * {@link IntegrationLink} has no `user` because it is what the OWNER is shown
 * (the Todo pattern); the identity lookup, which runs before anybody is
 * authenticated, exists precisely to learn who the owner is — so it returns
 * this instead.
 */
export type IntegrationLinkRow = IntegrationLink & { user: string };

/**
 * A pending approval: a platform account that has ASKED to link, and nothing
 * more. It names no Pendi user, because none is decided until somebody approves
 * it in their own browser — which is also why this table is exempt from the
 * user purge (see purge.ts).
 *
 * `codeHash` is a hash of the one-time code, never the code: a stolen database
 * dump must not contain anything that can be pasted into an approval page.
 */
export interface IntegrationLinkRequestRow {
  codeHash: string;
  platform: ChatPlatformKind;
  platformUserId: string;
  label?: string;
  expiresAt: string;
  createdAt: string;
}

/** What starting a link records — see {@link IntegrationLinkRepository.createRequest}. */
export interface IntegrationLinkRequestInput {
  codeHash: string;
  platform: ChatPlatformKind;
  platformUserId: string;
  label?: string;
  expiresAt: string;
}

/** What an approval carries into the link row. */
export interface IntegrationLinkInput {
  platform: ChatPlatformKind;
  platformUserId: string;
  label?: string;
  timezone?: string;
}

/**
 * Links between chat-platform accounts and Pendi accounts, plus the short-lived
 * approval requests that create them. Two tables, one repository, because they
 * are two halves of a single handshake: a request exists only to become a link,
 * and the approval that turns one into the other has to be a single act.
 *
 * The rule the storage enforces: **one platform account speaks for exactly one
 * Pendi account.** That is the `integration_link_identity` UNIQUE index, and
 * {@link upsertLink} is what makes a second approval MOVE the link rather than
 * fail — with the displaced account reported, so somebody can be told.
 */
export class IntegrationLinkRepository extends BaseRepository {
  protected tableName = "integration_link";

  private toLink(raw: unknown): IntegrationLink | null {
    const parsed = IntegrationLink.safeParse(this.plain(raw));
    return parsed.success ? parsed.data : null;
  }

  /** One pending-approval row, or null if it is not one. Shared by the peek and
   *  the consume so the two doors can never disagree about the shape. */
  private toRequestRow(raw: unknown): IntegrationLinkRequestRow | null {
    const row = this.plain(raw);
    if (
      !row ||
      typeof row.codeHash !== "string" ||
      typeof row.platform !== "string" ||
      typeof row.platformUserId !== "string" ||
      typeof row.expiresAt !== "string"
    ) {
      return null;
    }
    return {
      codeHash: row.codeHash,
      platform: row.platform as ChatPlatformKind,
      platformUserId: row.platformUserId,
      ...(typeof row.label === "string" ? { label: row.label } : {}),
      expiresAt: row.expiresAt,
      createdAt:
        typeof row.createdAt === "string" ? row.createdAt : row.expiresAt,
    };
  }

  /**
   * Read a pending approval WITHOUT spending it — the approval page's peek.
   *
   * The difference from {@link consumeRequest} is the entire reason both exist.
   * That one is `DELETE … RETURN BEFORE`, single-use by construction, and it is
   * the APPROVE step. Peeking through it would burn the code while the page was
   * still drawing, so the button the person then clicked would 404 the very
   * link they were reading. This one touches nothing.
   *
   * Expiry is the CALLER's comparison, exactly as on {@link consumeRequest}:
   * this returns whatever row the hash names, and the service compares
   * `expiresAt` and answers 404. Keeping the predicate free of a clock keeps
   * both doors reading the same rows, so a code cannot look absent to the page
   * and present to the approve.
   *
   * Reading is not approving: this says what is being asked for, and only
   * {@link consumeRequest} spends it.
   */
  async findRequestByCodeHash(
    codeHash: string,
  ): Promise<IntegrationLinkRequestRow | null> {
    const [rows] = await runQuery(
      this.db,
      `SELECT * FROM integration_link_request WHERE codeHash = $hash LIMIT 1;`,
      { hash: codeHash },
    );
    return this.toRequestRow((rows as unknown[])?.[0]);
  }

  /**
   * Record a pending approval, and sweep whatever has expired while we were
   * here.
   *
   * The sweep is opportunistic rather than a cron because these rows are the
   * cheapest possible garbage: single-use, ten minutes old at most, and only
   * ever created by somebody actively asking to link. Piggy-backing it on the
   * one write that creates them means the table is bounded by "links started in
   * the last ten minutes" without a scheduler to own, and it costs a scan of a
   * table that is empty in the steady state.
   */
  async createRequest(req: IntegrationLinkRequestInput): Promise<void> {
    const now = nowIso();
    await runQuery(
      this.db,
      atomically([
        `DELETE integration_link_request WHERE expiresAt < $now;`,
        `CREATE integration_link_request CONTENT $row;`,
      ]),
      {
        now,
        row: {
          codeHash: req.codeHash,
          platform: req.platform,
          platformUserId: req.platformUserId,
          ...(req.label ? { label: req.label } : {}),
          expiresAt: req.expiresAt,
          createdAt: now,
        },
      },
    );
  }

  /**
   * Take the pending approval this code names, and take it exactly once.
   *
   * ONE statement, `DELETE … RETURN BEFORE`, because the read and the
   * invalidation must not be separable: split into a SELECT and a DELETE, two
   * browsers replaying the same link could both pass the read. Here the second
   * one gets nothing at all.
   *
   * Expiry is NOT checked. A code past its window is still CONSUMED by the
   * attempt — that is what single-use means — and the caller compares
   * `expiresAt` and refuses. Filtering expired rows out of the predicate would
   * leave a burnt code sitting in the table, valid-looking, until the sweep.
   */
  async consumeRequest(
    codeHash: string,
  ): Promise<IntegrationLinkRequestRow | null> {
    const [rows] = await runQuery(
      this.db,
      `DELETE integration_link_request WHERE codeHash = $hash RETURN BEFORE;`,
      { hash: codeHash },
    );
    return this.toRequestRow((rows as unknown[])?.[0]);
  }

  /**
   * Link a platform account to a Pendi account, displacing whoever held it.
   *
   * The identity index is UNIQUE, so this cannot be an INSERT that hopes: the
   * write deletes any row for the identity and creates the new one in ONE
   * transaction, which is both how the constraint is satisfied and why a
   * half-applied move is impossible.
   *
   * **Displacement is reported, never silent.** If the platform account was
   * somebody else's, that person has just lost a door into their account
   * without touching anything, and the caller owes them a notification. A
   * repository that swallowed it would make that impossible to write later.
   *
   * Re-approving your OWN link mints a fresh row, so `createdAt` reads "when
   * this connection was last approved" — which is the honest answer for a
   * consent record, and the reason it is not carried over.
   */
  async upsertLink(
    userId: string,
    input: IntegrationLinkInput,
  ): Promise<{ link: IntegrationLink; displacedUserId?: string }> {
    const id = crypto.randomUUID();
    const row = {
      user: userId,
      platform: input.platform,
      platformUserId: input.platformUserId,
      ...(input.label ? { label: input.label } : {}),
      ...(input.timezone ? { timezone: input.timezone } : {}),
      createdAt: nowIso(),
    };
    const stmts = [
      `LET $displaced = (DELETE integration_link
         WHERE platform = $platform AND platformUserId = $pid RETURN BEFORE);`,
      `LET $made = (CREATE type::record('integration_link', $lid) CONTENT $row);`,
      `RETURN { displaced: $displaced, made: $made };`,
    ];
    const results = await runQuery(this.db, atomically(stmts), {
      platform: input.platform,
      pid: input.platformUserId,
      lid: id,
      row,
    });
    // Addressed by what it CARRIES, never by position: `BEGIN` and `COMMIT` each
    // occupy a result slot, so an added statement would silently re-point an
    // index and hand back the wrong half of this write.
    const out = resultCarrying(results, "displaced");
    const displaced = Array.isArray(out?.displaced)
      ? (out.displaced as unknown[])
      : [];
    const displacedUserId = displaced
      .map((r) => this.plain(r)?.user)
      .find((u): u is string => typeof u === "string" && u !== userId);
    const madeRows = Array.isArray(out?.made) ? (out.made as unknown[]) : [];
    const created = madeRows.length
      ? this.toLink({ ...(this.plain(madeRows[0]) ?? {}), id })
      : null;
    return {
      // The row we just wrote, read back from what the write returned — and
      // reconstructed only if the engine answered with nothing recognisable.
      link: created ?? IntegrationLink.parse({ ...row, id }),
      ...(displacedUserId ? { displacedUserId } : {}),
    };
  }

  /**
   * Who a platform account belongs to. The first question every bot command
   * asks, served by the UNIQUE identity index, and the reason it returns the
   * OWNER-bearing row rather than the wire shape.
   */
  async findByIdentity(
    platform: ChatPlatformKind,
    platformUserId: string,
  ): Promise<IntegrationLinkRow | null> {
    const [rows] = await runQuery(
      this.db,
      `SELECT *, meta::id(id) AS id FROM integration_link
        WHERE platform = $platform AND platformUserId = $pid LIMIT 1;`,
      { platform, pid: platformUserId },
    );
    const first = (rows as unknown[])?.[0];
    const plain = this.plain(first);
    const link = this.toLink(first);
    if (!link || typeof plain?.user !== "string") return null;
    return { ...link, user: plain.user };
  }

  /** Every platform account this person has connected — the Settings list. */
  async listForUser(userId: string): Promise<IntegrationLink[]> {
    const [rows] = await runQuery(
      this.db,
      `SELECT *, meta::id(id) AS id FROM integration_link
        WHERE ${USER_WHERE} ORDER BY createdAt ASC;`,
      { uid: userId },
    );
    return ((rows as unknown[]) ?? []).flatMap((r) => {
      const link = this.toLink(r);
      return link ? [link] : [];
    });
  }

  /** Disconnect one link. User-scoped, so holding an id buys nothing. */
  async deleteById(userId: string, id: string): Promise<void> {
    await runQuery(
      this.db,
      `DELETE integration_link WHERE meta::id(id) = $lid AND ${USER_WHERE};`,
      { lid: id, uid: userId },
    );
  }

  /**
   * Stamp a link as used, for the audit line in Settings ("last acted for you
   * 4 minutes ago"). Addressed by record id rather than by predicate because
   * this runs on EVERY session mint — ids here are minted by
   * {@link upsertLink}, so the exposed id and the record id are one string.
   *
   * Deliberately not user-scoped: the caller has just resolved this link BY
   * identity and is about to act as its owner. Adding a `user` clause would
   * only re-assert what the row it was handed already says.
   */
  async touchLastUsed(id: string): Promise<void> {
    await runQuery(
      this.db,
      `UPDATE type::record('integration_link', $lid) SET lastUsedAt = $now;`,
      { lid: id, now: nowIso() },
    );
  }
}
