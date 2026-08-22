import type { RealtimeEvent } from '@pendi/types';

/**
 * For a per-user cue whose audience is not only THIS process. `RealtimeService`
 * writes to the sockets this process holds and is injected directly wherever
 * that is the whole audience; a cue an out-of-process reader needs goes onto the
 * bus instead and comes back through `RealtimeConsumerController`.
 */
export const USER_CUE_SINK = Symbol('USER_CUE_SINK');

export interface UserCueSink {
  emitToUser(userId: string, event: RealtimeEvent): void;
}

/** A blank or whitespace-only URL is no broker: compose interpolates an unset
 *  variable to the empty string, so presence is never the question. */
export const pickUserCueSink = (
  rabbitUrl: string | undefined | null,
  bus: UserCueSink,
  local: UserCueSink,
): UserCueSink => (rabbitUrl?.trim() ? bus : local);
