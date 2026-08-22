import { Injectable, Logger } from '@nestjs/common';

export interface PlanChangeHandler {
  /** One LOCAL date, as a per-day override landing or being undone. */
  dayChanged(userId: string, date: string): Promise<void>;
  /** The standing schedule, so EVERY upcoming day may have moved with it. */
  scheduleChanged(userId: string): Promise<void>;
}

/**
 * A registration port because `PlanBlockNotificationsService` needs
 * `PlansService` to regenerate a day, so `PlansService` cannot hold it back.
 *
 * Fired from the SERVICE layer, never a controller: the chat tools and the
 * hangout and social paths all call `applyOverride`/`removeOverride` directly,
 * so a controller hook misses them and leaves somebody woken for an appointment
 * they told Pendi to cancel. Every dispatch is fire-and-forget and swallows its
 * errors — reconciling a derived nudge must not fail the edit that caused it.
 */
@Injectable()
export class PlanChangeNotifier {
  private readonly log = new Logger(PlanChangeNotifier.name);
  private readonly handlers: PlanChangeHandler[] = [];

  register(handler: PlanChangeHandler): void {
    this.handlers.push(handler);
  }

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
