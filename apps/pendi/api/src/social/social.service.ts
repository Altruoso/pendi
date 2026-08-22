import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type {
  AvailabilityMark,
  FriendEdge,
  Meetup,
  MutualFreeWindow,
  ProposeMeetupRequest,
  SaveAvailabilityMarkRequest,
  SavedAvailabilityMark,
} from '@pendi/types';
import {
  AvailabilityMarksRepository,
  CircleMembershipRepository,
} from '@pendi/data';
import {
  FriendshipRepository,
  MeetupRepository,
  type FriendshipRow,
  type MeetupRow,
} from './social.repository';
import { UserRepository } from '../auth/user.repository';
import { PlansService, addDays, today } from '../plans/plans.service';
import { AvailabilityService } from '../plans/availability.service';
import { AvailabilityVisibilityService } from '../plans/availability-visibility.service';
import { AvailabilityNotifierService } from '../plans/availability-notifier.service';
import { RealtimeService } from '../realtime/realtime.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  notifyFriendChange,
  type FriendNoticeKind,
} from '../notifications/friend-notice';
import { formatPlanDate, formatPlanWhen } from '../notifications/when';

const clock = (min: number): string =>
  `${String(Math.floor((((min % 1440) + 1440) % 1440) / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** How many day plans the availability matrix computes at once. */
const FREE_FANOUT = 6;

/** At most `limit` in flight, results in order. Never rejects: `fn` owns its
 *  own error handling. */
async function gatherCapped<T, R>(
  limit: number,
  items: T[],
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return out;
}

/**
 * Friends, privacy-scoped free/busy sharing, mutual free-window matching, and
 * meetup invites that land as connection blocks on BOTH calendars.
 *
 * Availability is computed only between accepted friends where BOTH sides keep
 * sharing on, and only free/busy INTERVALS are intersected — block titles never
 * cross accounts.
 */
@Injectable()
export class SocialService {
  constructor(
    private readonly friendships: FriendshipRepository,
    private readonly meetupsRepo: MeetupRepository,
    private readonly users: UserRepository,
    private readonly availabilityService: AvailabilityService,
    private readonly visibility: AvailabilityVisibilityService,
    private readonly plans: PlansService,
    private readonly marks: AvailabilityMarksRepository,
    private readonly circleMembers: CircleMembershipRepository,
    private readonly availabilityNotifier: AvailabilityNotifierService,
    @Optional() private readonly realtime?: RealtimeService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  private otherOf(row: FriendshipRow, userId: string): string {
    return row.requester === userId ? row.addressee : row.requester;
  }

  async request(userId: string, email: string): Promise<{ ok: true }> {
    const target = await this.users.findByEmail(email);
    // Your own email is not a privacy concern, so this one refuses out loud
    // rather than taking the silent branch below.
    if (target && target.id === userId) {
      throw new BadRequestException(
        "You can't send a friend request to yourself",
      );
    }
    // Non-revealing: same response whether or not someone else's account exists.
    if (!target) return { ok: true };
    const existing = await this.friendships.between(userId, target.id);
    if (existing?.status === 'accepted') return { ok: true };
    if (existing?.status === 'pending') {
      if (existing.requester === target.id) {
        // They asked first: two requests are mutual intent.
        await this.friendships.save({ ...existing, status: 'accepted' });
        this.realtime?.emitToUsers([userId, target.id], {
          type: 'friends.changed',
        });
        void this.pushFriend(target.id, userId, 'friendAccepted');
      }
      return { ok: true };
    }
    await this.friendships.save({
      requester: userId,
      addressee: target.id,
      status: 'pending',
      shareByRequester: true,
      shareByAddressee: true, // default-on; the recipient can pause any time
      createdAt: new Date().toISOString(),
    });
    this.realtime?.emitToUsers([userId, target.id], {
      type: 'friends.changed',
    });
    void this.pushFriend(target.id, userId, 'friendRequest');
    return { ok: true };
  }

  /** Best-effort, and shared with the circles invite flow, which opens the same
   *  friendship. */
  private pushFriend(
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

  async friends(userId: string): Promise<FriendEdge[]> {
    const rows = await this.friendships.listFor(userId);
    const edges: FriendEdge[] = [];
    for (const row of rows) {
      const otherId = this.otherOf(row, userId);
      const user = await this.users.publicById(otherId);
      if (!user) continue;
      edges.push({
        user,
        status:
          row.status === 'accepted'
            ? 'accepted'
            : row.requester === userId
              ? 'pending-out'
              : 'pending-in',
        iShare: await this.visibility.canSee(userId, otherId),
        theyShare: await this.visibility.canSee(otherId, userId),
        createdAt: row.createdAt,
      });
    }
    return edges.sort((a, b) => a.user.name.localeCompare(b.user.name));
  }

  async accept(userId: string, otherId: string): Promise<void> {
    const row = await this.friendships.between(userId, otherId);
    if (!row || row.status !== 'pending' || row.addressee !== userId) {
      throw new NotFoundException('No pending request from them');
    }
    await this.friendships.save({ ...row, status: 'accepted' });
    this.realtime?.emitToUsers([userId, otherId], { type: 'friends.changed' });
    void this.pushFriend(otherId, userId, 'friendAccepted');
  }

  async remove(userId: string, otherId: string): Promise<void> {
    const row = await this.friendships.between(userId, otherId);
    if (!row) return;
    await this.friendships.remove(userId, otherId);
    this.realtime?.emitToUsers([userId, otherId], { type: 'friends.changed' });
  }

  async setSharing(
    userId: string,
    otherId: string,
    share: boolean,
  ): Promise<void> {
    if (userId === otherId) {
      throw new BadRequestException('You cannot change sharing with yourself');
    }
    const row = await this.friendships.between(userId, otherId);
    if (!row) throw new NotFoundException('Not friends');
    // A person grant with no expiry; the grants UI is where expiry is set.
    await this.visibility.setPersonGrant(userId, otherId, share);
    this.realtime?.emitToUsers([userId, otherId], { type: 'friends.changed' });
  }

  /** Mutual free windows over the next `days`, capped at a week. */
  async availability(
    userId: string,
    otherId: string,
    days = 7,
  ): Promise<MutualFreeWindow[]> {
    if (userId === otherId) {
      throw new BadRequestException(
        'You cannot compare availability with yourself',
      );
    }
    const row = await this.friendships.between(userId, otherId);
    if (!row || row.status !== 'accepted') {
      throw new NotFoundException('Not friends');
    }
    if (!(await this.visibility.canSee(otherId, userId))) {
      throw new ForbiddenException(
        'They are not sharing their free time with you right now.',
      );
    }
    const windows: MutualFreeWindow[] = [];
    const start = today();
    for (let i = 0; i < Math.min(days, 7); i++) {
      const date = addDays(start, i);
      const [mine, theirs] = await Promise.all([
        this.availabilityService
          .windowedFreeIntervals(userId, date)
          .catch(() => null),
        this.availabilityService
          .windowedFreeIntervals(otherId, date)
          .catch(() => null),
      ]);
      if (!mine || !theirs) continue;
      for (const [as, ae] of mine) {
        for (const [bs, be] of theirs) {
          const s = Math.max(as, bs);
          const e = Math.min(ae, be);
          if (e - s >= 60) {
            windows.push({ date, start: clock(s), end: clock(e) });
          }
        }
      }
    }
    return windows;
  }

  // The hand-drawn marks below. Marking is GLOBAL to the user — one set of
  // windows per date whichever surface they were drawn on — and a date holds as
  // many windows as were drawn, each addressed by an opaque id. Every write here
  // is scoped by the caller's own user id, so an id seen in someone else's lane
  // on the shared graph addresses nothing the repository will write through.

  async availabilityMarks(
    userId: string,
    scope: { friend?: string; circle?: string },
    from: string,
    days: number,
  ): Promise<AvailabilityMark[]> {
    let userIds: string[];
    if (scope.circle) {
      const membership = await this.circleMembers.get(scope.circle, userId);
      if (!membership) {
        throw new ForbiddenException('You are not in this circle');
      }
      userIds = (await this.circleMembers.listByCircle(scope.circle)).map(
        (m) => m.user,
      );
    } else if (scope.friend) {
      const row = await this.friendships.between(userId, scope.friend);
      if (!row || row.status !== 'accepted') {
        throw new NotFoundException('Not friends');
      }
      userIds = [userId, scope.friend];
    } else {
      throw new BadRequestException('friend or circle is required');
    }
    return this.marks.listByUsers(userIds, from, addDays(from, days - 1));
  }

  /**
   * Draw one free-time window: `req.id` absent adds one to the date, present
   * re-draws that one (a move or a resize, including onto another date).
   *
   * Returns the date's windows read back AFTER the write, never predicted, so
   * the new bar arrives with the id the per-window delete needs and a draw that
   * merged into its neighbour comes back as the one wider window it now is.
   */
  async saveAvailabilityMark(
    userId: string,
    req: SaveAvailabilityMarkRequest,
  ): Promise<SavedAvailabilityMark[]> {
    const day = await this.marks.saveWindow(userId, req);
    void this.availabilityNotifier.availabilityChanged(userId);
    return day;
  }

  /** Idempotent: an id naming no window of THIS user's is a no-op, so a
   *  double-tap, a retry and a bar a second tab already deleted all settle on
   *  "it's gone". */
  async deleteAvailabilityMarkById(userId: string, id: string): Promise<void> {
    await this.marks.removeById(userId, id);
    void this.availabilityNotifier.availabilityChanged(userId);
  }

  /** Clear a whole date. Not replaced by the per-window delete: "I'm not free
   *  that day after all" is one gesture and stays one request. */
  async clearAvailabilityMarks(userId: string, date: string): Promise<void> {
    await this.marks.removeForDate(userId, date);
    void this.availabilityNotifier.availabilityChanged(userId);
  }

  /**
   * Computed free time — schedule gaps within open hours, shaped as
   * `AvailabilityMark` segments clamped to the calendar day.
   *
   * Unlike a hand-drawn mark, which is an explicit "I'm free here" and always
   * shared, this is derived from a PRIVATE day plan and so is sharing-gated:
   * a viewer's own free time always shows, another person's only under their
   * open-hours grant for this friend or circle.
   */
  async availabilityFree(
    viewerId: string,
    scope: { friend?: string; circle?: string },
    from: string,
    days: number,
  ): Promise<AvailabilityMark[]> {
    let userIds: string[];
    if (scope.circle) {
      const membership = await this.circleMembers.get(scope.circle, viewerId);
      if (!membership) {
        throw new ForbiddenException('You are not in this circle');
      }
      const members = await this.circleMembers.listByCircle(scope.circle);
      const visible = await Promise.all(
        members.map(async (m) =>
          m.user === viewerId ||
          (await this.visibility
            .sharesWithCircle(m.user, scope.circle!)
            .catch(() => false))
            ? m.user
            : null,
        ),
      );
      userIds = visible.filter((u): u is string => u != null);
    } else if (scope.friend) {
      const row = await this.friendships.between(viewerId, scope.friend);
      if (!row || row.status !== 'accepted') {
        throw new NotFoundException('Not friends');
      }
      userIds = [viewerId];
      if (
        await this.visibility.canSee(scope.friend, viewerId).catch(() => false)
      ) {
        userIds.push(scope.friend);
      }
    } else {
      throw new BadRequestException('friend or circle is required');
    }

    // Every (person, day) is an independent read — generateForDate writes
    // nothing — and a cold one is dominated by a weather call per (location,
    // date), so serializing them is people × days round trips before the graph
    // can paint. Capped so a big circle cannot burst upstream.
    const cells = Array.from({ length: days }, (_, i) =>
      addDays(from, i),
    ).flatMap((date) => userIds.map((uid) => ({ uid, date })));
    const results = await gatherCapped(FREE_FANOUT, cells, ({ uid, date }) =>
      this.availabilityService
        .windowedFreeIntervals(uid, date, scope.circle)
        .catch(() => null),
    );

    const out: AvailabilityMark[] = [];
    cells.forEach(({ uid, date }, i) => {
      for (const [s, e] of results[i] ?? []) {
        // `windowedFreeIntervals` works in wake-unfolded minutes, so a night
        // owl's window runs past 1440. The next day's own computation covers
        // its morning; clamping here is what stops the overlap counting twice.
        const cs = Math.max(0, Math.min(1440, s));
        const ce = Math.max(0, Math.min(1440, e));
        if (ce > cs) {
          // clock(1440) would wrap to 00:00; end-of-day is 23:59.
          out.push({
            user: uid,
            date,
            start: clock(cs),
            end: ce >= 1440 ? '23:59' : clock(ce),
          });
        }
      }
    });
    return out;
  }

  private async toWire(row: MeetupRow, userId: string): Promise<Meetup | null> {
    const otherId = row.proposer === userId ? row.invitee : row.proposer;
    const user = await this.users.publicById(otherId);
    if (!user) return null;
    return {
      id: row.id,
      with: user,
      direction: row.proposer === userId ? 'out' : 'in',
      date: row.date,
      startLocal: row.startLocal,
      durationMin: row.durationMin,
      title: row.title,
      status: row.status,
      createdAt: row.createdAt,
    };
  }

  async propose(userId: string, req: ProposeMeetupRequest): Promise<Meetup> {
    if (userId === req.friendUserId) {
      throw new BadRequestException('You cannot plan a meetup with yourself');
    }
    const row = await this.friendships.between(userId, req.friendUserId);
    if (!row || row.status !== 'accepted') {
      throw new BadRequestException('You can only plan with accepted friends');
    }
    const meetup = await this.meetupsRepo.createRow({
      proposer: userId,
      invitee: req.friendUserId,
      date: req.date,
      startLocal: req.start,
      durationMin: req.durationMin,
      title: req.title,
      status: 'pending',
      createdAt: new Date().toISOString(),
    });
    const wire = await this.toWire(meetup, userId);
    if (!wire) throw new NotFoundException('Friend account missing');
    this.realtime?.emitToUsers([userId, req.friendUserId], {
      type: 'meetups.changed',
    });
    void this.pushMeetup(req.friendUserId, userId, meetup.id, {
      title: (who) => `${who} would like to plan something`,
      body: `${req.title}, ${formatPlanWhen(req.date, req.start)}. Yours to answer.`,
    });
    return wire;
  }

  /** Collapsed per meetup, so a fast back-and-forth leaves one notice. */
  private async pushMeetup(
    recipientId: string,
    actorId: string,
    meetupId: string,
    copy: { title: (who: string) => string; body: string },
  ): Promise<void> {
    if (!this.notifications || recipientId === actorId) return;
    try {
      const actor = await this.users.publicById(actorId);
      await this.notifications.notifyUsers(
        [recipientId],
        {
          title: copy.title(actor?.name || 'Someone'),
          body: copy.body,
          data: {
            kind: 'planTogether',
            actorId,
            entityId: meetupId,
            collapseKey: `meetup-${meetupId}`,
          },
        },
        'planTogether',
      );
    } catch {
      /* best-effort */
    }
  }

  async meetups(userId: string): Promise<Meetup[]> {
    const rows = await this.meetupsRepo.listFor(userId);
    const out: Meetup[] = [];
    for (const row of rows) {
      const wire = await this.toWire(row, userId);
      if (wire) out.push(wire);
    }
    return out;
  }

  /** Accepting writes the connection block onto BOTH calendars. */
  async respond(
    userId: string,
    meetupId: string,
    accept: boolean,
  ): Promise<Meetup> {
    const row = await this.meetupsRepo.byId(meetupId);
    if (!row || row.invitee !== userId || row.status !== 'pending') {
      throw new NotFoundException('No such pending invite');
    }
    const status = accept ? 'accepted' : 'declined';
    await this.meetupsRepo.setStatus(meetupId, status);
    if (accept) {
      const uid = `meetup-${row.id.slice(0, 8)}`;
      for (const memberId of [row.proposer, row.invitee]) {
        const other = memberId === row.proposer ? row.invitee : row.proposer;
        const friend = await this.users.publicById(other);
        await this.plans.applyOverride(memberId, {
          date: row.date,
          uid,
          op: 'add',
          patch: {
            title: row.title,
            startLocal: row.startLocal,
            durationMin: row.durationMin,
            kind: 'connection',
            activityType: 'leisure',
            recommendation: friend
              ? `Time with ${friend.name.split(/\s+/)[0]} — protect it like a meeting.`
              : 'Time together — protect it like a meeting.',
          },
        });
      }
    }
    const wire = await this.toWire({ ...row, status }, userId);
    if (!wire) throw new NotFoundException('Friend account missing');
    this.realtime?.emitToUsers([row.proposer, row.invitee], {
      type: 'meetups.changed',
    });
    void this.pushMeetup(row.proposer, userId, row.id, {
      title: (who) => (accept ? `${who} is in` : `${who} cannot make that one`),
      body: accept
        ? `${row.title} is on your plan for ${formatPlanDate(row.date)}.`
        : `Another time for ${row.title}.`,
    });
    return wire;
  }
}
