import type { RealtimeEvent } from '@pendi/types';

/**
 * DI token for the sink a per-user cue goes into when the audience is not only
 * THIS process.
 *
 * `RealtimeService` is a purely local hub: it writes to the SSE sockets this
 * process happens to hold. That is the whole answer for a cue whose only reader
 * is a browser talking to this API — which is every cue the app emitted before
 * a bot existed, and why circles/social/messages inject the hub directly.
 *
 * It stopped being the whole answer once a SECOND process wanted to hear one.
 * The Discord adapter runs as its own container, binds a transient queue to
 * `realtime.user.#`, and redraws a live focus card from it; a cue that only ever
 * reaches this process's sockets is one that adapter can never receive. So a cue
 * with an out-of-process reader is published onto the bus instead, and comes
 * back to the local sockets through `RealtimeConsumerController` — the same
 * round trip billing already takes (`billing.module.ts`), for the same reason.
 *
 * Bound to `EventsPublisher` when a broker is configured and to
 * `RealtimeService` when one is not, so a bus-less deployment keeps its SSE and
 * simply has no second process to reach.
 */
export const USER_CUE_SINK = Symbol('USER_CUE_SINK');

/**
 * The one method both sides of that choice share. `EventsPublisher.emitToUser`
 * and `RealtimeService.emitToUser` are structurally identical, which is what
 * lets the binding be a straight swap rather than an adapter.
 */
export interface UserCueSink {
  emitToUser(userId: string, event: RealtimeEvent): void;
}

/**
 * Which of the two a deployment gets. A blank or whitespace-only `RABBITMQ_URL`
 * is no broker at all — compose interpolates an unset variable to the empty
 * string, so "the key is present" is never the question worth asking.
 */
export const pickUserCueSink = (
  rabbitUrl: string | undefined | null,
  bus: UserCueSink,
  local: UserCueSink,
): UserCueSink => (rabbitUrl?.trim() ? bus : local);
