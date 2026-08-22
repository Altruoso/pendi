import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { generateRandomString } from 'better-auth/crypto';
import {
  FriendshipRepository,
  IntegrationLinkRepository,
  NotificationRepository,
  UserRepository,
} from '@pendi/data';
import { resolveNotificationPrefs } from '@pendi/types';
import type {
  ApproveIntegrationLinkRequest,
  ChatPlatformKind,
  IntegrationLink,
  IntegrationLinkRequestInfo,
  IntegrationLinkStatusResponse,
  IntegrationLookupResponse,
  MintIntegrationSessionRequest,
  MintIntegrationSessionResponse,
  StartIntegrationLinkRequest,
  StartIntegrationLinkResponse,
} from '@pendi/types';
import {
  BETTER_AUTH,
  INTEGRATION_SESSION_FIELD,
  type AuthInstance,
} from '../auth/better-auth';
import { RealtimeService } from '../realtime/realtime.service';

/** How long an unapproved code stays offerable (docs/BOT.md). */
const CODE_TTL_MS = 10 * 60 * 1000;

/**
 * How long a minted session lives — short enough that a stolen token is a
 * fifteen-minute problem rather than a standing one. The session-create hook
 * in `better-auth.ts` is guarded so it cannot stretch this back out; the two
 * numbers are one decision (docs/BOT.md § "Minting a session").
 */
const SESSION_TTL_MS = 15 * 60 * 1000;

/** Link codes are stored only as this hash, never in the clear. */
const hashCode = (code: string): string =>
  createHash('sha256').update(code).digest('hex');

const PLATFORM_LABELS: Record<ChatPlatformKind, string> = {
  discord: 'Discord',
};

/**
 * Linking chat-platform accounts to Pendi accounts, and minting the short-lived
 * sessions a bot exchanges a link for (docs/BOT.md). A bot may start a link and
 * ask whether one exists; only the person, signed in as themselves, can turn
 * that into access — or take it away again.
 */
@Injectable()
export class IntegrationsService {
  private readonly log = new Logger(IntegrationsService.name);

  constructor(
    private readonly links: IntegrationLinkRepository,
    private readonly friendships: FriendshipRepository,
    private readonly users: UserRepository,
    private readonly config: ConfigService,
    @Inject(BETTER_AUTH) private readonly auth: AuthInstance,
    @Optional() private readonly notifications?: NotificationRepository,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  private webOrigin(): string {
    return (
      this.config.get<string>('PUBLIC_URL') ?? 'http://localhost:5173'
    ).replace(/\/+$/, '');
  }

  private changed(userId: string): void {
    this.realtime?.emitToUser(userId, { type: 'integrations.changed' });
  }

  /**
   * Start a link: mint a one-time code and store only its hash.
   *
   * The row names no Pendi account — nothing is linked until a person approves
   * it while signed in as themselves, which is what makes this safe for a
   * caller holding nothing but a platform id.
   */
  async startLink(
    req: StartIntegrationLinkRequest,
  ): Promise<StartIntegrationLinkResponse> {
    const code = generateRandomString(32, 'a-z', 'A-Z', '0-9');
    const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();
    await this.links.createRequest({
      codeHash: hashCode(code),
      platform: req.platform,
      platformUserId: req.platformUserId,
      ...(req.label ? { label: req.label } : {}),
      expiresAt,
    });
    return {
      approveUrl: `${this.webOrigin()}/settings/integrations?approve=${encodeURIComponent(code)}`,
      expiresAt,
    };
  }

  /**
   * Has this identity been approved yet — the bot's poll. Answers whether a
   * link exists and echoes back the label the BOT supplied; never a user id, a
   * name, or whether some other identity belongs to the same person.
   */
  async linkStatus(
    platform: ChatPlatformKind,
    platformUserId: string,
  ): Promise<IntegrationLinkStatusResponse> {
    const row = await this.links.findByIdentity(platform, platformUserId);
    if (!row) return { linked: false };
    return { linked: true, ...(row.label ? { label: row.label } : {}) };
  }

  /**
   * Mint a short-lived session for an identity that has ALREADY approved one.
   *
   * **No link, no token.** There is no path from a platform id to an account
   * that has not personally said yes, which is what bounds a leaked service
   * secret by the link table rather than by the user table.
   *
   * `overrideAll` (the trailing `true`) is load-bearing: Better Auth applies its
   * own `expiresAt` AFTER spreading the override, so without it the 15-minute
   * TTL is replaced by the 30-day default and every mint becomes a standing
   * credential.
   */
  async mintSession(
    req: MintIntegrationSessionRequest,
  ): Promise<MintIntegrationSessionResponse> {
    const row = await this.links.findByIdentity(
      req.platform,
      req.platformUserId,
    );
    if (!row) throw new NotFoundException();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    const ctx = await this.auth.$context;
    const session = await ctx.internalAdapter.createSession(
      row.user,
      false,
      { expiresAt, [INTEGRATION_SESSION_FIELD]: req.platform },
      true,
    );
    await this.links.touchLastUsed(row.id);
    this.log.log(
      `Integration session minted platform=${req.platform} platformUserId=${req.platformUserId} userId=${row.user}`,
    );
    return {
      token: session.token,
      expiresAt: expiresAt.toISOString(),
      userId: row.user,
      ...(row.timezone ? { timezone: row.timezone } : {}),
    };
  }

  list(userId: string): Promise<IntegrationLink[]> {
    return this.links.listForUser(userId);
  }

  /**
   * What a pending code is asking for, so the approval page can name it — a
   * peek that never spends the code.
   *
   * Expired, already-consumed and never-existed are the SAME plain 404, which
   * is why the expiry comparison lives here rather than in the query: nothing
   * lets somebody guessing codes learn they guessed a real one.
   */
  async requestInfo(code: string): Promise<IntegrationLinkRequestInfo> {
    const row = await this.links.findRequestByCodeHash(hashCode(code));
    if (!row || Date.parse(row.expiresAt) <= Date.now()) {
      throw new NotFoundException();
    }
    return {
      platform: row.platform,
      ...(row.label ? { label: row.label } : {}),
    };
  }

  /**
   * Approve a pending link, as the signed-in user — the only place a platform
   * identity is ever bound to an account.
   *
   * The consume runs BEFORE the expiry check on purpose: the attempt spends the
   * code whether or not it was still valid (docs/BOT.md § "Linking an
   * account").
   */
  async approve(
    userId: string,
    req: ApproveIntegrationLinkRequest,
  ): Promise<IntegrationLink> {
    const row = await this.links.consumeRequest(hashCode(req.code));
    if (!row || Date.parse(row.expiresAt) <= Date.now()) {
      throw new NotFoundException();
    }
    const { link, displacedUserId } = await this.links.upsertLink(userId, {
      platform: row.platform,
      platformUserId: row.platformUserId,
      ...(row.label ? { label: row.label } : {}),
      ...(req.timezone ? { timezone: req.timezone } : {}),
    });
    if (displacedUserId)
      await this.tellDisplaced(displacedUserId, row.platform);
    if (req.chatNudges) await this.enableChatNudges(userId);
    this.changed(userId);
    return link;
  }

  /**
   * Record the approval page's "Pendi may speak first here" answer.
   *
   * MERGED, never blind-replaced: the stored blob is content-replaced
   * downstream, so writing `{ chatNudges: true }` alone would un-mute every
   * category this person had ever silenced. `NotificationsService.setPrefs`
   * writes the same blob the same way, or the two corrupt each other.
   */
  private async enableChatNudges(userId: string): Promise<void> {
    try {
      const current = resolveNotificationPrefs(
        (await this.notifications?.getPrefs(userId)) ?? null,
      );
      await this.notifications?.setPrefs(userId, {
        ...current,
        chatNudges: true,
      });
    } catch {
      this.log.warn(`Could not enable chat nudges for user=${userId}`);
    }
  }

  /**
   * Tell someone their platform account now speaks for a different Pendi
   * account. Names the PLATFORM and never the new owner: printing that would
   * turn a courtesy into a way of learning who else uses the same handle.
   */
  private async tellDisplaced(
    userId: string,
    platform: ChatPlatformKind,
  ): Promise<void> {
    // Their link row is gone, so no FURTHER session can be minted — but one
    // minted in the last fifteen minutes is still live, and the bot's cache is
    // keyed by platform identity (`linkStatus` returns no user id), so it has
    // nothing to invalidate against. A cached token would otherwise write the
    // new owner's commands into this account.
    await this.revokePlatformSessions(userId, platform);
    const label = PLATFORM_LABELS[platform];
    try {
      await this.notifications?.append({
        user: userId,
        type: 'integrationDisplaced',
        title: `Your ${label} connection moved`,
        // A link BEGINS on the chat platform; Settings can only approve or
        // disconnect, so "reconnect from Settings" would send them to a page
        // with no button to press.
        body: `That ${label} account is now connected to a different Pendi account, so it can't act here any more. If that wasn't you, ask the bot on ${label} to connect it again.`,
        createdAt: new Date().toISOString(),
      });
    } catch {
      /* best-effort: the link itself is already written */
    }
    this.changed(userId);
  }

  /**
   * Drop every live session a given platform minted for this user. Scoped to
   * the platform on purpose: the person's own browser session carries no marker
   * and must survive, and another platform's link is untouched.
   */
  private async revokePlatformSessions(
    userId: string,
    platform: ChatPlatformKind,
  ): Promise<void> {
    const ctx = await this.auth.$context;
    const sessions = await ctx.internalAdapter.listSessions(userId);
    for (const session of sessions) {
      const marker = (session as unknown as Record<string, unknown>)[
        INTEGRATION_SESSION_FIELD
      ];
      if (marker === platform) {
        await ctx.internalAdapter.deleteSession(session.token);
      }
    }
  }

  /**
   * Disconnect a link, and take the sessions it minted with it — deleting the
   * row alone would leave up to fifteen minutes of already-minted token still
   * working, so "revoke" would have meant "revoke shortly".
   */
  async remove(userId: string, id: string): Promise<void> {
    const link = (await this.links.listForUser(userId)).find(
      (l) => l.id === id,
    );
    if (!link) return;
    await this.links.deleteById(userId, id);
    await this.revokePlatformSessions(userId, link.platform);
    this.changed(userId);
  }

  /**
   * Who a platform id belongs to. Gated on the target being linked AND already
   * an accepted friend of the caller: ungated, this is a people-search
   * primitive that maps third-party handles to real names.
   *
   * Every miss is the same 404 — not linked, not friends, and no such account
   * are indistinguishable, so the difference cannot be used to learn that an
   * account exists.
   */
  async lookup(
    userId: string,
    platform: ChatPlatformKind,
    platformUserId: string,
  ): Promise<IntegrationLookupResponse> {
    const row = await this.links.findByIdentity(platform, platformUserId);
    if (!row) throw new NotFoundException();
    const friendship = await this.friendships.between(userId, row.user);
    if (!friendship || friendship.status !== 'accepted') {
      throw new NotFoundException();
    }
    const user = await this.users.publicById(row.user);
    if (!user) throw new NotFoundException();
    return { userId: row.user, name: user.name };
  }
}
