import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { parseClock } from '@pendi/engine';
import type {
  FriendEdge,
  Meetup,
  MutualFreeWindow,
  ProposeMeetupRequest,
} from '@pendi/types';
import type { FriendshipRow, MeetupRow } from '../store/store.interface';
import { StoreService } from '../store/store.service';
import { PlansService, addDays, today } from '../plans/plans.service';

const clock = (min: number): string =>
  `${String(Math.floor(((min % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/**
 * The pitch's social layer: friends + privacy-scoped free/busy sharing +
 * mutual free-window matching ("you and Priya are both free Saturday 4–6pm")
 * + meetup invites that land as connection blocks on BOTH calendars.
 *
 * Privacy model: availability is computed only between accepted friends where
 * BOTH sides keep sharing on, and only free/busy intervals are intersected —
 * block titles never cross accounts.
 */
@Injectable()
export class SocialService {
  constructor(
    private readonly store: StoreService,
    private readonly plans: PlansService,
  ) {}

  private shareOf(row: FriendshipRow, userId: string): boolean {
    return row.requester === userId
      ? row.shareByRequester
      : row.shareByAddressee;
  }

  private otherOf(row: FriendshipRow, userId: string): string {
    return row.requester === userId ? row.addressee : row.requester;
  }

  /** Send (or auto-accept a reciprocal) friend request by email. */
  async request(userId: string, email: string): Promise<{ ok: true }> {
    const target = await this.store.findUserByEmail(email);
    // Non-revealing: same response whether or not the account exists.
    if (!target || target.id === userId) return { ok: true };
    const existing = await this.store.getFriendship(userId, target.id);
    if (existing?.status === 'accepted') return { ok: true };
    if (existing?.status === 'pending') {
      if (existing.requester === target.id) {
        // They already asked us — that's mutual intent; accept.
        await this.store.saveFriendship({ ...existing, status: 'accepted' });
      }
      return { ok: true };
    }
    await this.store.saveFriendship({
      requester: userId,
      addressee: target.id,
      status: 'pending',
      shareByRequester: true, // sender opts in by asking
      shareByAddressee: true, // recipient's default-on; they can pause anytime
      createdAt: new Date().toISOString(),
    });
    return { ok: true };
  }

  async friends(userId: string): Promise<FriendEdge[]> {
    const rows = await this.store.listFriendships(userId);
    const edges: FriendEdge[] = [];
    for (const row of rows) {
      const otherId = this.otherOf(row, userId);
      const user = await this.store.getUserPublic(otherId);
      if (!user) continue;
      edges.push({
        user,
        status:
          row.status === 'accepted'
            ? 'accepted'
            : row.requester === userId
              ? 'pending-out'
              : 'pending-in',
        iShare: this.shareOf(row, userId),
        theyShare: this.shareOf(row, otherId),
        createdAt: row.createdAt,
      });
    }
    return edges.sort((a, b) => a.user.name.localeCompare(b.user.name));
  }

  async accept(userId: string, otherId: string): Promise<void> {
    const row = await this.store.getFriendship(userId, otherId);
    if (!row || row.status !== 'pending' || row.addressee !== userId) {
      throw new NotFoundException('No pending request from them');
    }
    await this.store.saveFriendship({ ...row, status: 'accepted' });
  }

  async remove(userId: string, otherId: string): Promise<void> {
    const row = await this.store.getFriendship(userId, otherId);
    if (!row) return;
    await this.store.deleteFriendship(userId, otherId);
  }

  async setSharing(
    userId: string,
    otherId: string,
    share: boolean,
  ): Promise<void> {
    const row = await this.store.getFriendship(userId, otherId);
    if (!row) throw new NotFoundException('Not friends');
    const patch =
      row.requester === userId
        ? { shareByRequester: share }
        : { shareByAddressee: share };
    await this.store.saveFriendship({ ...row, ...patch });
  }

  /** Free intervals (minutes, waking window) for a user's day — busy = every block. */
  private async freeIntervals(
    userId: string,
    date: string,
  ): Promise<[number, number][] | null> {
    const profile = await this.store.getProfile(userId);
    if (!profile) return null;
    const plan = await this.plans.generateForDate(userId, date, { profile });
    const wake = parseClock(profile.wake);
    let sleep = parseClock(profile.sleep);
    if (sleep <= wake) sleep += 1440;
    const unfold = (m: number) => (m < wake ? m + 1440 : m);
    const busy = plan.blocks
      .map((b) => {
        const s = unfold(parseClock(b.start.slice(11, 16)));
        const e = Math.max(s + 5, unfold(parseClock(b.end.slice(11, 16))));
        return [s, e] as [number, number];
      })
      .sort((a, b) => a[0] - b[0]);
    const free: [number, number][] = [];
    let cursor = wake;
    for (const [s, e] of busy) {
      if (s > cursor) free.push([cursor, Math.min(s, sleep)]);
      cursor = Math.max(cursor, e);
      if (cursor >= sleep) break;
    }
    if (cursor < sleep) free.push([cursor, sleep]);
    return free.filter(([s, e]) => e - s >= 45);
  }

  /** Mutual free windows over the next `days` (both friends, both sharing). */
  async availability(
    userId: string,
    otherId: string,
    days = 7,
  ): Promise<MutualFreeWindow[]> {
    const row = await this.store.getFriendship(userId, otherId);
    if (!row || row.status !== 'accepted') {
      throw new NotFoundException('Not friends');
    }
    if (!this.shareOf(row, userId) || !this.shareOf(row, otherId)) {
      throw new ForbiddenException(
        'Free-time sharing is paused on one side of this friendship.',
      );
    }
    const windows: MutualFreeWindow[] = [];
    const start = today();
    for (let i = 0; i < Math.min(days, 7); i++) {
      const date = addDays(start, i);
      const [mine, theirs] = await Promise.all([
        this.freeIntervals(userId, date).catch(() => null),
        this.freeIntervals(otherId, date).catch(() => null),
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

  // ── Meetups ───────────────────────────────────────────────────────────────

  private async toWire(row: MeetupRow, userId: string): Promise<Meetup | null> {
    const otherId = row.proposer === userId ? row.invitee : row.proposer;
    const user = await this.store.getUserPublic(otherId);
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
    const row = await this.store.getFriendship(userId, req.friendUserId);
    if (!row || row.status !== 'accepted') {
      throw new BadRequestException('You can only plan with accepted friends');
    }
    const meetup: MeetupRow = {
      id: randomUUID(),
      proposer: userId,
      invitee: req.friendUserId,
      date: req.date,
      startLocal: req.start,
      durationMin: req.durationMin,
      title: req.title,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    await this.store.saveMeetup(meetup);
    const wire = await this.toWire(meetup, userId);
    if (!wire) throw new NotFoundException('Friend account missing');
    return wire;
  }

  async meetups(userId: string): Promise<Meetup[]> {
    const rows = await this.store.listMeetups(userId);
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
    const row = await this.store.getMeetup(meetupId);
    if (!row || row.invitee !== userId || row.status !== 'pending') {
      throw new NotFoundException('No such pending invite');
    }
    const status = accept ? 'accepted' : 'declined';
    await this.store.saveMeetup({ ...row, status });
    if (accept) {
      const uid = `meetup-${row.id.slice(0, 8)}`;
      for (const memberId of [row.proposer, row.invitee]) {
        const other = memberId === row.proposer ? row.invitee : row.proposer;
        const friend = await this.store.getUserPublic(other);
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
    const wire = await this.toWire(
      { ...row, status },
      userId,
    );
    if (!wire) throw new NotFoundException('Friend account missing');
    return wire;
  }
}
