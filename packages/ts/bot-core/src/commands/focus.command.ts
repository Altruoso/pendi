// `/focus` — start, pause, resume, stop and read the live timer.
//
// The timer is one row on the server, and four surfaces render it (docs/BOT.md
// § "The live focus timer"). Nothing here ticks: what to draw is DERIVED from
// the stored row plus the local clock via `deriveFocusNow`, which is why a bot
// that was asleep for an hour still shows the right phase the moment it wakes.
//
// ── The 409 story, which is the whole difficulty ────────────────────────────
//
// Every mutation carries the `version` the caller last rendered, and the server
// refuses one that has moved on. The documented response is to re-render from
// the fresh state rather than to retry blindly (retrying with a STALE version
// is always wrong — it either fails again or, worse, succeeds against
// something else).
//
// **One thing the docs promise that the client cannot deliver.** BOT.md says
// the 409 body carries the fresh state — and it does, over HTTP. But
// `PendiClient` builds `PendiApiError` from the body's `code` and `message`
// only; every other field is dropped on the floor. There is no way to read the
// fresh session out of the thrown error. So this file re-GETs `/focus/live`
// after a conflict, which costs one round trip and is the only correct option
// available from a client. (Flagged in the hand-off: if `PendiApiError` later
// preserves the body, this re-GET becomes a nice optimisation to remove.)
//
// **And a retry is only safe on the SAME session.** After a conflict we compare
// `startedAt`: unchanged means somebody merely bumped the version and applying
// our intent is right; changed means this is a different session entirely, and
// stopping it would stop a run the person had just started. Then we only
// re-render.

import { z } from "zod";
import { PendiApiError } from "@pendi/client";
import { deriveFocusNow, type LiveFocusSession } from "@pendi/types";
import { arg } from "../args";
import { clockAt } from "../time";
import { copy } from "../copy";
import { defineSubcommand } from "../spec";
import type { CommandSpec } from "../spec";
import type { BotButton, Reply } from "../replies";
import type { BotCtx } from "../ctx";

const VERSION_CONFLICT = "FOCUS_VERSION_CONFLICT";
const ALREADY_ACTIVE = "FOCUS_ALREADY_ACTIVE";

const startArgs = z.object({
  work: arg
    .integer({ desc: "Minutes of focus (default 25)", min: 5, max: 120 })
    .optional(),
  break: arg
    .integer({ desc: "Minutes of break (default 5)", min: 0, max: 60 })
    .optional(),
});

const start = defineSubcommand({
  name: "start",
  description: "Start a focus timer",
  args: startArgs,
  async handler(ctx, a): Promise<Reply> {
    const workMin = a.work ?? 25;
    const breakMin = a.break ?? 5;
    try {
      const session = await ctx.api.startFocus({
        workMin,
        breakMin,
        replace: false,
      });
      return renderFocus(
        session,
        copy.focus.started(workMin, breakMin),
        ctx.zone.nowMs(),
        ctx.zone.timezone,
      );
    } catch (err) {
      // A timer is already running. We do NOT send `replace: true` on the
      // person's behalf: replacing discards a run in progress, and nobody
      // asked for that. Show what's running and let them stop it.
      if (err instanceof PendiApiError && err.code === ALREADY_ACTIVE) {
        const live = await ctx.api.getLiveFocus();
        return live
          ? renderFocus(
              live,
              copy.focus.alreadyRunning(),
              ctx.zone.nowMs(),
              ctx.zone.timezone,
            )
          : { text: copy.focus.alreadyRunning() };
      }
      throw err;
    }
  },
});

const pause = defineSubcommand({
  name: "pause",
  description: "Hold the current phase",
  args: z.object({}),
  async handler(ctx): Promise<Reply> {
    return mutate(ctx, (v) => ctx.api.pauseFocus(v), copy.focus.paused());
  },
});

const resume = defineSubcommand({
  name: "resume",
  description: "Pick the timer back up",
  args: z.object({}),
  async handler(ctx): Promise<Reply> {
    return mutate(ctx, (v) => ctx.api.resumeFocus(v), copy.focus.resumed());
  },
});

const stop = defineSubcommand({
  name: "stop",
  description: "End the run",
  args: z.object({}),
  async handler(ctx): Promise<Reply> {
    const live = await ctx.api.getLiveFocus();
    if (!live) return { text: copy.focus.none() };
    const derived = deriveFocusNow(live, ctx.zone.nowMs());
    try {
      await ctx.api.stopFocus({ version: live.version, outcome: "finish" });
      return { text: copy.focus.stopped(derived.completedIntervals) };
    } catch (err) {
      if (!isConflict(err)) throw err;
      const fresh = await ctx.api.getLiveFocus();
      if (!fresh)
        return { text: copy.focus.stopped(derived.completedIntervals) };
      // A different session now holds the slot — stopping it would end a run
      // the person only just started.
      if (fresh.startedAt !== live.startedAt) {
        return renderFocus(
          fresh,
          copy.focus.raceLost(),
          ctx.zone.nowMs(),
          ctx.zone.timezone,
        );
      }
      try {
        await ctx.api.stopFocus({ version: fresh.version, outcome: "finish" });
        return {
          text: copy.focus.stopped(
            deriveFocusNow(fresh, ctx.zone.nowMs()).completedIntervals,
          ),
        };
      } catch (retryErr) {
        if (!isConflict(retryErr)) throw retryErr;
        const latest = await ctx.api.getLiveFocus();
        return latest
          ? renderFocus(
              latest,
              copy.focus.raceLost(),
              ctx.zone.nowMs(),
              ctx.zone.timezone,
            )
          : { text: copy.focus.stopped(derived.completedIntervals) };
      }
    }
  },
});

const status = defineSubcommand({
  name: "status",
  description: "See where the timer is",
  args: z.object({}),
  async handler(ctx): Promise<Reply> {
    const live = await ctx.api.getLiveFocus();
    // An empty 200 means "nothing running" — never a 404, so this branch is
    // genuinely "no timer" rather than a swallowed error (docs/BOT.md).
    return live
      ? renderFocus(live, undefined, ctx.zone.nowMs(), ctx.zone.timezone)
      : { text: copy.focus.none() };
  },
});

/**
 * Run a versioned mutation, reading the version fresh and conceding gracefully.
 *
 * The read immediately before the write is not belt-and-braces: the version the
 * bot last rendered may be minutes old, and a compare-and-set against a stale
 * number fails every time somebody used their phone in between.
 */
async function mutate(
  ctx: BotCtx,
  apply: (version: number) => Promise<LiveFocusSession>,
  successText: string,
): Promise<Reply> {
  const live = await ctx.api.getLiveFocus();
  if (!live) return { text: copy.focus.none() };

  try {
    return renderFocus(
      await apply(live.version),
      successText,
      ctx.zone.nowMs(),
      ctx.zone.timezone,
    );
  } catch (err) {
    if (!isConflict(err)) throw err;

    const fresh = await ctx.api.getLiveFocus();
    if (!fresh) return { text: copy.focus.none() };
    if (fresh.startedAt !== live.startedAt) {
      return renderFocus(
        fresh,
        copy.focus.raceLost(),
        ctx.zone.nowMs(),
        ctx.zone.timezone,
      );
    }
    try {
      return renderFocus(
        await apply(fresh.version),
        successText,
        ctx.zone.nowMs(),
        ctx.zone.timezone,
      );
    } catch (retryErr) {
      if (!isConflict(retryErr)) throw retryErr;
      // Twice in a row means something else is actively driving this timer.
      // Show the truth; don't keep fighting for it.
      const latest = await ctx.api.getLiveFocus();
      return latest
        ? renderFocus(
            latest,
            copy.focus.raceLost(),
            ctx.zone.nowMs(),
            ctx.zone.timezone,
          )
        : { text: copy.focus.none() };
    }
  }
}

function isConflict(err: unknown): boolean {
  return (
    err instanceof PendiApiError &&
    err.status === 409 &&
    err.code === VERSION_CONFLICT
  );
}

/**
 * Draw the timer.
 *
 * Exported because the focus watcher re-renders the same card when the session
 * changes elsewhere — one renderer, so a bot-edited message and a
 * command-produced one can never disagree about what the timer looks like.
 *
 * `nowMs` defaults to the host clock rather than requiring one, because the
 * watcher redraws on a server tick with no invocation behind it and therefore
 * no `ZoneContext` to ask. Every call from a command passes `ctx.zone.nowMs()`
 * instead: inside a command there IS a person's clock, and reading a second one
 * would mean the card's "Ends" could disagree with the reply that carries it.
 */
export function renderFocus(
  session: LiveFocusSession,
  lead?: string,
  nowMs: number = Date.now(),
  timezone?: string,
): Reply {
  const d = deriveFocusNow(session, nowMs);
  const phaseLabel =
    d.phase === "work"
      ? copy.focus.phaseWork
      : d.phase === "break"
        ? copy.focus.phaseBreak
        : copy.focus.phasePaused;

  const mins = Math.ceil(d.remainingSec / 60);
  const remaining = d.phase === "paused" ? "held" : `${mins} min left`;

  const fields = [
    { label: "Phase", value: phaseLabel },
    { label: "Remaining", value: remaining },
    { label: "Intervals", value: String(d.completedIntervals) },
  ];
  // `deriveFocusNow` reports remaining seconds, not an end time, so the wall
  // clock is computed here rather than read off the row — and rendered in the
  // PERSON's zone. A raw ISO string ("2026-08-11T09:25:00.000Z") is a machine
  // timestamp in a sentence meant for somebody who wants to know when they get
  // a break, and it is in the wrong zone for everyone outside UTC.
  if (d.phase !== "paused") {
    fields.push({
      label: "Ends",
      value: clockAt(
        new Date(nowMs + d.remainingSec * 1000).toISOString(),
        timezone,
      ),
    });
  }

  const lines = [
    lead ?? `${phaseLabel} — ${remaining}`,
    `Intervals so far: ${d.completedIntervals}`,
  ];
  // A long-untouched session gets an offer, never an alarm: it is a question
  // ("still going?"), and nothing is cleaned up behind the person's back.
  if (d.stale) lines.push(copy.focus.stale());

  return {
    text: lines.join("\n"),
    card: { title: phaseLabel, subtitle: remaining, fields },
    actions: controls(d.phase),
  };
}

function controls(phase: "work" | "break" | "paused"): BotButton[] {
  const toggle: BotButton =
    phase === "paused"
      ? {
          label: copy.focus.resumeButton,
          style: "primary",
          action: { kind: "pomodoro.ctl", op: "resume" },
          textFallback: "/focus resume",
        }
      : {
          label: copy.focus.pauseButton,
          style: "secondary",
          action: { kind: "pomodoro.ctl", op: "pause" },
          textFallback: "/focus pause",
        };
  return [
    toggle,
    {
      label: copy.focus.stopButton,
      style: "secondary",
      action: { kind: "pomodoro.ctl", op: "stop" },
      textFallback: "/focus stop",
    },
  ];
}

/** Run one control by name — the button path, sharing every branch above with
 *  the command path so a tap and a typed command cannot diverge. */
export async function runFocusOp(
  ctx: BotCtx,
  op: "start" | "pause" | "resume" | "stop",
): Promise<Reply> {
  switch (op) {
    case "start":
      return start.handler(ctx, {});
    case "pause":
      return pause.handler(ctx, {});
    case "resume":
      return resume.handler(ctx, {});
    case "stop":
      return stop.handler(ctx, {});
  }
}

export const focusCommand: CommandSpec = {
  name: "focus",
  description: "Start, pause, resume and stop your focus timer",
  subcommands: [start, pause, resume, stop, status],
};
