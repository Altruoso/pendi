// `/hangout` — propose a window, let people answer, show the overlap.
//
// ── The scope, and why it stops where it does ───────────────────────────────
//
// **A guild channel is not a Pendi circle, and this command does not pretend
// otherwise.** That is the single decision the rest of the file follows from.
// Everyone in a Discord channel is reachable by the bot; almost none of them
// have Pendi accounts, and the ones who do have not necessarily agreed to share
// a calendar with each other. Pendi's model for "a group who plan some of life
// together" is the circle, with membership and per-person availability sharing
// both opt-in — PRODUCT.md's "collaboration is opt-in and never the price of
// entry". So this command works off circles, and says so warmly the moment
// somebody has none, rather than silently answering about an empty group.
//
// What that buys is a real group flow rather than a sketch of one:
// `createHangout` writes an RSVP row for every circle member and `respondHangout`
// lands a "going" on that person's calendar. Propose → answer → overlap is the
// API that already exists, so v1 is the whole loop rather than a corner of it.
//
// **What is deliberately NOT here.** Inviting a Discord user into a circle from
// chat: `inviteToCircle` takes email addresses, and a bot has no honest route
// from a platform handle to somebody's email — the lookup Pendi does expose is
// friendship-gated precisely so a handle cannot be turned into an identity (see
// free.command.ts). Creating a circle: that is the app's door, the way trackers
// and projects are. Both would be this command guessing at consent it does not
// have.
//
// One-to-one belongs to `/free`, which already answers "when are you and this
// person both free" for a friend. Duplicating it here under a second name would
// give the same question two answers to drift apart.
//
// ── Everything stays private ────────────────────────────────────────────────
//
// No reply here sets `audience: "channel"`, and that is deliberate rather than
// an omission. A hangout card names a circle and counts who is in — publishing
// that to a room would tell everyone present who is in somebody's private
// circle, which is a fact about other people that the person running the
// command is not entitled to share on their behalf. The RSVP buttons would not
// work for most of the room in any case: only circle members have a row to
// answer with.

import { z } from "zod";
import { PendiApiError } from "@pendi/client";
import type { Circle, CircleAvailability, Hangout } from "@pendi/types";
import { arg } from "../args";
import { copy } from "../copy";
import { matchByName } from "../match";
import { elideMiddle, subjectLabel } from "./labels";
import { defineSubcommand } from "../spec";
import type { CommandSpec } from "../spec";
import { PAGE_CONTROL_SLOTS, buttonBudget, capLimit } from "../replies";
import type {
  BotButton,
  BotCard,
  BotCardField,
  BotChoiceOption,
  Reply,
  ReplyCapabilities,
} from "../replies";
import type { BotCtx } from "../ctx";
import { clockOf, nowFrom, parseWhen, type WhenRefusal } from "./when";

/** A week ahead — far enough to plan something, near enough that the answer
 *  still means anything. The same default `/free` settled on. */
const DEFAULT_DAYS = 7;
/** The API computes at most a week of circle windows, so asking for more would
 *  be an argument that quietly does nothing. */
const MAX_DAYS = 7;

/** How long a plan runs when nobody says. The API's own default, restated here
 *  so the confirmation can name it before the server has answered. */
const DEFAULT_MINUTES = 90;
const MIN_MINUTES = 15;
const MAX_MINUTES = 720;

/** How many shared windows one message lists. Past this it stops being a
 *  suggestion and becomes a timetable. */
const WINDOW_CAP = 8;

/** One plan a page — the carousel shape, for the carousel's reason: two RSVP
 *  buttons only belong to a plan when exactly one plan is in view. */
const PAGE_SIZE = 1;

/** Four digits, matching the reserve `pageCursorBudget` measures against. */
const MAX_PAGE = 9999;

/**
 * The cursor prefix that says "this page belongs to `/hangout list`".
 *
 * Grammar: `hg:<circleId>`, and the id is taken WHOLE rather than split again —
 * see {@link PROJECT_STEPS_CURSOR} in project.command.ts for what that does and
 * does not guard. In short: ids reaching this package are bare keys with no
 * table prefix, so there is no colon in one today; taking the tail whole is the
 * property that keeps it true if that ever changes.
 */
export const HANGOUT_LIST_CURSOR = "hg";

const whenArgs = z.object({
  circle: arg
    .string({ desc: "Which circle — part of the name is enough", max: 80 })
    .optional(),
  days: arg
    .integer({
      desc: `How many days ahead (default ${DEFAULT_DAYS})`,
      min: 1,
      max: MAX_DAYS,
    })
    .optional(),
});

const whenSub = defineSubcommand({
  name: "when",
  description: "See when a circle of yours is free together",
  args: whenArgs,
  async handler(ctx, a): Promise<Reply> {
    const found = await resolveCircle(ctx, a.circle);
    if ("reply" in found) return found.reply;
    const circle = found.circle;
    const days = a.days ?? DEFAULT_DAYS;

    if (circle.members.length < 2) {
      return { text: copy.hangout.aloneInCircle(circle.name) };
    }

    let availability: CircleAvailability;
    try {
      availability = await ctx.api.getCircleAvailability(circle.id, days);
    } catch (err) {
      // Left the circle between listing it and asking about it.
      if (err instanceof PendiApiError && err.status === 403) {
        return { text: copy.hangout.notAMember() };
      }
      throw err;
    }

    if (availability.windows.length === 0) {
      // Windows need two contributors: the person asking, plus anybody who
      // shares. So an empty answer with nobody else sharing is a different
      // sentence from an empty answer with a busy week.
      //
      // `pendiUserId` is absent on the device-authorisation broker (a device
      // grant has no link row behind it), so the exclusion below is exact when
      // we know who we are and generous when we don't. The imprecise case —
      // exactly one sharer, who is the asker — reads as "no overlap" instead of
      // "nobody's sharing", which is true, just less helpful.
      const me = ctx.link.linked ? ctx.link.pendiUserId : undefined;
      const others = availability.members.filter(
        (m) => m.shares && m.userId !== me,
      );
      return {
        text:
          others.length === 0
            ? copy.hangout.nobodySharing(circle.name)
            : copy.hangout.noWindows(circle.name, days),
      };
    }

    const shown = availability.windows.slice(0, WINDOW_CAP);
    const lines = [copy.hangout.windowsHeader(circle.name, days)];
    for (const w of shown) {
      lines.push(
        copy.hangout.windowLine(
          copy.when.shortDay(w.date),
          w.start,
          w.end,
          w.userIds.length,
          availability.members.length,
        ),
      );
    }

    return {
      text: lines.join("\n"),
      // A heading over the windows, which live in `text`. Deliberately not card
      // FIELDS: `degrade` clamps rows to `cardFields` with no overflow path, so
      // eight windows would lose some on a platform reporting fewer. Cards chain
      // into follow-ups; fields simply stop. (The rule in full is in
      // playlist.command.ts.)
      card: { title: copy.hangout.windowCard(circle.name, days) },
    };
  },
});

const planArgs = z.object({
  what: arg.string({ desc: "What you're planning", min: 1, max: 120 }),
  when: arg.string({
    desc: 'When — "friday 19:00", "tomorrow 8pm", "20 aug 18:30"',
    min: 1,
    max: 60,
  }),
  circle: arg
    .string({ desc: "Which circle — part of the name is enough", max: 80 })
    .optional(),
  minutes: arg
    .integer({
      desc: `How long, in minutes (default ${DEFAULT_MINUTES})`,
      min: MIN_MINUTES,
      max: MAX_MINUTES,
    })
    .optional(),
});

const plan = defineSubcommand({
  name: "plan",
  description: "Put something on a circle's board for people to answer",
  args: planArgs,
  async handler(ctx, a): Promise<Reply> {
    const when = parseWhen(a.when, nowFrom(ctx.zone));
    if (!when.ok) return { text: refusal(when.reason, a.when) };

    const found = await resolveCircle(ctx, a.circle);
    if ("reply" in found) return found.reply;

    let hangout: Hangout;
    try {
      hangout = await ctx.api.createHangout(found.circle.id, {
        title: a.what,
        // The clock in the person's OWN zone — which is what `startLocal`
        // means, and why the parser resolves there rather than in UTC.
        startLocal: clockOf(when.minutes),
        durationMin: a.minutes ?? DEFAULT_MINUTES,
        recurrence: { kind: "once", date: when.date },
      });
    } catch (err) {
      if (err instanceof PendiApiError && err.status === 403) {
        return { text: copy.hangout.notAMember() };
      }
      throw err;
    }

    return {
      // The echo, for the reason /remind echoes: a plan filed on the wrong
      // evening is one nobody turns up to, and this is the moment somebody is
      // still looking. No RSVP buttons — the organiser is already counted in,
      // so the only answer left to offer them is one they did not come here to
      // give.
      text: copy.hangout.planned(
        hangout.title,
        copy.when.moment(when.date, when.minutes),
      ),
      card: hangoutCard(hangout, found.circle),
    };
  },
});

const listArgs = z.object({
  circle: arg
    .string({ desc: "Which circle — part of the name is enough", max: 80 })
    .optional(),
  page: arg
    .integer({ desc: "Which one (default 1)", min: 1, max: MAX_PAGE })
    .optional(),
});

const list = defineSubcommand({
  name: "list",
  description: "See what's planned in a circle, and say if you're in",
  args: listArgs,
  async handler(ctx, a): Promise<Reply> {
    const found = await resolveCircle(ctx, a.circle);
    if ("reply" in found) return found.reply;
    // Already read by `resolveCircle`, so it is handed over rather than fetched
    // again — the button path has only an id and does the read itself.
    return renderHangoutPage(ctx, found.circle.id, a.page ?? 1, found.circle);
  },
});

const rsvpArgs = z.object({
  what: arg.string({
    desc: "Which plan — part of the name is enough",
    min: 1,
    max: 120,
  }),
  going: arg.boolean({ desc: "Are you in?" }),
  circle: arg
    .string({ desc: "Which circle — part of the name is enough", max: 80 })
    .optional(),
});

/**
 * The typed door behind both RSVP buttons.
 *
 * Required for the reason every button in this package has one: a text-only
 * surface has no buttons, so an answer reachable only by tapping is an answer
 * that cannot be given there at all.
 */
const rsvp = defineSubcommand({
  name: "rsvp",
  description: "Say whether you're in for something planned",
  args: rsvpArgs,
  async handler(ctx, a): Promise<Reply> {
    const found = await resolveCircle(ctx, a.circle);
    if ("reply" in found) return found.reply;

    const hangouts = await ctx.api.getHangouts(found.circle.id);
    if (hangouts.length === 0) {
      return { text: copy.hangout.listEmpty(found.circle.name) };
    }
    const hit = matchByName(hangouts, a.what, (h) => h.title);
    if (hit.kind === "one") return respond(ctx, hit.item.id, a.going);
    if (hit.kind === "many") {
      // A picker, because only the PLAN is ambiguous — the answer is not.
      //
      // This branch used to say "the answer has two values, so a menu could
      // only ever offer half of it". That was never true here: `going` is a
      // required argument, so the person has already given the second value,
      // and `{ kind: "hangout.rsvp", hangoutId, going }` carries the whole
      // thing — the identical payload the board's own "I'm in" / "Can't make
      // it" buttons draw. Circle resolved, verb known, one field ambiguous is
      // exactly the shape a select settles in one tap.
      //
      // The typed fallback still carries `circle:` even where it was not typed.
      // Without it, somebody in two or more circles retypes a suggestion and
      // lands back on "which circle?" — a line that cannot reproduce the
      // resolution that produced it is a dead end, not a door.
      return {
        text: copy.hangout.rsvpAmbiguous(a.what),
        choices: {
          placeholder: copy.hangout.rsvpPlaceholder(a.going),
          options: hit.items.map(
            (h): BotChoiceOption => ({
              label: elideMiddle(h.title, capLimit(ctx.caps, "labelChars")),
              // When it happens — the thing that tells two plans of the same
              // name apart, and the thing somebody needs in order to choose.
              description: whenWords(h),
              action: {
                kind: "hangout.rsvp",
                hangoutId: h.id,
                going: a.going,
              },
              textFallback: `/hangout rsvp what:${h.title} circle:${found.circle.name} going:${a.going}`,
            }),
          ),
        },
      };
    }
    return { text: copy.hangout.gone() };
  },
});

/** A resolved circle, or the reply that explains why there isn't one. */
type Resolved = { circle: Circle } | { reply: Reply };

/**
 * Which circle this is about.
 *
 * The warm-invitation path lives here, because every subcommand needs it and
 * "you have no circles" is the FIRST thing a Discord user hits — the bot is an
 * entryway, and somebody meeting it here should meet a door rather than an
 * empty list.
 */
async function resolveCircle(
  ctx: BotCtx,
  query: string | undefined,
): Promise<Resolved> {
  const circles = await ctx.api.getCircles();
  if (circles.length === 0)
    return { reply: { text: copy.hangout.noCircles() } };

  if (!query) {
    // One circle needs no naming. Several do — and the answer names them rather
    // than picking, because guessing which group somebody meant is how a plan
    // lands in front of the wrong people.
    if (circles.length === 1) return { circle: circles[0] };
    return {
      reply: { text: copy.hangout.pickCircle(circles.map((c) => c.name)) },
    };
  }

  const hit = matchByName(circles, query, (c) => c.name);
  if (hit.kind === "one") return { circle: hit.item };
  if (hit.kind === "many") {
    return {
      reply: { text: copy.hangout.pickCircle(hit.items.map((c) => c.name)) },
    };
  }
  return { reply: { text: copy.hangout.circleNotFound(query) } };
}

/**
 * One page of a circle's board: one plan, with the answer you have left to give.
 *
 * The single renderer behind the typed `/hangout list … page:2` and the Next
 * button, so a plan reached by tapping and one reached by typing are the same
 * page.
 */
export async function renderHangoutPage(
  ctx: BotCtx,
  circleId: string,
  page: number,
  known?: Circle,
): Promise<Reply> {
  // `known` is the caller's own read, where it has one. The button path holds
  // an id and nothing else, so it looks the circle up — which is also how it
  // notices the person has left.
  const circle =
    known ?? (await ctx.api.getCircles()).find((c) => c.id === circleId);
  // Left the circle since the button was drawn — which is a real thing that
  // happens between a message and a tap, not an error to dress up.
  if (!circle) return { text: copy.hangout.notAMember() };

  // The board is what is STILL AHEAD, ordered the way the app orders it.
  //
  // `listByCircle` answers newest-CREATED first with no date filter at all, so
  // paging it raw put a Tuesday that has already happened on page one and
  // offered "I'm in" for it. The app owns this rule already — it archives
  // elapsed one-offs, treats a weekly ritual as permanently upcoming, and sorts
  // rituals before one-offs then soonest-first — and BOT.md's own opening says
  // the bot is not a second source of truth. So the rule is borrowed rather
  // than invented, and the day it turns on is `ctx.zone.today()`, the person's
  // own, never the host's.
  const upcoming = (await ctx.api.getHangouts(circleId))
    .filter((h) => !hasElapsed(h, ctx.zone.today()))
    .sort(byWhen);
  if (upcoming.length === 0) {
    return { text: copy.hangout.listEmpty(circle.name) };
  }

  const pageCount = Math.max(1, Math.ceil(upcoming.length / PAGE_SIZE));
  const current = Math.min(Math.max(1, Math.floor(page)), pageCount);
  const hangout = upcoming[(current - 1) * PAGE_SIZE];

  // Counts what it SHOWS. Counting the raw list would report history as
  // planned, and a header that disagrees with the pages under it is worse than
  // no header.
  const lines = [copy.hangout.listHeader(circle.name, upcoming.length)];

  const paging =
    pageCount > 1
      ? {
          page: current,
          pageCount,
          cursor: cursorFor(circleId),
          textFallback: `/hangout list circle:${circle.name} page:${
            current < pageCount ? current + 1 : current - 1
          }`,
        }
      : undefined;

  // The same arithmetic the playlist carousel does: page controls come out of
  // the same budget, so the verbs are asked for against what is left, and a
  // dropped one becomes a line somebody can type.
  const budget = Math.max(
    0,
    buttonBudget(ctx.caps) - (paging ? PAGE_CONTROL_SLOTS : 0),
  );
  const verbs = rsvpButtons(hangout, circle.name, ctx.caps);
  for (const v of verbs.slice(budget)) lines.push(v.textFallback);

  return {
    text: lines.join("\n"),
    card: hangoutCard(hangout, circle),
    ...(budget > 0 && verbs.length > 0
      ? { actions: verbs.slice(0, budget) }
      : {}),
    ...(paging ? { paging } : {}),
  };
}

/**
 * Answer one plan.
 *
 * No re-read first, unlike every delta write in this package — and the
 * difference is the point. An RSVP is idempotent: setting "going" twice leaves
 * one row saying going, where logging twenty-five minutes twice leaves fifty. So
 * the write itself is safe on a button that outlived its message, and the only
 * stale case worth handling is the plan having been deleted, which the server
 * answers with a 404.
 */
export async function respond(
  ctx: BotCtx,
  hangoutId: string,
  going: boolean,
): Promise<Reply> {
  try {
    const updated = await ctx.api.respondHangout(
      hangoutId,
      going ? "going" : "declined",
    );
    return {
      text: going
        ? copy.hangout.going(updated.title)
        : copy.hangout.declined(updated.title),
    };
  } catch (err) {
    if (err instanceof PendiApiError && err.status === 404) {
      return { text: copy.hangout.gone() };
    }
    if (err instanceof PendiApiError && err.status === 403) {
      return { text: copy.hangout.notAMember() };
    }
    throw err;
  }
}

/**
 * The answers still worth offering.
 *
 * Never the one already given: somebody who is down as going does not need an
 * "I'm in" button, and drawing it would make a card ask a question it already
 * has the answer to. Changing your mind stays possible in both directions,
 * because plans change and a bot that made "declined" final would be enforcing
 * something nobody asked it to.
 */
function rsvpButtons(
  h: Hangout,
  circleName: string,
  caps: ReplyCapabilities,
): BotButton[] {
  const label = capLimit(caps, "labelChars");
  const out: BotButton[] = [];
  if (h.myRsvp !== "going") {
    out.push({
      label: subjectLabel(copy.hangout.goingButton, h.title, label),
      style: "primary",
      action: { kind: "hangout.rsvp", hangoutId: h.id, going: true },
      textFallback: `/hangout rsvp what:${h.title} circle:${circleName} going:true`,
    });
  }
  if (h.myRsvp !== "declined") {
    out.push({
      label: subjectLabel(copy.hangout.declineButton, h.title, label),
      style: "secondary",
      action: { kind: "hangout.rsvp", hangoutId: h.id, going: false },
      textFallback: `/hangout rsvp what:${h.title} circle:${circleName} going:false`,
    });
  }
  return out;
}

/** One plan as a card. */
function hangoutCard(h: Hangout, circle: Circle): BotCard {
  const going = h.rsvps.filter((r) => r.status === "going").length;
  const fields: BotCardField[] = [
    { label: copy.hangout.whenLabel, value: whenWords(h) },
    {
      label: copy.hangout.lengthLabel,
      value: copy.hangout.length(h.durationMin),
    },
    {
      label: copy.hangout.rsvpLabel,
      // Counted against the CIRCLE, not against the RSVP rows: a member added
      // after the plan was made has no row yet, and "3 of 3 in" on a circle of
      // five would be the card quietly reporting a smaller group than the one
      // being invited.
      value: copy.hangout.rsvpCounts(going, circle.members.length),
    },
  ];
  return {
    title: h.title,
    fields,
    // A row of a list, said out loud rather than inferred: `text` is the heading
    // over the circle's board, and folding it into the card would caption one
    // plan with the whole board's name and count.
    role: "entry",
  };
}

/**
 * Has this plan's night already gone?
 *
 * Purely date-derived, and only a one-off can answer yes: a weekly ritual
 * recurs, so it is always ahead of you. Nothing is deleted by this — the row
 * stays exactly where it is and simply stops being offered as something to
 * turn up to. `today` is the person's own day.
 */
function hasElapsed(h: Hangout, today: string): boolean {
  return h.recurrence.kind === "once" && h.recurrence.date < today;
}

/** The date a one-off falls on; empty for a ritual, which sorts ahead of all of
 *  them anyway. */
function onceDate(h: Hangout): string {
  return h.recurrence.kind === "once" ? h.recurrence.date : "";
}

/** Rituals first, then one-offs soonest-first — the app's own order, so the
 *  same circle reads the same way in both places. Total and deterministic, so
 *  page two holds the same plan on two consecutive reads. */
function byWhen(a: Hangout, b: Hangout): number {
  const aWeekly = a.recurrence.kind === "weekly";
  const bWeekly = b.recurrence.kind === "weekly";
  if (aWeekly !== bWeekly) return aWeekly ? -1 : 1;
  const d = onceDate(a).localeCompare(onceDate(b));
  // Two rituals, or two plans on one night: fall back to the title so the order
  // cannot wobble between reads.
  return d !== 0 ? d : a.title.localeCompare(b.title);
}

/** When a plan happens, in words — one-off or repeating. */
function whenWords(h: Hangout): string {
  return h.recurrence.kind === "once"
    ? copy.hangout.onceWhen(copy.when.shortDay(h.recurrence.date), h.startLocal)
    : copy.hangout.weeklyWhen(
        copy.when.weekdays(h.recurrence.days),
        h.startLocal,
      );
}

/** Which refusal, in words. Shared with `/remind` through copy.ts rather than
 *  through a helper, so the two commands say the same thing about the same
 *  input — see when.ts for why there are four of them. */
function refusal(reason: WhenRefusal, input: string): string {
  switch (reason) {
    case "ambiguous-date":
      return copy.when.ambiguousDate();
    case "past":
      return copy.when.past();
    case "too-far":
      return copy.when.tooFar();
    case "unclear":
      return copy.when.unclear(input);
  }
}

/**
 * Resolve one `hg:` cursor back into a circle id.
 *
 * Taken whole — see {@link HANGOUT_LIST_CURSOR}. Empty is the one rejection,
 * and the caller turns null into "that button is from an older Pendi".
 */
export function parseHangoutCursor(rest: string): string | null {
  return rest.trim() === "" ? null : rest;
}

/** The cursor a page button carries. Exported so a test can measure it against
 *  the budget rather than re-spelling the format. */
export function cursorFor(circleId: string): string {
  return `${HANGOUT_LIST_CURSOR}:${circleId}`;
}

export const hangoutCommand: CommandSpec = {
  name: "hangout",
  description: "Plan something with a circle, and see when you're all free",
  subcommands: [whenSub, plan, list, rsvp],
  defaultSubcommand: "when",
};
