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
 * How long a minted session lives.
 *
 * Fifteen minutes, so a bot re-mints per burst of work instead of holding a
 * credential — which makes a stolen token a fifteen-minute problem rather than
 * a standing one. The session-create hook in `better-auth.ts` is guarded so it
 * cannot stretch this back out; the two numbers are one decision, and moving
 * this one without reading that guard would quietly undo it.
 */
const SESSION_TTL_MS = 15 * 60 * 1000;

/** How the code is stored: never itself, only this. */
const hashCode = (code: string): string =>
  createHash('sha256').update(code).digest('hex');

/**
 * Human names for the platforms, keyed BY the enum rather than branched on.
 *
 * A registry keyed by the provider enum is the sanctioned place for a brand
 * name (AI.md, "Provider-agnostic data shapes"): adding Slack is a row here, and
 * nothing above this line learns a vendor exists.
 */
const PLATFORM_LABELS: Record<ChatPlatformKind, string> = {
  discord: 'Discord',
};

/**
 * Linking chat-platform accounts to Pendi accounts, and minting the short-lived
 * sessions a bot exchanges a link for. The reasoning is docs/BOT.md; this is the
 * enforcement.
 *
 * The shape of the whole thing, in one line: **the bot never makes the claim,
 * the person does.** A bot can start a link and ask whether one exists; only
 * somebody signed in as themselves, in their own browser, can turn that into
 * access — and only they can take it away again.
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

  /** The web app's origin, the way every other user-facing link in this API
   *  builds one (`CirclesService.sendInviteEmail`, the verification mail). */
  private webOrigin(): string {
    return (
      this.config.get<string>('PUBLIC_URL') ?? 'http://localhost:5173'
    ).replace(/\/+$/, '');
  }

  private changed(userId: string): void {
    this.realtime?.emitToUser(userId, { type: 'integrations.changed' });
  }

  // ── The service surface (secret-authed) ───────────────────────────────────

  /**
   * Start a link: mint a one-time code, store only its HASH, and hand back the
   * URL the bot gives its user.
   *
   * Nothing is linked here and nothing is decided — the row this writes names
   * no Pendi account, because none exists until a person approves it while
   * signed in as themselves. That is the property that makes it safe for a
   * caller holding nothing but a platform id to ask.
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
   * Has this identity been approved yet — the bot's poll.
   *
   * Answers two fields and no more: whether a link exists, and the label the
   * BOT itself supplied coming back. Never a user id, never a name, never
   * whether some other identity belongs to the same person. A service caller
   * learns the state of the link it asked about, and nothing about the human
   * on the other end of it.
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
   * No link, no token — there is no path from a platform id to an account that
   * has not personally said yes, which is what keeps a leaked service secret
   * bounded by the link table rather than by the user table.
   *
   * `overrideAll` is load-bearing, not defensive: Better Auth applies its own
   * `expiresAt` AFTER spreading the override, so without it the 15-minute TTL
   * is silently replaced by the 30-day default and every mint becomes a
   * standing credential. The mint is logged because a thing that acts in
   * somebody's name while they are elsewhere owes them an audit line.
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

  // ── The user surface (session-authed) ─────────────────────────────────────

  /** Every platform account this person has connected — the Settings list. */
  list(userId: string): Promise<IntegrationLink[]> {
    return this.links.listForUser(userId);
  }

  /**
   * What a pending code is asking for, so the approval page can name it.
   *
   * Reading is not approving, so this peeks without spending — otherwise the
   * page would burn the code while drawing it, and the button the person then
   * pressed would 404 the link they were reading.
   *
   * **Expired, already-consumed and never-existed are the SAME plain 404.** The
   * expiry comparison lives here rather than in the query for exactly that
   * reason: one refusal, no detail, nothing that would let somebody guessing
   * codes learn they had guessed a real one.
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
   * Approve a pending link, as the signed-in user. This is the only place a
   * platform identity is ever bound to an account.
   *
   * **The code is spent by the attempt, expired or not.** The consume runs
   * BEFORE the expiry check on purpose: that is what single-use means, and
   * filtering expired rows out of the consume would leave a burnt code sitting
   * in the table looking valid until the sweep. So an expired code returns 404
   * having also been destroyed — the person asks the bot for a fresh one, which
   * is the same answer either way.
   *
   * If the identity belonged to somebody else, they have just lost a door into
   * their own account without touching anything, so they are TOLD.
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
   * Record a yes the approval page asked for: Pendi may speak first in the
   * place this person is connecting.
   *
   * The question itself is the approval card's, in `@pendi/app-core` — this
   * only writes down an answer it was handed. Nothing here can tell whether
   * that card renders a checkbox yet, so a build where it does not simply never
   * calls this; see `ApproveIntegrationLinkRequest.chatNudges` for the pair of
   * surfaces the field depends on.
   *
   * MERGED, never blind-replaced. The stored blob is content-replaced
   * downstream, so writing `{ chatNudges: true }` alone would silence every
   * category the person had ever muted — and `resolveNotificationPrefs` is what
   * carries a pre-split `messages: false` across to circle messages while we
   * are here, exactly as `NotificationsService.setPrefs` does. The two paths
   * write the same blob or they corrupt each other.
   *
   * Best-effort on purpose. The link is already written and this is a
   * preference, so a failed prefs write costs a switch the person can set in
   * Settings — never the connection they came here to make.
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
   * Somebody's platform account now speaks for a different Pendi account, and
   * they did nothing to cause it.
   *
   * The notice names the PLATFORM and never the person who took it: the new
   * owner's identity is not this reader's business, and printing it would turn
   * a courtesy into a way of learning who else uses the same handle. Warm and
   * factual, with the way back — no alarm vocabulary for something that is
   * usually just a person re-linking their own second account.
   */
  private async tellDisplaced(
    userId: string,
    platform: ChatPlatformKind,
  ): Promise<void> {
    // Telling them is not enough on its own. Their link row is gone, so no
    // FURTHER session can be minted for them — but any session minted in the
    // last fifteen minutes is still live, and the bot's cache is keyed by
    // PLATFORM IDENTITY rather than by user (`linkStatus` never returns a user
    // id, so the bot has none to invalidate against). A cached token would
    // therefore write the new owner's commands into this account. Same
    // revocation as an explicit disconnect, for the same reason.
    await this.revokePlatformSessions(userId, platform);
    const label = PLATFORM_LABELS[platform];
    try {
      await this.notifications?.append({
        user: userId,
        type: 'integrationDisplaced',
        title: `Your ${label} connection moved`,
        // Points at the door that can actually start a link. Settings approves
        // and disconnects; a link BEGINS in the chat platform, so "reconnect
        // from Settings" would send them somewhere with no button to press.
        body: `That ${label} account is now connected to a different Pendi account, so it can't act here any more. If that wasn't you, ask the bot on ${label} to connect it again.`,
        createdAt: new Date().toISOString(),
      });
    } catch {
      /* best-effort: the link itself is already written */
    }
    this.changed(userId);
  }

  /**
   * Drop every live session a given platform minted for this user.
   *
   * Shared by the two ways a link can stop being theirs — disconnecting it
   * themselves, and having it taken by somebody re-approving the same platform
   * account. Both leave the row gone and a token possibly still warm, and only
   * one of them used to clean up.
   *
   * Scoped to the platform on purpose: a person's own browser session carries no
   * marker and must survive, and another platform's link is untouched.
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
   * Disconnect a link, and take the sessions it minted with it.
   *
   * Deleting the row alone would stop the NEXT mint while leaving up to fifteen
   * minutes of already-minted token working — so "revoke" would have meant
   * "revoke shortly", which is not what a person pressing Disconnect is asking
   * for. The marker on each session is what makes the second half possible;
   * only sessions from THIS platform go, so revoking a link never signs the
   * person out of their own browser.
   *
   * The link is read before it is deleted because its platform is needed after
   * it is gone; an id that names nothing this user owns falls through and
   * revokes nothing, rather than sweeping sessions on a bad guess.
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
   * Who a platform id belongs to — "the person I just tagged, is that someone I
   * can plan with?".
   *
   * Two gates, and the second is the one that matters: the target must be
   * linked AND already an accepted friend of the caller. What this route
   * actually does is map a third-party handle to somebody's real name, so
   * ungated it would be a people-search primitive built out of Discord handles.
   * Gated, it is the app telling you the name of a person you already know.
   *
   * Every miss is the same 404 — not linked, not friends, and no such account
   * are indistinguishable, so a caller cannot use the difference to learn that
   * an account exists. Looking yourself up misses too, for free: nobody has an
   * accepted friendship with themselves.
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
