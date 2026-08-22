import { type ChatPlatformKind, IntegrationLink } from "@pendi/types";
import { BaseRepository } from "../base.repository";
import {
  chunkIds,
  MAX_IN_LIST,
  resultCarrying,
  runQuery,
} from "../internal/query";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/** The one clock this file reads — taken here rather than accepted from a
 *  caller, the rule `todos.repository.ts` states in full. */
const nowIso = () => new Date().toISOString();

/** Wrap a batch so it applies all-or-nothing. **SurrealDB commits each statement
 *  of an unwrapped multi-statement query SEPARATELY**, so the displace-then-link
 *  write below would otherwise be interruptible between the two, leaving a
 *  platform account linked to NOBODY — which no later write repairs, because the
 *  link it would have replaced is already gone. */
const atomically = (stmts: readonly string[]): string =>
  ["BEGIN TRANSACTION;", ...stmts, "COMMIT TRANSACTION;"].join("\n");

/** A stored link, plus the owner {@link IntegrationLink} omits because it is
 *  what the OWNER is shown. The identity lookup runs before anybody is
 *  authenticated and exists to learn who that is, so it returns this instead. */
export type IntegrationLinkRow = IntegrationLink & { user: string };

/**
 * A pending approval: a platform account that has ASKED to link, and nothing
 * more. It names no Pendi user, because none is decided until somebody approves
 * it in their own browser — **which is why this table is exempt from the user
 * purge** (see purge.ts).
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

  /** Shared by the peek and the consume, so the two doors can never disagree
   *  about the shape. */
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
   * {@link consumeRequest} is the APPROVE step and is single-use, so peeking
   * through it would burn the code while the page was still drawing and 404 the
   * button the person then clicked.
   *
   * **Expiry is the CALLER's comparison**, exactly as on
   * {@link consumeRequest}: a clock in the predicate would let a code look
   * absent to the page and present to the approve.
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

  /** Record a pending approval, and sweep whatever has expired while we were
   *  here. The sweep rides on the one write that creates these rows rather than
   *  a cron: it bounds the table with no scheduler to own, and costs a scan of a
   *  table that is empty in the steady state. */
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
   * Take the pending approval this code names, and take it exactly once. ONE
   * statement, because a SELECT plus a DELETE would let two browsers replaying
   * the same link both pass the read.
   *
   * **Expiry is NOT checked, and the caller must compare `expiresAt` and
   * refuse.** A code past its window is still CONSUMED by the attempt — that is
   * what single-use means — where filtering expired rows out of the predicate
   * would leave a burnt code sitting in the table, valid-looking, until the
   * sweep.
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
   * Link a platform account to a Pendi account, displacing whoever held it. The
   * identity index is UNIQUE, so the write deletes any row for the identity and
   * creates the new one in ONE transaction.
   *
   * **Displacement is reported, never silent, and the caller owes the displaced
   * person a notification:** they have just lost a door into their account
   * without touching anything.
   *
   * Re-approving your OWN link mints a fresh row, so `createdAt` reads "when
   * this connection was last approved" rather than carrying over.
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

  /** Who a platform account belongs to — asked before anybody is
   *  authenticated, which is why it returns the OWNER-bearing row rather than
   *  the wire shape. */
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

  /**
   * The same question as {@link listForUser}, asked about a whole audience at
   * once — the chat half of a notification broadcast, mirroring
   * `DeviceTokenRepository.listForUsers`.
   *
   * **Users with no link are ABSENT from the map, not present-and-empty**, the
   * convention every batched read in this package follows, so a caller reads a
   * miss as "linked nothing".
   *
   * Chunked rather than one query because the planner abandons the index
   * entirely for a list longer than {@link MAX_IN_LIST} — see that constant.
   *
   * The `user` predicate is a plain `IN` rather than this file's
   * {@link USER_WHERE}, which also accepts a `user:⟨id⟩` record link: an `OR`
   * across two representations is exactly the shape that stops an index being
   * used. Safe because {@link upsertLink}'s CREATE is the only writer of this
   * table's `user` COLUMN and stores a plain string — {@link touchLastUsed},
   * {@link deleteById} and the purge all touch rows here without setting it.
   */
  async listForUsers(
    userIds: string[],
  ): Promise<Map<string, IntegrationLink[]>> {
    const chunks = chunkIds(userIds);
    if (!chunks.length) return new Map();
    const answers = await Promise.all(
      chunks.map((uids) =>
        runQuery(
          this.db,
          `SELECT *, meta::id(id) AS id FROM integration_link
            WHERE user IN $uids ORDER BY createdAt ASC;`,
          { uids },
        ),
      ),
    );
    const out = new Map<string, IntegrationLink[]>();
    for (const [rows] of answers) {
      for (const raw of (rows as unknown[]) ?? []) {
        const owner = this.plain(raw)?.user;
        const link = this.toLink(raw);
        if (!link || typeof owner !== "string") continue;
        const held = out.get(owner);
        if (held) held.push(link);
        else out.set(owner, [link]);
      }
    }
    return out;
  }

  /** Disconnect one link. User-scoped, so holding an id buys nothing. */
  async deleteById(userId: string, id: string): Promise<void> {
    await runQuery(
      this.db,
      `DELETE integration_link WHERE meta::id(id) = $lid AND ${USER_WHERE};`,
      { lid: id, uid: userId },
    );
  }

  /** Stamp a link as used, for the audit line in Settings. **Deliberately not
   *  user-scoped**, unlike everything else here: the caller has just resolved
   *  this link BY identity and is about to act as its owner, so a `user` clause
   *  would only re-assert what the row it was handed already says. */
  async touchLastUsed(id: string): Promise<void> {
    await runQuery(
      this.db,
      `UPDATE type::record('integration_link', $lid) SET lastUsedAt = $now;`,
      { lid: id, now: nowIso() },
    );
  }
}
