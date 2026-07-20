import { Injectable, Logger } from '@nestjs/common';

/** What a listener is told when a user's plan changed under it. */
export interface PlanChangeHandler {
  /** One specific local date changed (a per-day override landed or was undone). */
  dayChanged(userId: string, date: string): Promise<void>;
  /** The standing schedule changed, so EVERY upcoming day may have. */
  scheduleChanged(userId: string): Promise<void>;
}

/**
 * A plan mutation happened. Anything that has derived state hanging off a
 * user's day registers here and is told.
 *
 * This exists to break a dependency cycle rather than to be clever:
 * `PlanBlockNotificationsService` needs `PlansService` to regenerate a day, so
 * `PlansService` cannot inject it back. A registration port has no deps in
 * either direction, and it mirrors how `availabilityNotifier` already hangs off
 * the same mutations.
 *
 * It lives at the SERVICE layer on purpose. The first cut hooked reconciliation
 * into the controller, which silently missed every non-HTTP mutation: the chat
 * tools call `applyOverride`/`removeOverride` directly, as do the hangout and
 * social paths. A user telling Pendi "cancel the dentist" would keep the nudge
 * and be woken for a cancelled appointment the next morning. Every write goes
 * through the service, so the service is the only honest place to listen.
 *
 * Every dispatch is fire-and-forget and swallows its own errors: reconciling a
 * derived nudge must never fail the plan edit that triggered it.
 */
@Injectable()
export class PlanChangeNotifier {
  private readonly log = new Logger(PlanChangeNotifier.name);
  private readonly handlers: PlanChangeHandler[] = [];

  register(handler: PlanChangeHandler): void {
    this.handlers.push(handler);
  }

  /** One local date changed. */
  dayChanged(userId: string, date: string): void {
    for (const h of this.handlers) {
      void h
        .dayChanged(userId, date)
        .catch((err) =>
          this.log.warn(
            `Plan-change listener failed for ${userId} ${date}: ${(err as Error).message}`,
          ),
        );
    }
  }

  /** The standing schedule changed, so every upcoming day may have with it. */
  scheduleChanged(userId: string): void {
    for (const h of this.handlers) {
      void h
        .scheduleChanged(userId)
        .catch((err) =>
          this.log.warn(
            `Plan-change listener failed for ${userId}: ${(err as Error).message}`,
          ),
        );
    }
  }
}
