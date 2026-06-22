import { Injectable, Logger, Optional } from '@nestjs/common';
import { CircleMembershipRepository, FriendshipRepository } from '@pendi/data';
import { RealtimeService } from '../realtime/realtime.service';

/**
 * Fans an `availability.changed` event to everyone who can see a user's free/busy
 * — their accepted friends + every co-member of the circles they're in — so an
 * open contact-info or circle page recomputes mutual free-time the moment that
 * user reorganizes their open hours or their day schedule. The audience is the
 * full potential-viewer set; the server's availability computation still applies
 * sharing/visibility, and the client only recomputes when the changed user is the
 * friend it's viewing (or a member of the circle it's viewing). Lives in
 * PlansModule so both PlansService (schedule edits) and CirclesService (open-hours
 * edits) can emit through it without a circular dependency.
 */
@Injectable()
export class AvailabilityNotifierService {
  private readonly log = new Logger('AvailabilityNotifier');

  constructor(
    private readonly friendships: FriendshipRepository,
    private readonly members: CircleMembershipRepository,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  /** Best-effort — callers fire-and-forget, so this never throws (a failed
   *  notify must not fail or crash the mutation that triggered it). */
  async availabilityChanged(userId: string): Promise<void> {
    if (!this.realtime) return;
    try {
      const friendIds = (await this.friendships.listFor(userId))
        .filter((r) => r.status === 'accepted')
        .map((r) => (r.requester === userId ? r.addressee : r.requester));
      const circleIds = (await this.members.listByUser(userId)).map(
        (m) => m.circle,
      );
      const audience = new Set<string>(friendIds);
      for (const cid of circleIds) {
        for (const m of await this.members.listByCircle(cid)) {
          audience.add(m.user);
        }
      }
      audience.delete(userId); // their own change shows from their own action
      if (audience.size) {
        this.realtime.emitToUsers([...audience], {
          type: 'availability.changed',
          userId,
        });
      }
    } catch (err) {
      this.log.warn(`availability.changed notify failed: ${err}`);
    }
  }
}
