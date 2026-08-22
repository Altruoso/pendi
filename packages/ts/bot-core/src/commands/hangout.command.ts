// `/hangout` — propose a window, let people answer, show the overlap.
//
// **A chat channel is not a Pendi circle, and this command does not pretend
// otherwise** — the decision the rest of the file follows from. Everyone in a
// channel is reachable by the bot, almost none of them have Pendi accounts, and
// the ones who do have not necessarily agreed to share a calendar with each
// other. The circle is Pendi's model for a group who plan some of life
// together, with membership and availability sharing both opt-in
// (PRODUCT.md: "collaboration is opt-in and never the price of entry").
//
// **Deliberately NOT here:** inviting somebody into a circle from chat
// (`inviteToCircle` takes email addresses, and a bot has no honest route from a
// platform handle to somebody's email — the lookup Pendi does expose is
// friendship-gated precisely so a handle cannot become an identity, see
// free.command.ts); creating a circle, which is the app's door. One-to-one
// belongs to `/free`, and a second name for it would give one question two
// answers to drift apart.
//
// **Nothing here sets `audience: "channel"`, deliberately.** A hangout card
// names a circle and counts who is in, so publishing it tells the room who is
// in somebody's private circle — a fact about other people the person running
// the command is not entitled to share on their behalf.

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

/** A week ahead — the same default `/free` settled on. */
const DEFAULT_DAYS = 7;
/** The API computes at most a week of circle windows, so asking for more would
 *  be an argument that quietly does nothing. */
const MAX_DAYS = 7;

/** How long a plan runs when nobody says — the API's own default, restated so
 *  the confirmation can name it before the server has answered. */
const DEFAULT_MINUTES = 90;
const MIN_MINUTES = 15;
const MAX_MINUTES = 720;

/** How many shared windows one message lists. Past this it stops being a
 *  suggestion and becomes a timetable. */
const WINDOW_CAP = 8;

/** One plan a page: two RSVP buttons only belong to a plan when exactly one
 *  plan is in view. */
const PAGE_SIZE = 1;

/** Four digits, matching the reserve `pageCursorBudget` measures against. */
const MAX_PAGE = 9999;

/** The cursor prefix that says "this page belongs to `/hangout list`". Grammar
 *  `hg:<circleId>`, the id taken WHOLE — see `PROJECT_STEPS_CURSOR` in
 *  project.command.ts for what that does and does not guard. */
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
      // An empty answer with nobody else sharing is a different sentence from
      // an empty answer with a busy week. `pendiUserId` is absent on the
      // device-authorisation broker, so the exclusion is exact when we know who
      // we are and generous when we don't — the imprecise case reads as "no
      // overlap", which is true, just less helpful.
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
      // A heading over the windows, which live in `text`. Deliberately not
      // card FIELDS: those are clamped with no overflow path, so eight windows
      // would silently lose some (docs/BOT.md § "The reply model").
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
      // The echo, for the reason `/remind` echoes: a plan filed on the wrong
      // evening is one nobody turns up to. No RSVP buttons — the organiser is
      // already counted in.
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
    // Already read by `resolveCircle`, so handed over rather than fetched again
    // — the button path holds only an id and does the read itself.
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

/** The typed door behind both RSVP buttons — an answer reachable only by
 *  tapping is one that cannot be given on a text-only surface at all. */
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
      // A picker, because only the PLAN is ambiguous: `going` is a required
      // argument, so the payload carries the whole answer — the same one the
      // board's own buttons draw.
      //
      // The typed fallback carries `circle:` even where it was not typed:
      // without it, somebody in two circles retypes a suggestion and lands back
      // on "which circle?", and a line that cannot reproduce the resolution
      // that produced it is a dead end, not a door.
      return {
        text: copy.hangout.rsvpAmbiguous(a.what),
        choices: {
          placeholder: copy.hangout.rsvpPlaceholder(a.going),
          options: hit.items.map(
            (h): BotChoiceOption => ({
              label: elideMiddle(h.title, capLimit(ctx.caps, "labelChars")),
              // What tells two plans of the same name apart, and what somebody
              // needs in order to choose.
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

/** Which circle this is about. The no-circles path lives here because every
 *  subcommand needs it, and it is the first thing somebody new hits. */
async function resolveCircle(
  ctx: BotCtx,
  query: string | undefined,
): Promise<Resolved> {
  const circles = await ctx.api.getCircles();
  if (circles.length === 0)
    return { reply: { text: copy.hangout.noCircles() } };

  if (!query) {
    // One circle needs no naming. Several are NAMED rather than picked between:
    // guessing which group somebody meant is how a plan lands in front of the
    // wrong people.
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

/** One page of a circle's board: one plan, with the answer you have left to
 *  give. The single renderer behind the typed door and the Next button. */
export async function renderHangoutPage(
  ctx: BotCtx,
  circleId: string,
  page: number,
  known?: Circle,
): Promise<Reply> {
  // `known` is the caller's own read where it has one; the button path holds an
  // id and looks the circle up, which is also how it notices the person has
  // left.
  const circle =
    known ?? (await ctx.api.getCircles()).find((c) => c.id === circleId);
  if (!circle) return { text: copy.hangout.notAMember() };

  // **The board is what is STILL AHEAD, ordered the way the APP orders it.**
  // `listByCircle` answers newest-CREATED first with no date filter at all, so
  // paging it raw puts a Tuesday that has already happened on page one and
  // offers "I'm in" for it. The app already archives elapsed one-offs, treats a
  // weekly ritual as permanently upcoming, and sorts rituals before one-offs
  // then soonest-first — borrowed rather than invented, and turning on
  // `ctx.zone.today()`, the person's own day and never the host's.
  const upcoming = (await ctx.api.getHangouts(circleId))
    .filter((h) => !hasElapsed(h, ctx.zone.today()))
    .sort(byWhen);
  if (upcoming.length === 0) {
    return { text: copy.hangout.listEmpty(circle.name) };
  }

  const pageCount = Math.max(1, Math.ceil(upcoming.length / PAGE_SIZE));
  const current = Math.min(Math.max(1, Math.floor(page)), pageCount);
  const hangout = upcoming[(current - 1) * PAGE_SIZE];

  // Counts what it SHOWS: counting the raw list reports history as planned, and
  // a header that disagrees with the pages under it is worse than no header.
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

  // Page controls come out of the same budget, so the verbs are asked for
  // against what is left and a dropped one becomes a line somebody can type.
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

/** Answer one plan. **No re-read first, unlike every delta write here**, and
 *  the difference is the point: an RSVP is IDEMPOTENT — setting "going" twice
 *  leaves one row, where logging twenty-five minutes twice leaves fifty — so
 *  the write is safe on a button that outlived its message. */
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

/** The answers still worth offering — never the one already given, which would
 *  be a card asking a question it has the answer to. Changing your mind stays
 *  possible in both directions. */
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
      // Counted against the CIRCLE, not the RSVP rows: a member added after
      // the plan was made has no row yet, so "3 of 3 in" on a circle of five
      // quietly reports a smaller group than the one being invited.
      value: copy.hangout.rsvpCounts(going, circle.members.length),
    },
  ];
  return {
    title: h.title,
    fields,
    // Said out loud rather than inferred: `text` is the heading over the
    // circle's board, and folding it in would caption one plan with it.
    role: "entry",
  };
}

/** Has this plan's night already gone? Only a ONE-OFF can answer yes; a weekly
 *  ritual recurs and is always ahead of you. Nothing is deleted — the row stays
 *  and simply stops being offered. `today` is the person's own day. */
function hasElapsed(h: Hangout, today: string): boolean {
  return h.recurrence.kind === "once" && h.recurrence.date < today;
}

/** The date a one-off falls on; empty for a ritual, which sorts ahead of all of
 *  them anyway. */
function onceDate(h: Hangout): string {
  return h.recurrence.kind === "once" ? h.recurrence.date : "";
}

/** Rituals first, then one-offs soonest-first — the app's own order, so the
 *  same circle reads the same way in both places. Total and deterministic. */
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

/** Which refusal, in words. Shared with `/remind` through copy.ts, so the two
 *  commands say the same thing about the same input. */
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

/** Resolve one `hg:` cursor back into a circle id, taken WHOLE
 *  ({@link HANGOUT_LIST_CURSOR}). Empty is the one rejection. */
export function parseHangoutCursor(rest: string): string | null {
  return rest.trim() === "" ? null : rest;
}

/** The cursor a page button carries. Exported so a test measures what this
 *  produces rather than re-spelling the format. */
export function cursorFor(circleId: string): string {
  return `${HANGOUT_LIST_CURSOR}:${circleId}`;
}

export const hangoutCommand: CommandSpec = {
  name: "hangout",
  description: "Plan something with a circle, and see when you're all free",
  subcommands: [whenSub, plan, list, rsvp],
  defaultSubcommand: "when",
};
