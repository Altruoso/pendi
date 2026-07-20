import type { UserRepository } from '../auth/user.repository';
import type { NotificationsService } from './notifications.service';

/** A friend edge changing in the one direction the other person cares about. */
export type FriendNoticeKind = 'friendRequest' | 'friendAccepted';

/**
 * Tell someone a friend request arrived, or that theirs was accepted.
 *
 * This lives here rather than on a service because BOTH doors onto a friendship
 * send it: `SocialService.request`/`accept` and the circles invite flow, which
 * turns a friend-only invite to a registered user into a real in-app request.
 * They had a copy each, so a change to the wording or the category only ever
 * landed on one of them. One sender, one voice.
 *
 * Best-effort by contract: a push that cannot be sent must never fail the
 * friendship write that prompted it.
 */
export async function notifyFriendChange(
  notifications: NotificationsService | undefined,
  users: Pick<UserRepository, 'publicById'>,
  recipientId: string,
  actorId: string,
  kind: FriendNoticeKind,
): Promise<void> {
  if (!notifications) return;
  try {
    const actor = await users.publicById(actorId);
    const who = actor?.name || 'Someone';
    await notifications.notifyUsers(
      [recipientId],
      {
        title:
          kind === 'friendAccepted'
            ? `${who} accepted your request`
            : `${who} wants to connect`,
        body:
          kind === 'friendAccepted'
            ? "You're connected on Pendi 🧡"
            : 'Tap to see their request.',
        data: { kind, actorId },
      },
      'friendRequests',
    );
  } catch {
    /* best-effort */
  }
}
