import { z } from "zod";
import { DATE, type LlmTool } from "./types";

export const getDayPlanTool: LlmTool = {
  declaration: {
    name: "get_day_plan",
    description:
      "Fetch the user's plan for a date (blocks with uid/start/end/kind, conflict notes, day balance) AND what has been taken off that date (`removed`). ALWAYS call this before adding, moving, removing or restoring anything on that date — you need the real uids and free gaps, never guess them. If the user asks to put something back, look in `removed` and call restore_block_for_day with that uid; do NOT recreate it with add_event, which would invent a time and duration the user never chose.",
    input_schema: {
      type: "object",
      properties: { date: { type: "string", description: "YYYY-MM-DD" } },
      required: ["date"],
    },
  },
  async run(ctx, input) {
    const { date } = z.object({ date: z.string().regex(DATE) }).parse(input);
    const [plan, overrides, schedule] = await Promise.all([
      ctx.plans.generateForDate(ctx.userId, date, {
        profile: ctx.profile,
        health: ctx.health,
      }),
      ctx.overrides.byDate(ctx.userId, date).catch(() => []),
      ctx.plans.getSchedule(ctx.userId, date).catch(() => null),
    ]);

    // What the user took OFF this day. Without this the day reads as if these
    // activities never existed, so "put my cardio back" has nothing to point
    // at — which is how a model ends up inventing a fresh 30-minute block at a
    // time nobody chose. The recurring schedule still holds each one's real
    // title and length, so the answer is recoverable; it just has to be said.
    const titleOf = new Map(
      (schedule?.blocks ?? []).map((b) => [
        b.uid,
        {
          title: b.title,
          durationMin: b.durationMin,
          startLocal: b.startLocal,
        },
      ]),
    );
    const removed = overrides
      .filter((o) => o.op === "exclude")
      .map((o) => {
        const known = titleOf.get(o.uid);
        return {
          uid: o.uid,
          ...(known
            ? {
                title: known.title,
                // The times it USED to hold — restoring puts it back exactly
                // here, so there is never a reason to make one up.
                start: known.startLocal,
                durationMin: known.durationMin,
              }
            : {}),
        };
      });

    return {
      result: {
        date,
        balance: plan.balance,
        conflictNotes: plan.conflictNotes,
        blocks: plan.blocks.map((b) => ({
          uid: b.uid,
          title: b.title,
          start: b.start.slice(11, 16),
          end: b.end.slice(11, 16),
          kind: b.kind,
          recurring: b.recurring,
          // Honesty riders: a reserved-but-waiting project session names what
          // it waits on (never tell the user to start it); outcome shows
          // done/skipped marks so nothing gets re-marked or double-booked.
          ...(b.blockedBy ? { blockedBy: b.blockedBy } : {}),
          ...(b.outcome ? { outcome: b.outcome } : {}),
        })),
        ...(removed.length ? { removed } : {}),
      },
      summary: `Read the plan for ${date}`,
    };
  },
};
