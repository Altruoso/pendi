import { Injectable, Logger, Optional } from '@nestjs/common';
import { CircleMembershipRepository, FriendshipRepository } from '@pendi/data';
import { RealtimeService } from '../realtime/realtime.service';

/**
 * Fans `availability.changed` to everyone who COULD see a person's free/busy.
 * The audience is the full potential-viewer set, not the permitted one: the
 * event carries no free/busy, the server's own computation still applies
 * sharing and visibility, and the client recomputes only for the friend or
 * circle it is actually viewing.
 *
 * In PlansModule so both PlansService and CirclesService can emit through it
 * without a cycle.
 */
@Injectable()
export class AvailabilityNotifierService {
  private readonly log = new Logger('AvailabilityNotifier');

  constructor(
    private readonly friendships: FriendshipRepository,
    private readonly members: CircleMembershipRepository,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  /** Never throws: callers fire-and-forget, and a failed notify must not take
   *  down the mutation that triggered it. */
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
      audience.delete(userId);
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
