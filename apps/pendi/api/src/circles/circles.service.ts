import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import {
  circleConversationId,
  CIRCLE_ICON_MIME,
  CIRCLE_ICON_MAX_BYTES,
} from '@pendi/types';
import type {
  AvailabilityWindow,
  AvailabilityWindowInput,
  Circle,
  CircleMember,
  CreateCircleRequest,
  CreateHangoutRequest,
  FreeGap,
  Hangout,
  HangoutRecurrence,
  HangoutRsvp,
  CircleAvailability,
  CircleFreeWindow,
  IncomingInvite,
  InviteResult,
  PendingInvite,
  PresignedUpload,
  PresignUploadRequest,
  PublicUser,
  RealtimeEvent,
  SetAvailabilityWindowsRequest,
  Weekday,
} from '@pendi/types';
import {
  AvailabilityWindowRepository,
  AvatarRepository,
  CircleMembershipRepository,
  CircleRepository,
  ComparisonMemberRepository,
  ConversationReadRepository,
  FriendshipRepository,
  TrackerComparisonRepository,
  MediaComparisonRepository,
  MediaComparisonMemberRepository,
  HangoutRepository,
  InviteRepository,
  MessageRepository,
  UserBlockRepository,
  UserRepository,
  type AvatarResult,
  type CircleMemberRow,
  type CircleRow,
  type HangoutRecurrenceRow,
  type HangoutRow,
  type HangoutRsvpRow,
  type InviteRow,
  type PublicUserRow,
  type StoredAvailabilityWindow,
} from '@pendi/data';
import { MAIL_SENDER, type MailSender } from '../mail/mail.interface';
import {
  AvailabilityService,
  clockOf,
  freeGroupWindows,
} from '../plans/availability.service';
import { AvailabilityVisibilityService } from '../plans/availability-visibility.service';
import { AvailabilityNotifierService } from '../plans/availability-notifier.service';
import { PlansService, addDays, today } from '../plans/plans.service';
import { RealtimeService } from '../realtime/realtime.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  notifyFriendChange,
  type FriendNoticeKind,
} from '../notifications/friend-notice';
import { formatPlanWhen } from '../notifications/when';
import { StorageService } from '../storage/storage.service';
import { UserResolver } from '../db/user-resolver.service';

const HORIZON_DAYS = 56;
/** Circle photos are shown widely to members; give their presigned GET a long
 *  TTL (matches the friend/circle-mate avatar GET in CirclesController). */
const ICON_GET_TTL = 24 * 60 * 60; // 24h
/** Widened to `readonly string[]` so `.includes(mime: string)` typechecks. */
const ALLOWED_ICON_MIME: readonly string[] = CIRCLE_ICON_MIME;
const COOLDOWN_MS = 24 * 60 * 60 * 1000;
const ICAL_WEEKDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;
const weekdayOf = (date: string): string =>
  ICAL_WEEKDAY[new Date(`${date}T00:00:00`).getDay()];
const hangoutUid = (id: string): string => `hangout-${id.slice(0, 12)}`;
const nowIso = (): string => new Date().toISOString();

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
/** Escape user-controlled text before interpolating into an HTML email. */
const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

/**
 * Circles (shared groups) + email-backed invites with an accept-later state +
 * open-hours availability + one-time/recurring hangouts that land on each
 * "going" member's calendar. Friendships stay the base 1:1 relationship; a
 * circle is a named group layered on top, and accepting any invite also makes
 * the two people friends.
 */
@Injectable()
export class CirclesService {
  private readonly log = new Logger('CirclesService');

  constructor(
    private readonly circles: CircleRepository,
    private readonly members: CircleMembershipRepository,
    private readonly invites: InviteRepository,
    private readonly hangoutsRepo: HangoutRepository,
    private readonly windows: AvailabilityWindowRepository,
    private readonly friendships: FriendshipRepository,
    private readonly users: UserRepository,
    private readonly avatars: AvatarRepository,
    private readonly messages: MessageRepository,
    private readonly blocks: UserBlockRepository,
    private readonly conversationReads: ConversationReadRepository,
    private readonly availabilityService: AvailabilityService,
    private readonly visibility: AvailabilityVisibilityService,
    private readonly availabilityNotifier: AvailabilityNotifierService,
    private readonly plans: PlansService,
    private readonly config: ConfigService,
    private readonly storage: StorageService,
    private readonly userResolver: UserResolver,
    private readonly trackerComparisons: TrackerComparisonRepository,
    private readonly comparisonMembers: ComparisonMemberRepository,
    private readonly mediaComparisons: MediaComparisonRepository,
    private readonly mediaComparisonMembers: MediaComparisonMemberRepository,
    @Optional() @Inject(MAIL_SENDER) private readonly mail?: MailSender,
    @Optional() private readonly realtime?: RealtimeService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  // ── Live updates ───────────────────────────────────────────────────────────

  /** Fan an event out to every current member of a circle. */
  private async notifyCircle(
    circleId: string,
    event: RealtimeEvent,
  ): Promise<void> {
    if (!this.realtime) return;
    const ids = (await this.members.listByCircle(circleId)).map((m) => m.user);
    this.realtime.emitToUsers(ids, event);
  }

  /**
   * A visibility grant changed — tell whoever it newly affects so their DM /
   * circle "who's sharing" view updates live. `person` → that one friend;
   * `circle` → that circle; `everyone` → every accepted friend + every circle
   * I'm in. The per-friend / per-circle toggles already emit directly; this is
   * for the settings-panel grants path, which otherwise stayed silent.
   */
  private async notifyGrantChange(
    userId: string,
    scope: 'everyone' | 'circle' | 'person',
    targetId?: string,
  ): Promise<void> {
    if (!this.realtime) return;
    if (scope === 'person' && targetId) {
      this.realtime.emitToUsers([userId, targetId], {
        type: 'friends.changed',
      });
      return;
    }
    if (scope === 'circle' && targetId) {
      await this.notifyCircle(targetId, {
        type: 'circle.changed',
        circleId: targetId,
      });
      return;
    }
    // 'everyone' — fan out to every accepted friend and every circle I'm in.
    const friendIds = (await this.friendships.listFor(userId))
      .filter((r) => r.status === 'accepted')
      .map((r) => (r.requester === userId ? r.addressee : r.requester));
    if (friendIds.length) {
      this.realtime.emitToUsers([userId, ...friendIds], {
        type: 'friends.changed',
      });
    }
    const circleIds = (await this.members.listByUser(userId)).map(
      (m) => m.circle,
    );
    for (const cid of circleIds) {
      await this.notifyCircle(cid, { type: 'circle.changed', circleId: cid });
    }
  }

  // ── Circles ────────────────────────────────────────────────────────────────

  async listCircles(userId: string): Promise<Circle[]> {
    const memberships = await this.members.listByUser(userId);
    const rows = await this.circles.byIds(memberships.map((m) => m.circle));
    const out: Circle[] = [];
    for (const row of rows) out.push(await this.toCircleWire(row, userId));
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  async getCircle(userId: string, circleId: string): Promise<Circle> {
    await this.requireMember(circleId, userId);
    const row = await this.circles.byId(circleId);
    if (!row) throw new NotFoundException('No such circle');
    return this.toCircleWire(row, userId);
  }

  async createCircle(
    userId: string,
    req: CreateCircleRequest,
  ): Promise<Circle> {
    const row = await this.circles.createRow({
      owner: userId,
      name: req.name.trim(),
      ...(req.emoji ? { emoji: req.emoji } : {}),
      ...(req.color ? { color: req.color } : {}),
      createdAt: nowIso(),
    });
    await this.members.add({
      circle: row.id,
      user: userId,
      role: 'owner',
      shareAvailability: true,
      joinedAt: nowIso(),
    });
    if (req.inviteEmails?.length) {
      await this.invite(userId, row.id, req.inviteEmails);
    }
    return this.getCircle(userId, row.id);
  }

  async deleteCircle(userId: string, circleId: string): Promise<void> {
    const me = await this.requireMember(circleId, userId);
    if (me.role !== 'owner') {
      throw new ForbiddenException('Only the owner can delete a circle');
    }
    const hangouts = await this.hangoutsRepo.listByCircle(circleId);
    for (const h of hangouts) {
      for (const r of h.rsvps) {
        if (r.status === 'going') await this.clearForMember(h, r.user);
      }
    }
    await this.hangoutsRepo.removeForCircle(circleId);
    await this.invites.removeForCircle(circleId);
    // A circle-scoped comparison outlives its circle as a group nobody is in
    // any more, so it goes with it — member rows first, since the comparison
    // row is what names them and dropping it first would orphan them forever.
    //
    // BOTH comparison families, and they are two different tables with two
    // different id spaces: a media comparison scoped to this circle is exactly
    // as unreachable once the circle is gone, and leaving it behind would strand
    // rows nothing can ever name again. (The account purge already deletes both
    // — purge.ts — so a circle deletion that only swept one of them would be the
    // odd path out.)
    for (const comparison of await this.trackerComparisons.listByAudienceId(
      circleId,
    )) {
      await this.comparisonMembers.removeAllForComparison(comparison.id);
    }
    await this.trackerComparisons.removeByAudienceId(circleId);
    for (const comparison of await this.mediaComparisons.listByAudienceId(
      circleId,
    )) {
      await this.mediaComparisonMembers.removeAllForComparison(comparison.id);
    }
    await this.mediaComparisons.removeByAudienceId(circleId);
    const memberIds = (await this.members.listByCircle(circleId)).map(
      (m) => m.user,
    );
    await this.members.removeAllForCircle(circleId);
    await this.circles.remove(circleId);
    // Drop the circle's uploaded photo (and any staged orphans) from S3.
    await this.storage
      .deleteByPrefix(`circles/${circleId}/`)
      .catch(() => undefined);
    // The group thread dies with the circle — drop its messages + read markers.
    const conversationId = circleConversationId(circleId);
    await this.messages.removeForConversation(conversationId);
    await this.conversationReads.removeForConversation(conversationId);
    this.realtime?.emitToUsers(memberIds, { type: 'circle.removed', circleId });
  }

  // ── Circle photo (icon) — private S3, presigned upload like avatars ────────

  /**
   * Step 1 of setting a circle photo (owner only): validate the type/size and
   * hand back a presigned PUT the client uploads to directly. The key isn't
   * stored on the circle until {@link finalizeIcon} promotes it, so an abandoned
   * upload just leaves an orphan object (swept on circle delete).
   */
  async presignIcon(
    userId: string,
    circleId: string,
    req: PresignUploadRequest,
  ): Promise<PresignedUpload> {
    await this.requireOwner(circleId, userId);
    const mime = req.contentType.split(';')[0].trim().toLowerCase();
    if (!ALLOWED_ICON_MIME.includes(mime)) {
      throw new BadRequestException(
        'Circle photo must be a PNG, JPEG, WebP or GIF image',
      );
    }
    if (req.size > CIRCLE_ICON_MAX_BYTES) {
      throw new BadRequestException('Image must be 2 MB or smaller');
    }
    const key = `circles/${circleId}/${randomUUID()}`;
    const presigned = await this.storage.presignPut(key, mime, {
      sha256Hex: req.sha256,
    });
    return {
      key,
      uploadUrl: presigned.url,
      requiredHeaders: presigned.requiredHeaders,
      expiresAt: presigned.expiresAt,
    };
  }

  /**
   * Step 2: confirm the bytes landed (HEAD + size re-check), point the circle at
   * the new key, drop the previous photo, and tell members to refresh. Returns
   * the updated circle (with a fresh presigned `iconUrl`).
   */
  async finalizeIcon(
    userId: string,
    circleId: string,
    key: string,
  ): Promise<Circle> {
    await this.requireOwner(circleId, userId);
    if (!key.startsWith(`circles/${circleId}/`)) {
      throw new BadRequestException('Key does not belong to this circle');
    }
    const head = await this.storage.headObjectAfterUpload(key);
    if (!head) throw new BadRequestException('Upload not found');
    if (head.size > CIRCLE_ICON_MAX_BYTES) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw new BadRequestException('Image must be 2 MB or smaller');
    }
    const row = await this.circles.byId(circleId);
    const prevKey = row?.iconKey;
    await this.circles.update(circleId, { iconKey: key });
    if (prevKey && prevKey !== key)
      await this.storage.deleteObject(prevKey).catch(() => undefined);
    await this.notifyCircle(circleId, { type: 'circle.changed', circleId });
    return this.getCircle(userId, circleId);
  }

  /** Remove the circle photo (owner only) — members fall back to emoji/color. */
  async removeIcon(userId: string, circleId: string): Promise<Circle> {
    await this.requireOwner(circleId, userId);
    const row = await this.circles.byId(circleId);
    if (row?.iconKey) {
      await this.circles.clearIcon(circleId);
      await this.storage.deleteObject(row.iconKey).catch(() => undefined);
      await this.notifyCircle(circleId, { type: 'circle.changed', circleId });
    }
    return this.getCircle(userId, circleId);
  }

  async leaveCircle(userId: string, circleId: string): Promise<void> {
    const me = await this.requireMember(circleId, userId);
    if (me.role === 'owner') {
      throw new BadRequestException(
        'Owners delete the circle instead of leaving',
      );
    }
    const memberIds = (await this.members.listByCircle(circleId)).map(
      (m) => m.user,
    );
    await this.detachMember(circleId, userId);
    await this.members.remove(circleId, userId);
    this.realtime?.emitToUser(userId, { type: 'circle.removed', circleId });
    this.realtime?.emitToUsers(
      memberIds.filter((id) => id !== userId),
      { type: 'circle.changed', circleId },
    );
  }

  async removeMember(
    userId: string,
    circleId: string,
    targetId: string,
  ): Promise<void> {
    const me = await this.requireMember(circleId, userId);
    if (me.role !== 'owner') {
      throw new ForbiddenException('Only the owner can remove members');
    }
    if (targetId === userId) {
      throw new BadRequestException('Use leave or delete for yourself');
    }
    const target = await this.members.get(circleId, targetId);
    if (!target) return;
    if (target.role === 'owner') {
      throw new BadRequestException('Cannot remove the owner');
    }
    const memberIds = (await this.members.listByCircle(circleId)).map(
      (m) => m.user,
    );
    await this.detachMember(circleId, targetId);
    await this.members.remove(circleId, targetId);
    this.realtime?.emitToUser(targetId, { type: 'circle.removed', circleId });
    this.realtime?.emitToUsers(
      memberIds.filter((id) => id !== targetId),
      { type: 'circle.changed', circleId },
    );
  }

  async setSharing(
    userId: string,
    circleId: string,
    share: boolean,
  ): Promise<void> {
    await this.requireMember(circleId, userId);
    // The toggle writes a circle grant (no expiry); the grants UI adds expiry.
    await this.visibility.setCircleGrant(userId, circleId, share);
    // Sharing changes who appears in "find a time we're all free" — refresh all.
    await this.notifyCircle(circleId, { type: 'circle.changed', circleId });
  }

  // ── Availability visibility grants (passthrough to the authority) ────────

  getGrants(userId: string) {
    return this.visibility.getGrants(userId);
  }

  async addGrant(
    userId: string,
    scope: 'everyone' | 'circle' | 'person',
    targetId: string | undefined,
    expiresAt: string | undefined,
  ) {
    const grants = await this.visibility.addGrant(
      userId,
      scope,
      targetId,
      expiresAt,
    );
    await this.notifyGrantChange(userId, scope, targetId);
    return grants;
  }

  async removeGrant(userId: string, id: string) {
    // Resolve the grant's scope/target from the RAW grants before removal. (The
    // display-enriched getGrants() drops any grant whose person/circle was
    // deleted, which would skip the notify; the raw grant always carries
    // scope + target.) So the owner's "who I'm sharing with" view still
    // refreshes live even when the target behind the grant is gone.
    const grant = (await this.visibility.activeGrants(userId)).find(
      (g) => g.id === id,
    );
    const grants = await this.visibility.removeGrant(userId, id);
    if (grant) {
      await this.notifyGrantChange(userId, grant.scope, grant.target);
    }
    return grants;
  }

  // ── Invites ──────────────────────────────────────────────────────────────

  /**
   * Invite one or more emails to a circle (`circleId`) or as a plain friend
   * (`circleId = null`). Always records the invite; the actual email send is
   * rate-limited to one per recipient address per 24h (anti-spam cooldown).
   */
  async invite(
    userId: string,
    circleId: string | null,
    emails: string[],
  ): Promise<InviteResult[]> {
    const circle = circleId ?? '';
    let circleName: string | undefined;
    if (circle) {
      await this.requireMember(circle, userId);
      const c = await this.circles.byId(circle);
      if (!c) throw new NotFoundException('No such circle');
      circleName = c.name;
    }
    const me = await this.users.publicById(userId);
    const inviterName = me?.name || 'Someone';

    const results: InviteResult[] = [];
    const seen = new Set<string>();
    // Existing users whose incoming-invite list changed → nudge them live.
    const notifyUsers = new Set<string>();
    for (const raw of emails) {
      const email = raw.trim().toLowerCase();
      if (!email || seen.has(email)) continue;
      seen.add(email);

      const target = await this.users.findByEmail(email);
      if (target && target.id === userId) {
        results.push({ email, status: 'self' });
        continue;
      }
      if (circle && target && (await this.members.get(circle, target.id))) {
        results.push({ email, status: 'already-member' });
        continue;
      }
      // Friend-only invite (no circle) to a REGISTERED user → a real in-app
      // friend request, never an email. (Emails are only for people who aren't
      // on Pendi yet — handled by the invite-row path below.)
      if (!circle && target) {
        results.push(await this.inviteFriend(userId, target, email));
        continue;
      }

      let row = await this.invites.findOpen(userId, email, circle);
      if (!row) {
        row = await this.invites.createRow({
          inviter: userId,
          email,
          ...(target ? { invitedUserId: target.id } : {}),
          circle,
          token: randomUUID(),
          status: 'pending',
          createdAt: nowIso(),
        });
      } else if (target && !row.invitedUserId) {
        await this.invites.claimByEmail(target.id, email);
      }

      if (target) notifyUsers.add(target.id);
      const last = await this.invites.lastEmailedAt(email);
      const fresh = last ? Date.now() - Date.parse(last) >= COOLDOWN_MS : true;
      if (!fresh) {
        results.push({ email, status: 'throttled' });
        continue;
      }
      await this.sendInviteEmail(
        email,
        row.token,
        inviterName,
        circleName,
        !!target,
      );
      await this.invites.touchEmailed(row.id, nowIso());
      results.push({ email, status: 'invited' });
    }
    for (const uid of notifyUsers) {
      this.realtime?.emitToUser(uid, { type: 'invites.changed' });
    }
    void this.pushInvites(
      [...notifyUsers],
      userId,
      circle || null,
      circleName,
      inviterName,
    );
    // A new pending invite shows on every member's circle view.
    if (circle) {
      await this.notifyCircle(circle, {
        type: 'circle.changed',
        circleId: circle,
      });
    }
    return results;
  }

  /**
   * A friend-only invite (no circle) to a registered user IS an in-app friend
   * request — the small state machine over the existing friendship: a mutual
   * request (they asked us first) is accepted; a request we already sent is a
   * no-op; anything else opens a new pending request. Emits + pushes as a side
   * effect and returns the row's `InviteResult` status.
   */
  private async inviteFriend(
    userId: string,
    target: PublicUserRow,
    email: string,
  ): Promise<InviteResult> {
    const f = await this.friendships.between(userId, target.id);
    if (f?.status === 'accepted') return { email, status: 'already-friend' };
    if (f?.status === 'pending') {
      // They already asked us first → mutual intent, so accept it.
      if (f.requester === target.id) {
        await this.friendships.save({ ...f, status: 'accepted' });
        this.realtime?.emitToUsers([userId, target.id], {
          type: 'friends.changed',
        });
        void this.pushFriendRequest(target.id, userId, 'friendAccepted');
        return { email, status: 'requested' };
      }
      return { email, status: 'already-pending' };
    }
    await this.friendships.save({
      requester: userId,
      addressee: target.id,
      status: 'pending',
      shareByRequester: true, // sender opts in by asking
      shareByAddressee: true, // recipient default-on; can pause anytime
      createdAt: nowIso(),
    });
    this.realtime?.emitToUsers([userId, target.id], {
      type: 'friends.changed',
    });
    void this.pushFriendRequest(target.id, userId, 'friendRequest');
    return { email, status: 'requested' };
  }

  /** Push an invite to existing users (best-effort). Circle invites use the
   *  circle category; bare friend invites use the friend-request category. */
  private async pushInvites(
    recipientIds: string[],
    actorId: string,
    circleId: string | null,
    circleName: string | undefined,
    inviterName: string,
  ): Promise<void> {
    if (!this.notifications || !recipientIds.length) return;
    try {
      // Blocks apply here as they do on every other path: an invite is still
      // someone reaching you, and this one skipped the filter its siblings run.
      const blocked = new Set(await this.blocks.blockedEitherWayIds(actorId));
      const recipients = recipientIds.filter(
        (id) => id !== actorId && !blocked.has(id),
      );
      if (!recipients.length) return;
      await this.notifications.notifyUsers(
        recipients,
        {
          title: circleName
            ? `${inviterName} invited you to ${circleName}`
            : `${inviterName} invited you to connect`,
          body: 'Tap to see the invite.',
          data: {
            kind: circleId ? 'circleInvite' : 'friendRequest',
            actorId,
            ...(circleId ? { circleId } : {}),
          },
        },
        circleId ? 'circleInvites' : 'friendRequests',
      );
    } catch {
      /* best-effort */
    }
  }

  async listIncoming(userId: string): Promise<IncomingInvite[]> {
    const me = await this.users.publicById(userId);
    if (me?.email)
      await this.invites.claimByEmail(userId, me.email.toLowerCase());
    const rows = await this.invites.listIncomingForUser(userId);
    const fromUsers = await this.resolveUsers(rows.map((r) => r.inviter));
    const out: IncomingInvite[] = [];
    for (const row of rows) {
      const from = fromUsers.get(row.inviter);
      if (!from) continue;
      let circle: IncomingInvite['circle'];
      if (row.circle) {
        const c = await this.circles.byId(row.circle);
        if (c)
          circle = {
            id: c.id,
            name: c.name,
            emoji: c.emoji,
            ...(c.iconKey
              ? {
                  iconUrl: (
                    await this.storage.presignGet(c.iconKey, ICON_GET_TTL)
                  ).url,
                }
              : {}),
          };
      }
      out.push({
        id: row.id,
        kind: row.circle ? 'circle' : 'friend',
        from,
        circle,
        createdAt: row.createdAt,
      });
    }
    return out;
  }

  async respondInvite(
    userId: string,
    inviteId: string,
    accept: boolean,
  ): Promise<void> {
    const row = await this.invites.byId(inviteId);
    if (!row) throw new NotFoundException('No such pending invite');
    const me = await this.users.publicById(userId);
    const mine =
      row.invitedUserId === userId ||
      (!!me && row.email === me.email.toLowerCase());
    if (!mine) throw new ForbiddenException('Not your invite');
    // Idempotent: re-accepting an already-accepted invite is a no-op (mirrors
    // acceptByToken), rather than a confusing "no such pending invite" error.
    if (accept && row.status === 'accepted') return;
    if (row.status !== 'pending') {
      throw new NotFoundException('No such pending invite');
    }
    if (accept) await this.acceptInvite(row, userId);
    else await this.invites.setStatus(row.id, 'declined', nowIso());
  }

  async acceptByToken(userId: string, token: string): Promise<void> {
    const row = await this.invites.byToken(token);
    if (!row) throw new NotFoundException('Invite not found');
    if (row.status === 'accepted') return; // idempotent
    if (row.status !== 'pending') {
      throw new BadRequestException('This invite is no longer open');
    }
    const me = await this.users.publicById(userId);
    if (!me || row.email !== me.email.toLowerCase()) {
      throw new ForbiddenException(
        'This invite was sent to a different email — log in with that address',
      );
    }
    await this.acceptInvite(row, userId);
  }

  // ── Availability windows ─────────────────────────────────────────────────

  async getWindows(userId: string): Promise<AvailabilityWindow[]> {
    const stored = await this.windows.getFor(userId);
    const mine = await this.myCircleIds(userId);
    return stored.map((w) => this.windowToWire(w, mine));
  }

  async setWindows(
    userId: string,
    req: SetAvailabilityWindowsRequest,
  ): Promise<AvailabilityWindow[]> {
    const mine = await this.myCircleIds(userId);
    const stored = req.windows.map((w) => this.inputToStored(w, mine));
    await this.windows.replaceFor(userId, stored);
    void this.availabilityNotifier.availabilityChanged(userId);
    return this.getWindows(userId);
  }

  /** Append a single window — the Days-tab "offer free time" flow. */
  async addWindow(
    userId: string,
    input: AvailabilityWindowInput,
  ): Promise<AvailabilityWindow[]> {
    const mine = await this.myCircleIds(userId);
    const stored = await this.windows.getFor(userId);
    stored.push(this.inputToStored(input, mine));
    await this.windows.replaceFor(userId, stored);
    void this.availabilityNotifier.availabilityChanged(userId);
    return this.getWindows(userId);
  }

  /** My own free gaps for a date — seeds the "offer free time" slot list. */
  freeGaps(userId: string, date: string): Promise<FreeGap[]> {
    return this.availabilityService.freeGapsFor(userId, date);
  }

  private async myCircleIds(userId: string): Promise<Set<string>> {
    const memberships = await this.members.listByUser(userId);
    return new Set(memberships.map((m) => m.circle));
  }

  /** Drop a `circleId` that points at a circle the user is no longer in. */
  private validCircleId(
    circleId: string | undefined,
    mine: Set<string>,
  ): string | undefined {
    return circleId && mine.has(circleId) ? circleId : undefined;
  }

  private windowToWire(
    w: StoredAvailabilityWindow,
    mine: Set<string>,
  ): AvailabilityWindow {
    const circleId = this.validCircleId(w.circleId, mine);
    return {
      id: w.id,
      kind: w.kind ?? 'weekly',
      days: (w.days ?? []) as Weekday[],
      ...(w.date ? { date: w.date } : {}),
      start: w.start,
      end: w.end,
      ...(circleId ? { circleId } : {}),
      ...(w.label ? { label: w.label } : {}),
    };
  }

  private inputToStored(
    w: AvailabilityWindowInput,
    mine: Set<string>,
  ): StoredAvailabilityWindow {
    const circleId = this.validCircleId(w.circleId, mine);
    return {
      id: randomUUID(),
      kind: w.kind,
      days: w.kind === 'once' ? [] : w.days,
      ...(w.kind === 'once' && w.date ? { date: w.date } : {}),
      start: w.start,
      end: w.end,
      ...(circleId ? { circleId } : {}),
      ...(w.label ? { label: w.label } : {}),
    };
  }

  /** Windows where every sharing member of the circle is free together. */
  async circleAvailability(
    userId: string,
    circleId: string,
    days = 7,
  ): Promise<CircleAvailability> {
    await this.requireMember(circleId, userId);
    const members = await this.members.listByCircle(circleId);
    // Per-member sharing status — surfaced so the UI can say exactly who has
    // (and hasn't) shared their free/busy with this circle.
    const shareFlags = await Promise.all(
      members.map((m) => this.visibility.sharesWithCircle(m.user, circleId)),
    );
    const memberStatus = members.map((m, i) => ({
      userId: m.user,
      shares: shareFlags[i],
    }));
    // Contributors to the computation: me (I always see my own free/busy) plus
    // anyone who shares with the circle. Each window then carries WHICH of them
    // is free, so the group view shows avatars and the slider can ask for a
    // subset ("a time when at least N are free").
    const contributors = members
      .filter((m, i) => m.user === userId || shareFlags[i])
      .map((m) => m.user);

    const windows: CircleFreeWindow[] = [];
    if (contributors.length >= 2) {
      const start = today();
      for (let i = 0; i < Math.min(days, 7); i++) {
        const date = addDays(start, i);
        const lists = await Promise.all(
          contributors.map(async (uid) => ({
            uid,
            ivs:
              (await this.availabilityService
                .windowedFreeIntervals(uid, date, circleId)
                .catch(() => null)) ?? [],
          })),
        );
        for (const w of freeGroupWindows(lists, 60)) {
          windows.push({
            date,
            start: clockOf(w.start),
            end: clockOf(w.end),
            userIds: w.uids,
          });
        }
      }
    }
    return { members: memberStatus, windows };
  }

  // ── Hangouts ─────────────────────────────────────────────────────────────

  async listHangouts(userId: string, circleId: string): Promise<Hangout[]> {
    await this.requireMember(circleId, userId);
    const rows = await this.hangoutsRepo.listByCircle(circleId);
    const out: Hangout[] = [];
    for (const row of rows) {
      const wire = await this.toHangoutWire(row, userId);
      if (wire) out.push(wire);
    }
    return out;
  }

  async createHangout(
    userId: string,
    circleId: string,
    req: CreateHangoutRequest,
  ): Promise<Hangout> {
    await this.requireMember(circleId, userId);
    const members = await this.members.listByCircle(circleId);
    const rsvps: HangoutRsvpRow[] = members.map((m) => ({
      user: m.user,
      status: m.user === userId ? 'going' : 'pending',
    }));
    const row = await this.hangoutsRepo.createRow({
      circle: circleId,
      organizer: userId,
      title: req.title.trim(),
      startLocal: req.startLocal,
      durationMin: req.durationMin,
      recurrence: req.recurrence,
      rsvps,
      createdAt: nowIso(),
    });
    await this.materializeForMember(row, userId); // organizer auto-going
    const wire = await this.toHangoutWire(row, userId);
    if (!wire) throw new NotFoundException('Organizer account missing');
    this.realtime?.emitToUsers(
      members.map((m) => m.user),
      { type: 'circle.changed', circleId },
    );
    void this.pushHangout(
      members.map((m) => m.user),
      userId,
      row,
      {
        title: (who) => `${who} planned something`,
        body: `${row.title}, ${formatPlanWhen(
          row.recurrence.kind === 'once' ? row.recurrence.date : undefined,
          row.startLocal,
        )}. Let them know if you are in.`,
      },
    );
    return wire;
  }

  /**
   * A circle hangout notice. The audience is always explicit and block-filtered
   * the way `pushCircle` filters a circle message: the organizer never hears
   * their own plan, and neither does anyone either side of a block.
   */
  private async pushHangout(
    recipientIds: string[],
    actorId: string,
    hangout: HangoutRow,
    copy: { title: (who: string) => string; body: string },
  ): Promise<void> {
    if (!this.notifications) return;
    try {
      const blocked = new Set(await this.blocks.blockedEitherWayIds(actorId));
      const recipients = recipientIds.filter(
        (id) => id !== actorId && !blocked.has(id),
      );
      if (!recipients.length) return;
      const actor = await this.users.publicById(actorId);
      await this.notifications.notifyUsers(
        recipients,
        {
          title: copy.title(actor?.name || 'Someone'),
          body: copy.body,
          data: {
            kind: 'planTogether',
            actorId,
            circleId: hangout.circle,
            entityId: hangout.id,
            // Per hangout, so a burst of RSVPs leaves the organizer one notice
            // rather than one per person.
            collapseKey: `hangout-${hangout.id}`,
          },
        },
        'planTogether',
      );
    } catch {
      /* best-effort */
    }
  }

  async rsvp(
    userId: string,
    hangoutId: string,
    status: 'going' | 'declined',
  ): Promise<Hangout> {
    const row = await this.hangoutsRepo.byId(hangoutId);
    if (!row) throw new NotFoundException('No such hangout');
    await this.requireMember(row.circle, userId);
    const rsvps: HangoutRsvpRow[] = row.rsvps.some((r) => r.user === userId)
      ? row.rsvps.map((r) => (r.user === userId ? { ...r, status } : r))
      : [...row.rsvps, { user: userId, status }];
    await this.hangoutsRepo.setRsvps(hangoutId, rsvps);
    const updated: HangoutRow = { ...row, rsvps };
    if (status === 'going') await this.materializeForMember(updated, userId);
    else await this.clearForMember(updated, userId);
    const wire = await this.toHangoutWire(updated, userId);
    if (!wire) throw new NotFoundException('Organizer account missing');
    await this.notifyCircle(row.circle, {
      type: 'circle.changed',
      circleId: row.circle,
    });
    // The ORGANIZER only. Broadcasting every RSVP to the whole circle is noise
    // nobody asked for; the person who has to count heads is the one who cares.
    void this.pushHangout([row.organizer], userId, updated, {
      title: (who) =>
        status === 'going' ? `${who} is in` : `${who} cannot make it`,
      body:
        status === 'going'
          ? `${row.title} is on their plan.`
          : `${row.title} is not one for them this time.`,
    });
    return wire;
  }

  async deleteHangout(userId: string, hangoutId: string): Promise<void> {
    const row = await this.hangoutsRepo.byId(hangoutId);
    if (!row) return;
    // The hangout's organizer OR the circle's owner may delete it — either way,
    // every "going" member's calendar block is cleared below.
    const membership = await this.members.get(row.circle, userId);
    const mayDelete = row.organizer === userId || membership?.role === 'owner';
    if (!mayDelete) {
      throw new ForbiddenException(
        'Only the organizer or the circle owner can delete this hangout',
      );
    }
    for (const r of row.rsvps) {
      if (r.status === 'going') await this.clearForMember(row, r.user);
    }
    await this.hangoutsRepo.remove(hangoutId);
    await this.notifyCircle(row.circle, {
      type: 'circle.changed',
      circleId: row.circle,
    });
  }

  /** Top up every weekly hangout's "going" members across the horizon (cron). */
  async materializeRecurring(): Promise<void> {
    const rows = await this.hangoutsRepo.listActiveRecurring();
    for (const row of rows) {
      for (const r of row.rsvps) {
        if (r.status === 'going') await this.materializeForMember(row, r.user);
      }
    }
  }

  // ── Avatars (privacy-gated friend/circle-mate avatar serving) ────────────

  async avatarFor(
    viewerId: string,
    targetId: string,
  ): Promise<AvatarResult | null> {
    if (!(await this.canSeeUser(viewerId, targetId))) {
      throw new ForbiddenException(
        'Photos are shared with friends and circle-mates.',
      );
    }
    const stored = await this.avatars.get(targetId);
    if (stored) return stored;
    // OAuth users whose provider picture lives only on the Better Auth
    // `user.image` (never explicitly synced into the avatar table) — serve it
    // directly so friends/circle-mates still see their photo.
    const image = await this.users.imageById(targetId);
    return image ? { kind: 'url', url: image } : null;
  }

  private async canSeeUser(
    viewerId: string,
    targetId: string,
  ): Promise<boolean> {
    if (viewerId === targetId) return true;
    const f = await this.friendships.between(viewerId, targetId);
    if (f?.status === 'accepted') return true;
    const mine = await this.members.listByUser(viewerId);
    const theirs = await this.members.listByUser(targetId);
    const set = new Set(mine.map((m) => m.circle));
    return theirs.some((m) => set.has(m.circle));
  }

  // ── Internals ────────────────────────────────────────────────────────────

  private async requireMember(
    circleId: string,
    userId: string,
  ): Promise<CircleMemberRow> {
    const m = await this.members.get(circleId, userId);
    if (!m) throw new ForbiddenException('You are not in this circle');
    return m;
  }

  /** Membership AND ownership — for settings changes like the circle photo. */
  private async requireOwner(
    circleId: string,
    userId: string,
  ): Promise<CircleMemberRow> {
    const m = await this.requireMember(circleId, userId);
    if (m.role !== 'owner') {
      throw new ForbiddenException('Only the owner can change this circle');
    }
    return m;
  }

  /** Pull a member out of every hangout in a circle (clear blocks + RSVP). */
  private async detachMember(circleId: string, userId: string): Promise<void> {
    const hangouts = await this.hangoutsRepo.listByCircle(circleId);
    for (const h of hangouts) {
      if (!h.rsvps.some((r) => r.user === userId)) continue;
      if (h.rsvps.some((r) => r.user === userId && r.status === 'going')) {
        await this.clearForMember(h, userId);
      }
      await this.hangoutsRepo.setRsvps(
        h.id,
        h.rsvps.filter((r) => r.user !== userId),
      );
    }
  }

  private async acceptInvite(row: InviteRow, userId: string): Promise<void> {
    const existing = await this.friendships.between(row.inviter, userId);
    if (!existing || existing.status !== 'accepted') {
      await this.friendships.save({
        requester: existing?.requester ?? row.inviter,
        addressee: existing?.addressee ?? userId,
        status: 'accepted',
        shareByRequester: existing?.shareByRequester ?? true,
        shareByAddressee: existing?.shareByAddressee ?? true,
        createdAt: existing?.createdAt ?? nowIso(),
      });
    }
    if (row.circle && (await this.circles.byId(row.circle))) {
      if (!(await this.members.get(row.circle, userId))) {
        await this.members.add({
          circle: row.circle,
          user: userId,
          role: 'member',
          shareAvailability: true,
          joinedAt: nowIso(),
        });
        // Slot the new member into existing hangouts as pending.
        const hangouts = await this.hangoutsRepo.listByCircle(row.circle);
        for (const h of hangouts) {
          if (!h.rsvps.some((r) => r.user === userId)) {
            await this.hangoutsRepo.setRsvps(h.id, [
              ...h.rsvps,
              { user: userId, status: 'pending' },
            ]);
          }
        }
      }
    }
    await this.invites.setStatus(row.id, 'accepted', nowIso());
    // Live: the new friendship + (maybe) circle membership land for both sides.
    if (this.realtime) {
      this.realtime.emitToUsers([row.inviter, userId], {
        type: 'friends.changed',
      });
      this.realtime.emitToUser(userId, { type: 'invites.changed' });
      if (row.circle) {
        await this.notifyCircle(row.circle, {
          type: 'circle.changed',
          circleId: row.circle,
        });
      }
    }
    // Close the loop for whoever sent it: an accepted invite was silent before,
    // so an inviter learned nothing unless they went looking. A friend-only
    // invite stores '' for the circle, so normalize it away and the notice
    // picks the friend wording instead of looking up an empty circle.
    void this.pushInviteAccepted(
      row.inviter,
      userId,
      row.circle || undefined,
    ).catch(() => undefined);
  }

  /** Tell the inviter their invite was taken up (best-effort). */
  private async pushInviteAccepted(
    inviterId: string,
    actorId: string,
    circleId: string | undefined,
  ): Promise<void> {
    if (!this.notifications || inviterId === actorId) return;
    try {
      const blocked = new Set(await this.blocks.blockedEitherWayIds(actorId));
      if (blocked.has(inviterId)) return;
      const [actor, circle] = await Promise.all([
        this.users.publicById(actorId),
        circleId ? this.circles.byId(circleId) : Promise.resolve(null),
      ]);
      const who = actor?.name || 'Someone';
      await this.notifications.notifyUsers(
        [inviterId],
        {
          // The friend wording matches `notifyFriendChange` exactly: one event,
          // one voice, whichever door it came through.
          title: circle
            ? `${who} joined ${circle.name}`
            : `${who} accepted your request`,
          body: circle
            ? 'Your circle just grew.'
            : "You're connected on Pendi 🧡",
          data: {
            kind: circleId ? 'circleInvite' : 'friendAccepted',
            actorId,
            ...(circleId ? { circleId } : {}),
          },
        },
        circleId ? 'circleInvites' : 'friendRequests',
      );
    } catch {
      /* best-effort */
    }
  }

  private occurrenceDates(recurrence: HangoutRecurrenceRow): string[] {
    const start = today();
    if (recurrence.kind === 'once') {
      return recurrence.date >= start ? [recurrence.date] : [];
    }
    const out: string[] = [];
    for (let i = 0; i < HORIZON_DAYS; i++) {
      const d = addDays(start, i);
      if (
        d >= recurrence.anchorDate &&
        recurrence.days.includes(weekdayOf(d))
      ) {
        out.push(d);
      }
    }
    return out;
  }

  private async materializeForMember(
    hangout: HangoutRow,
    memberId: string,
  ): Promise<void> {
    const uid = hangoutUid(hangout.id);
    for (const date of this.occurrenceDates(hangout.recurrence)) {
      await this.plans
        .applyOverride(memberId, {
          date,
          uid,
          op: 'add',
          patch: {
            title: hangout.title,
            startLocal: hangout.startLocal,
            durationMin: hangout.durationMin,
            kind: 'connection',
            activityType: 'leisure',
            recommendation:
              'Time with your circle — protect it like a meeting.',
          },
        })
        .catch((e) =>
          this.log.warn(
            `Hangout ${hangout.id}: failed to add block for ${memberId} on ${date}: ${String(e)}`,
          ),
        );
    }
  }

  private async clearForMember(
    hangout: HangoutRow,
    memberId: string,
  ): Promise<void> {
    const uid = hangoutUid(hangout.id);
    for (const date of this.occurrenceDates(hangout.recurrence)) {
      await this.plans
        .removeOverride(memberId, date, uid)
        .catch((e) =>
          this.log.warn(
            `Hangout ${hangout.id}: failed to clear block for ${memberId} on ${date}: ${String(e)}`,
          ),
        );
    }
  }

  /** Notify a registered user of a fresh friend request / acceptance
   *  (best-effort). Shares one sender with SocialService: a friend-only invite
   *  here IS a friend request, so the two must never word it differently. */
  private pushFriendRequest(
    recipientId: string,
    actorId: string,
    kind: FriendNoticeKind,
  ): Promise<void> {
    return notifyFriendChange(
      this.notifications,
      this.users,
      recipientId,
      actorId,
      kind,
    );
  }

  private async sendInviteEmail(
    email: string,
    token: string,
    inviterName: string,
    circleName: string | undefined,
    isUser: boolean,
  ): Promise<void> {
    if (!this.mail) return;
    const base = (
      this.config.get<string>('PUBLIC_URL') ?? 'http://localhost:5173'
    ).replace(/\/+$/, '');
    const link = `${base}/circle/invite/${token}`;
    const subject = circleName
      ? `${inviterName} invited you to “${circleName}” on Pendi`
      : `${inviterName} wants to connect on Pendi`;
    const lead = circleName
      ? `${inviterName} added you to their circle “${circleName}” on Pendi.`
      : `${inviterName} would like to connect with you on Pendi.`;
    // Name & circle are user-controlled — escape before interpolating into HTML.
    const leadHtml = circleName
      ? `${escapeHtml(inviterName)} added you to their circle “${escapeHtml(circleName)}” on Pendi.`
      : `${escapeHtml(inviterName)} would like to connect with you on Pendi.`;
    const cta = isUser ? 'Open Pendi' : 'Join Pendi';
    const html = `
      <div style="font-family:system-ui,sans-serif;max-width:480px">
        <p>${leadHtml}</p>
        <p>Pendi helps you and your people find time you're actually both free — and make it a plan.</p>
        <p><a href="${link}"
              style="display:inline-block;padding:10px 18px;border-radius:10px;background:#e8743b;color:#fff;text-decoration:none">${cta}</a></p>
        <p style="color:#888;font-size:12px">Or paste this link: ${link}</p>
        <p style="color:#888;font-size:12px">— Pendi</p>
      </div>`;
    const text = `${lead}\n\n${cta}: ${link}\n\n— Pendi`;
    try {
      await this.mail.send({ to: email, subject, html, text });
    } catch (e) {
      // Mail failures must not break the invite — it still lives in-app — but
      // don't swallow them silently, or a misconfigured transport just looks
      // like "nothing happens". Surface it so it's diagnosable.
      this.log.warn(`Invite email to ${email} failed to send: ${String(e)}`);
    }
  }

  private resolveUsers(ids: string[]): Promise<Map<string, PublicUser>> {
    return this.userResolver.resolve(ids);
  }

  private async toCircleWire(
    row: CircleRow,
    viewerId: string,
  ): Promise<Circle> {
    const memberRows = await this.members.listByCircle(row.id);
    const me = memberRows.find((m) => m.user === viewerId);
    const users = await this.resolveUsers(memberRows.map((m) => m.user));
    // Each member's open-hours grant, resolved in parallel — the list wears it
    // as a badge so "who can you actually compare times with" is visible.
    const sharing = await Promise.all(
      memberRows.map((m) =>
        this.visibility.sharesWithCircle(m.user, row.id).catch(() => false),
      ),
    );
    const members: CircleMember[] = memberRows.flatMap((m, i) => {
      const user = users.get(m.user);
      return user
        ? [{ user, role: m.role, sharesAvailability: sharing[i] }]
        : [];
    });
    const pending = await this.invites.listForCircle(row.id);
    const pendingInvites: PendingInvite[] = pending.map((p) => ({
      id: p.id,
      email: p.email,
      createdAt: p.createdAt,
    }));
    return {
      id: row.id,
      name: row.name,
      ...(row.emoji ? { emoji: row.emoji } : {}),
      ...(row.color ? { color: row.color } : {}),
      ...(row.iconKey
        ? {
            iconUrl: (await this.storage.presignGet(row.iconKey, ICON_GET_TTL))
              .url,
          }
        : {}),
      role: me?.role ?? 'member',
      shareAvailability: await this.visibility.sharesWithCircle(
        viewerId,
        row.id,
      ),
      members,
      pendingInvites,
      createdAt: row.createdAt,
    };
  }

  private async toHangoutWire(
    row: HangoutRow,
    viewerId: string,
  ): Promise<Hangout | null> {
    const users = await this.resolveUsers([
      row.organizer,
      ...row.rsvps.map((r) => r.user),
    ]);
    const organizer = users.get(row.organizer);
    if (!organizer) return null;
    const rsvps: HangoutRsvp[] = row.rsvps.flatMap((r) => {
      const user = users.get(r.user);
      return user ? [{ user, status: r.status }] : [];
    });
    const mine = row.rsvps.find((r) => r.user === viewerId);
    return {
      id: row.id,
      circleId: row.circle,
      title: row.title,
      organizer,
      startLocal: row.startLocal,
      durationMin: row.durationMin,
      recurrence: row.recurrence as HangoutRecurrence,
      myRsvp: mine?.status ?? 'pending',
      rsvps,
      createdAt: row.createdAt,
    };
  }
}
