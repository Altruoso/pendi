import type { UserRepository } from '../auth/user.repository';
import type { NotificationsService } from './notifications.service';

/** A friend edge changing in the one direction the other person cares about. */
export type FriendNoticeKind = 'friendRequest' | 'friendAccepted';

/**
 * Tell someone a friend request arrived, or that theirs was accepted. A free
 * function because BOTH doors onto a friendship send it — `SocialService` and
 * the circles invite flow — and one sender is what keeps them one voice.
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
