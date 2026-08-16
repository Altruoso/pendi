// `/compare` — the things you and somebody else are following at the same time.
//
// ── Why ONE command covers two entities ─────────────────────────────────────
//
// There are two of these in the API and they are genuinely different shapes: a
// TRACKER comparison is a named metric several people each bind their own
// tracker to, and a MEDIA comparison is one catalog title several people each
// bind their own playlist row to. Different tables, different endpoints,
// different readings.
//
// To a person they are one thing, and the product says so: COMPARISONS.md and
// WATCHING-TOGETHER.md both describe their subject as something followed "side
// by side", and the second document opens by telling you to read the first
// because the consent model is not a parallel copy — it IS the same model,
// imported. Two commands would make somebody remember which of their own
// arrangements was which before they could look at either, which is a fact
// about our tables leaking into their vocabulary.
//
// So the shelf holds both, each row says which it is under its own product
// name, and `open` reads whichever one it resolved. The two READINGS stay
// completely separate below — a metric is days and a title is a position, and
// nothing in this file has a template that takes both.
//
// ── Nobody is ranked, and it is the shape that enforces it ──────────────────
//
// This is the strongest rule in both documents and the media half is where it
// is easiest to break, because the subject is identical by construction and
// `furthest` sorts cleanly. Three things make the refusal structural here
// rather than a matter of care:
//
//  - **Members are drawn in the server's own order**, which is `joinedAt`, and
//    nothing in this file sorts anybody. `progress` and `series` are joined to
//    `members` ON `userId` through a Map, never by index — the two arrays have
//    different tiebreakers and different caps, so an index zip prints one
//    person's name over another person's numbers.
//  - **Every line-builder in copy.ts is handed ONE person's numbers**, so there
//    is no template that could express a relation between two of them. There is
//    no string for "ahead", "behind", "first" or a place number, because there
//    is no function that could be given the arguments to fill one.
//  - **`aboveAxis` and the band are read by nothing here.** They are chart
//    geometry — a clamp and an axis top — and the only thing a text surface
//    could do with either is characterise somebody. A member logging less than
//    everyone else gets a smaller number, which is the whole of what the data
//    says, and no badge.
//
// ── The spoiler rule lives in spoiler.ts, and the card never asks ───────────
//
// A member's position past the viewer's own is revealed on ask, not at rest.
// `/compare open` therefore draws lids and offers one deliberate tap;
// `/compare card` NEVER does, whatever the person asks for, because a picture is
// a thing that gets published and a revealed one puts somebody else's number in
// front of readers who never asked at all.
//
// ── What this command deliberately does not do ──────────────────────────────
//
// **Answering an invitation.** Joining decides which of your own records you are
// offering and whether you are taking part or only reading — a form, and one the
// app already draws properly. The one branch a bot could honestly do in a single
// tap is accepting as a WATCHER, which is exactly the branch that shares nothing
// of yours; offering only that would steer people toward it, which is a nudge
// nobody asked for. **Creating one, inviting, renaming, retargeting the shared
// goal.** All the app's doors, the way trackers and projects are.

import { z } from "zod";
import { PendiApiError } from "@pendi/client";
import type {
  ComparisonMember,
  ComparisonMemberSeries,
  MediaComparison,
  MediaComparisonMember,
  TrackedMedia,
} from "@pendi/types";
import { isComparisonWatcher } from "@pendi/types";
import { arg } from "../args";
import { CARD_KINDS, mintCard } from "../cards";
import type {
  MintedCard,
  WatchingCardPerson,
  WatchingCardSpec,
} from "../cards";
import { copy } from "../copy";
import { matchByName } from "../match";
import { capLimit } from "../replies";
import type { BotChoiceOption, Reply } from "../replies";
import { defineSubcommand } from "../spec";
import type { CommandSpec } from "../spec";
import { addDays, offsetMinutesFor } from "../time";
import type { BotCtx } from "../ctx";
import { elideMiddle } from "./labels";
import {
  anyCovered,
  gatePositions,
  type GatedPosition,
  type Viewer,
} from "./spoiler";

/**
 * How much of a metric's history one reading covers.
 *
 * Fourteen days, which is `TODAY_WINDOW_DAYS` in app-core's own
 * `comparison-view.ts` — the window the web's Today rows are computed over. The
 * number is restated rather than imported (this package does not depend on a
 * Svelte one), and it is restated on purpose: a bot reporting a fortnight while
 * the app reports a fortnight means one answer, and a bot picking its own window
 * would mean two readings of one comparison that never quite agree.
 */
const WINDOW_DAYS = 14;

/** How many rows one shelf message shows before deferring to the app. The same
 *  ceiling `/project list` holds itself to. */
const LIST_CAP = 10;

/**
 * The cursor prefix that says "this page belongs to `/compare open`".
 *
 * Grammar: `cp:<tc|mc>:<id>`, and the id is taken WHOLE after the second colon.
 * The middle segment is not decoration: there are two id spaces behind this
 * command and `meta::id` collisions between two tables are free, so a cursor
 * that named only an id would be a lookup that could answer from the wrong
 * table. Six characters plus a bare key, comfortably inside the 47 a caller with
 * no platform in hand gets from `pageCursorBudget`.
 */
export const COMPARE_CURSOR = "cp";

/** Which of the two entities a shelf row, a cursor or a resolution refers to.
 *  `tc`/`mc` rather than a boolean, because a third arrangement is a value and
 *  a boolean would have to become one anyway. */
export type CompareKind = "tc" | "mc";

/** One thing on the shelf, with both entities flattened to what a row needs. */
interface Entry {
  kind: CompareKind;
  id: string;
  /** The metric's name, or the title. What somebody types to reach it. */
  subject: string;
  /** First names of everyone else who is in. */
  others: string[];
  /** Waiting on the viewer's answer. */
  waiting: boolean;
}

const listArgs = z.object({});

const list = defineSubcommand({
  name: "list",
  description: "See what you're following side by side with people",
  args: listArgs,
  async handler(ctx): Promise<Reply> {
    const entries = await shelf(ctx);
    if (entries.length === 0) return { text: copy.compare.listEmpty() };

    const shown = entries.slice(0, LIST_CAP);
    const lines = [
      copy.compare.listHeader(entries.length),
      ...shown.map((e) =>
        copy.compare.listLine(
          e.subject,
          copy.compare.withWhom(e.others),
          e.waiting,
        ),
      ),
    ];

    return {
      text: lines.join("\n"),
      choices: {
        placeholder: copy.compare.pickPlaceholder,
        options: shown.slice(0, capLimit(ctx.caps, "choiceOptions")).map(
          (e): BotChoiceOption => ({
            label: elideMiddle(e.subject, capLimit(ctx.caps, "labelChars")),
            description: copy.compare.rowKind(
              e.kind === "mc",
              copy.compare.withWhom(e.others),
            ),
            // Page one of this comparison's own view. The same reading
            // `/project list`'s rows ask for, and for its reason: the row wants
            // a renderer that already exists, and a second action kind saying
            // so would put two ways to reach one page in the vocabulary.
            action: {
              kind: "page.turn",
              cursor: cursorFor(e.kind, e.id),
              page: 1,
            },
            textFallback: `/compare open what:${e.subject}`,
          }),
        ),
      },
    };
  },
});

const openArgs = z.object({
  what: arg.string({
    desc: "Which one — part of the name is enough",
    min: 1,
    max: 120,
  }),
  reveal: arg
    .boolean({
      desc: "Show positions past your own — for a title you're following",
    })
    .optional(),
});

const open = defineSubcommand({
  name: "open",
  description: "See where everyone is on one of them",
  args: openArgs,
  async handler(ctx, a): Promise<Reply> {
    const found = await resolve(ctx, a.what);
    if ("reply" in found) return found.reply;
    return renderComparison(ctx, found.entry, a.reveal === true);
  },
});

const cardArgs = z.object({
  what: arg.string({
    desc: "Which title — part of the name is enough",
    min: 1,
    max: 120,
  }),
});

const card = defineSubcommand({
  name: "card",
  // Says what lands and what it costs, in the one place a person reads before
  // they run it — a slash command's own argument hint is genuinely BEFORE, in a
  // way a line in the answer can never be.
  description: "Draw where everyone's got to — this chat keeps its own copy",
  args: cardArgs,
  async handler(ctx, a): Promise<Reply> {
    const found = await resolve(ctx, a.what);
    if ("reply" in found) return found.reply;
    const entry = found.entry;
    // A shared metric has no card kind yet. Naming the door that DOES work is
    // more use than an apology for one that doesn't exist.
    if (entry.kind === "tc") {
      return { text: copy.compare.noMetricCard(entry.subject) };
    }
    if (entry.waiting) return answerInApp(ctx, entry.subject);
    return renderWatchingCard(ctx, entry.id);
  },
});

/** A resolved shelf entry, or the reply that explains why there isn't one. */
type Resolved = { entry: Entry } | { reply: Reply };

/** Both lists, flattened into rows. Read in parallel: neither is optional, and a
 *  shelf missing half of itself would send somebody looking for something they
 *  can see in the app. */
async function shelf(ctx: BotCtx): Promise<Entry[]> {
  const [metrics, titles] = await Promise.all([
    ctx.api.listTrackerComparisons(),
    ctx.api.listMediaComparisons(),
  ]);
  const me = ctx.link.linked ? ctx.link.pendiUserId : undefined;
  // Grouped rather than interleaved, each group in the server's own order. Any
  // merge rule would be an ordering this file invented over two things it has no
  // shared key for, and "newest first" across two tables is a ranking of a sort
  // — of arrangements rather than people, but still a claim nobody asked for.
  return [
    ...metrics.map((c) => entryOf("tc", c.id, c.name, c.members, me)),
    ...titles.map((c) => entryOf("mc", c.id, c.title, c.members, me)),
  ];
}

/** One row, from whichever entity produced it. The member shapes differ in the
 *  fields this file does not read, and agree exactly in the ones it does. */
function entryOf(
  kind: CompareKind,
  id: string,
  subject: string,
  members: readonly (ComparisonMember | MediaComparisonMember)[],
  me: string | undefined,
): Entry {
  return {
    kind,
    id,
    subject,
    // Named from the ACCEPTED members and never from `owner`: that field is the
    // historical creator, identical for everybody, and can credit somebody who
    // left long ago.
    others: members
      .filter((m) => m.status === "accepted" && m.user.id !== me)
      .map((m) => firstName(m.user.name)),
    waiting:
      !!me && members.some((m) => m.user.id === me && m.status === "pending"),
  };
}

/** Find one by name across both kinds, or say what to do instead. */
async function resolve(ctx: BotCtx, query: string): Promise<Resolved> {
  const entries = await shelf(ctx);
  if (entries.length === 0)
    return { reply: { text: copy.compare.listEmpty() } };

  const hit = matchByName(entries, query, (e) => e.subject);
  if (hit.kind === "one") return { entry: hit.item };
  if (hit.kind === "many") {
    return {
      reply: {
        text: copy.compare.ambiguous(query),
        choices: {
          placeholder: copy.compare.pickPlaceholder,
          options: hit.items.slice(0, capLimit(ctx.caps, "choiceOptions")).map(
            (e): BotChoiceOption => ({
              label: elideMiddle(e.subject, capLimit(ctx.caps, "labelChars")),
              description: copy.compare.rowKind(
                e.kind === "mc",
                copy.compare.withWhom(e.others),
              ),
              action: {
                kind: "page.turn",
                cursor: cursorFor(e.kind, e.id),
                page: 1,
              },
              textFallback: `/compare open what:${e.subject}`,
            }),
          ),
        },
      },
    };
  }
  return { reply: { text: copy.compare.notFound(query) } };
}

/**
 * One comparison, read.
 *
 * The single renderer behind three doors — the typed `/compare open`, the shelf
 * select's row, and the reveal button — so a comparison reached by tapping and
 * one reached by typing are the same reading.
 *
 * Module-private, because it takes a resolved {@link Entry} and only this file
 * can produce one. {@link renderById} is the door for everything holding an id.
 */
async function renderComparison(
  ctx: BotCtx,
  entry: Entry,
  revealed: boolean,
): Promise<Reply> {
  // An invitation is not read before it is answered. The server would very
  // likely refuse anyway, but the reason to stop here is the one that does not
  // depend on that: somebody's daily numbers are a thing the receiver says yes
  // to, and reading them first would be taking the answer as given.
  if (entry.waiting) return answerInApp(ctx, entry.subject);
  return entry.kind === "tc"
    ? renderMetric(ctx, entry.id)
    : renderTitle(ctx, entry.id, revealed);
}

/**
 * Whether this is genuinely a comparison of one.
 *
 * **Counts every member, not the accepted ones**, and the difference is a state
 * both comparison docs name specifically: a comparison is BORN with one accepted
 * creator and one pending invitee. Counting acceptances calls that "alone", so
 * the reply printed `• Sam — not in yet` and then `Nobody else is in yet.`
 * directly under it — the same fact twice, the summary contradicting the row
 * above it and calling a named person nobody.
 *
 * Somebody with an invitation out is not alone; they are waiting, which the row
 * already says better than a summary could. What this line is for is the case
 * with no second row at all.
 */
function alone(
  members: readonly (ComparisonMember | MediaComparisonMember)[],
): boolean {
  return members.length <= 1;
}

/**
 * An invitation the bot shows and does not answer — with the door to the place
 * that does answer it.
 *
 * Both entrances to a waiting row land here (`/compare open` and `/compare
 * card`), so the sentence and its button cannot come apart. The button is the
 * pattern `ctx.links.appUrl` exists for: this is a blocked ACTION rather than an
 * empty state, and the shelf's own select row leads into it, so leaving it as
 * words would name a place and hand over no way of getting there.
 *
 * **Its label is `copy.compare.openButton`, not `copy.track.createButton`**,
 * though the two are the same two words. That one is the tracker-creation door
 * and docs/BOT.md records it as already load-bearing for every nudge in the
 * product — rewording it for trackers rewords them all — so this does not become
 * a fourth caller of a string somebody is being asked to untangle.
 */
function answerInApp(ctx: BotCtx, subject: string): Reply {
  return {
    text: copy.compare.answerInApp(subject),
    actions: [
      {
        label: copy.compare.openButton,
        style: "primary",
        url: ctx.links.appUrl,
        textFallback: `Answer it in Pendi: ${ctx.links.appUrl}`,
      },
    ],
  };
}

/** The renderer a cursor and the reveal button reach, which hold an id and
 *  nothing else — so they look the row up, which is also how they notice it has
 *  gone. */
export async function renderById(
  ctx: BotCtx,
  kind: CompareKind,
  id: string,
  revealed = false,
): Promise<Reply> {
  const entry = (await shelf(ctx)).find((e) => e.kind === kind && e.id === id);
  // Deleted, or left, between the button being drawn and pressed — a real thing
  // that happens between a message and a tap, not an error to dress up.
  if (!entry) return { text: copy.compare.gone() };
  return renderComparison(ctx, entry, revealed);
}

// ── A shared metric ─────────────────────────────────────────────────────────

async function renderMetric(ctx: BotCtx, id: string): Promise<Reply> {
  const to = ctx.zone.today();
  const from = addDays(to, -(WINDOW_DAYS - 1));
  // `tz` is an OFFSET IN MINUTES, positive west of UTC — not the IANA string the
  // link stores. docs/BOT.md § "Logging a tracker" spells the conversion out
  // because passing the zone name, or flipping the sign, silently buckets
  // somebody's evening into the wrong day.
  const tz = ctx.zone.timezone
    ? offsetMinutesFor(ctx.zone.timezone)
    : undefined;

  let res: Awaited<ReturnType<BotCtx["api"]["getTrackerComparisonSeries"]>>;
  try {
    res = await ctx.api.getTrackerComparisonSeries(id, from, to, tz);
  } catch (err) {
    if (
      err instanceof PendiApiError &&
      (err.status === 404 || err.status === 403)
    ) {
      return { text: copy.compare.gone() };
    }
    throw err;
  }

  const c = res.comparison;
  const me = ctx.link.linked ? ctx.link.pendiUserId : undefined;
  // Joined on `userId` through a Map. `members` carries everybody, `series`
  // carries the participants alone and is capped at fifty; equal length proves
  // nothing and an index zip prints one person's name over another's numbers.
  const byUser = new Map(res.series.map((s) => [s.userId, s]));

  const lines = [copy.compare.metricHeader(c.name, WINDOW_DAYS)];
  for (const m of c.members) {
    lines.push(metricLine(m, byUser.get(m.user.id), m.user.id === me));
  }
  if (alone(c.members)) lines.push(copy.compare.aloneSoFar());

  return {
    text: lines.join("\n"),
    card: {
      title: c.emoji ? `${c.emoji} ${c.name}` : c.name,
    },
  };
}

/**
 * One member's row on a metric.
 *
 * `kind` is read FIRST and through `isComparisonWatcher`, never by comparing the
 * string: a row stored before watchers existed carries no kind at all, and
 * `kind === "participant"` is false for every one of them. Reading it first also
 * stops `hasBound: false` — which is always false for a watcher — from rendering
 * as "hasn't picked a tracker yet" at somebody who was never going to.
 */
function metricLine(
  m: ComparisonMember,
  s: ComparisonMemberSeries | undefined,
  isViewer: boolean,
): string {
  const name = isViewer ? copy.compare.you : firstName(m.user.name);
  if (m.status === "pending") return copy.compare.notInYet(name);
  if (isComparisonWatcher(m.kind)) return copy.compare.following(name);
  if (!m.hasBound) return copy.compare.metricUnbound(name);
  if (!s) return copy.compare.memberOnly(name);
  // `typical` is 0 with an empty window, which is absence rather than a measured
  // zero — the whole feature filters to positive days before it computes
  // anything, so a 0 here means "nothing in this stretch" and never "logged
  // none".
  if (s.typical === 0 && s.total === 0) return copy.compare.metricNothing(name);
  return copy.compare.metricLine(name, s.typical, s.unit, s.goal);
}

// ── A title, followed together ──────────────────────────────────────────────

async function renderTitle(
  ctx: BotCtx,
  id: string,
  revealed: boolean,
): Promise<Reply> {
  const gated = await readTitle(ctx, id);
  if ("reply" in gated) return gated.reply;
  const { c, positions } = gated.at(revealed);

  const lines = [copy.compare.titleHeader(c.title)];
  const me = ctx.link.linked ? ctx.link.pendiUserId : undefined;
  for (const m of c.members) {
    lines.push(
      titleLine(m, positions.get(m.user.id), c.mediaKind, m.user.id === me),
    );
  }
  if (alone(c.members)) lines.push(copy.compare.aloneSoFar());

  const held = anyCovered(positions);
  if (held) lines.push(copy.compare.revealHint());

  return {
    text: lines.join("\n"),
    card: {
      title: c.title,
      ...(c.url ? { url: c.url } : {}),
      // The shared art, which is provider art and never a member's own library
      // asset — the service snapshots the stored column for exactly that reason.
      // `hero` because one title is in view and this is the thing it is about.
      ...(c.imageUrl
        ? {
            image: {
              url: c.imageUrl,
              prominence: "hero" as const,
              alt: c.title,
            },
          }
        : {}),
    },
    // The ask, as one deliberate tap. Drawn only where something is actually
    // held back — a button that reveals nothing is a button that teaches people
    // their taps do nothing.
    ...(held
      ? {
          actions: [
            {
              label: copy.compare.revealButton,
              style: "secondary" as const,
              action: { kind: "compare.reveal" as const, comparisonId: c.id },
              textFallback: `/compare open what:${c.title} reveal:true`,
            },
          ],
        }
      : {}),
  };
}

/** One member's row on a title. Reads `kind` first, for the reason
 *  {@link metricLine} gives. */
function titleLine(
  m: MediaComparisonMember,
  p: GatedPosition | undefined,
  mediaKind: string,
  isViewer: boolean,
): string {
  const name = isViewer ? copy.compare.you : firstName(m.user.name);
  if (m.status === "pending") return copy.compare.notInYet(name);
  if (isComparisonWatcher(m.kind)) return copy.compare.following(name);
  if (!m.hasBound) {
    return isViewer
      ? copy.compare.yourCopyUnlinked()
      : copy.compare.notOnPlaylist(name);
  }
  if (!p) return copy.compare.memberOnly(name);
  const day = p.lastWatchedDay
    ? copy.compare.lastWatched(copy.when.shortDay(p.lastWatchedDay))
    : "";
  if (p.covered) return `${copy.compare.covered(name, p.reason)}${day}`;
  if (p.furthest === undefined) {
    return `${copy.compare.positionNothing(name)}${day}`;
  }
  return `${copy.compare.position(name, mediaKind, p.furthest, p.watched, p.total)}${day}`;
}

/** One title read, with the gate ready to run at either setting. */
type TitleRead =
  | { reply: Reply }
  | {
      at(revealed: boolean): {
        c: MediaComparison;
        positions: ReadonlyMap<string, GatedPosition>;
      };
    };

/**
 * Read one title, and everything the gate needs to judge it.
 *
 * Two reads, and the second is the one that is easy to leave out. The viewer's
 * own playlist row is what places a WATCHER — somebody who is never in
 * `progress` and may still be three episodes in — so without it the one member
 * who bound nothing would be the one member shown everything. A read that FAILS
 * is reported as a failure rather than as an empty playlist, because "does not
 * track it" and "could not look" are different answers and only one of them is
 * safe to act on.
 */
async function readTitle(ctx: BotCtx, id: string): Promise<TitleRead> {
  let progress: Awaited<
    ReturnType<BotCtx["api"]["getMediaComparisonProgress"]>
  >;
  try {
    progress = await ctx.api.getMediaComparisonProgress(id);
  } catch (err) {
    if (
      err instanceof PendiApiError &&
      (err.status === 404 || err.status === 403)
    ) {
      return { reply: { text: copy.compare.gone() } };
    }
    throw err;
  }
  const c = progress.comparison;

  let playlist: TrackedMedia[] | null = null;
  try {
    playlist = await ctx.api.getTrackedMedia();
  } catch {
    playlist = null;
  }
  const own = playlist?.find(
    (t) => t.provider === c.provider && t.externalId === c.externalId,
  );
  const viewer: Viewer = {
    ...(ctx.link.linked && ctx.link.pendiUserId
      ? { userId: ctx.link.pendiUserId }
      : {}),
    ...(own ? { own } : {}),
    ownKnown: playlist !== null,
  };

  return {
    at: (revealed) => ({
      c,
      positions: gatePositions(c, progress.progress, viewer, revealed),
    }),
  };
}

// ── The picture ─────────────────────────────────────────────────────────────

/**
 * Draw one title as a card.
 *
 * **The gate runs at rest, and takes no reveal.** A picture is a thing that gets
 * published — a chat platform re-hosts it on its own CDN the moment it is drawn
 * — and a revealed one would put another member's number in front of every
 * reader in the room, none of whom asked and one of whom is the person whose
 * number it is. `/compare open reveal:true` is a thing somebody does to their
 * own screen; there is deliberately no way to do it to a picture.
 *
 * Only a member may mint one, and it is drawn to the minter's own frontier. The
 * API enforces the first; the gate enforces the second; the copy says both.
 */
async function renderWatchingCard(ctx: BotCtx, id: string): Promise<Reply> {
  const read = await readTitle(ctx, id);
  if ("reply" in read) return read.reply;
  const { c, positions } = read.at(false);

  const me = ctx.link.linked ? ctx.link.pendiUserId : undefined;
  // Built from the MEMBERS, so a person's name and their point come from one
  // row each and are joined on `userId`. A member with no gated position is a
  // watcher, a pending invitee or somebody the payload did not carry — none of
  // whom is drawn, because the card draws positions and they have none.
  const people: WatchingCardPerson[] = [];
  // Collected in the SAME loop, so the set the spec declares and the set the
  // picture draws cannot come apart. The mint route filters `memberIds` against
  // who the minter may still name, and it has no way to check `people` — whose
  // rows carry a display name and no id — so the only thing making that check
  // mean what it says is that these two are built together, here.
  const memberIds: string[] = [];
  for (const m of c.members) {
    const p = positions.get(m.user.id);
    if (!p) continue;
    memberIds.push(m.user.id);
    people.push({
      name: firstName(m.user.name),
      // The card sorts by this ITSELF and never by position, so a caller cannot
      // hand it a ranking even by accident.
      joinedAt: m.joinedAt,
      point: pointOf(p),
      ...(m.user.id === me ? { you: true } : {}),
    });
  }

  const lines = [copy.compare.cardHeader(c.title)];
  for (const m of c.members) {
    lines.push(
      titleLine(m, positions.get(m.user.id), c.mediaKind, m.user.id === me),
    );
  }
  lines.push(copy.compare.cardScope());

  // `viewerId` is the MINTER, and the mint route refuses a card drawn to anyone
  // else's frontier. A linked session does not always carry a Pendi user id — a
  // device grant is a plain session with no link row — and without one there is
  // no id to claim, so there is no spec that could be built honestly. Asking
  // anyway would spend a round trip to be told the same thing, so the answer is
  // the one this command already has for a picture it cannot get: the words,
  // which were always the whole answer.
  const minted: MintedCard = me
    ? await mintCard(
        ctx,
        CARD_KINDS.watching,
        {
          comparisonId: c.id,
          viewerId: me,
          memberIds,
          title: c.title,
          unit: copy.playlist.partWord(c.mediaKind),
          people,
          // No `note`. The card's own contract is that it never invents
          // encouragement it has no basis for, and a bot looking at one read of
          // one title has no basis for any. The words above carry the whole
          // answer.
        } satisfies WatchingCardSpec,
        "hero",
      )
    : { drawn: false };

  // The warning goes with the PICTURE, and only with it. Beside a reply that
  // degraded to words there is nothing for a chat to keep a copy of, and a
  // notice about nothing is how people learn to read past them.
  if (minted.drawn) lines.push(copy.card.publishes());
  else lines.push(copy.card.noPicture());

  return {
    text: lines.join("\n"),
    card: {
      title: c.title,
      ...(c.url ? { url: c.url } : {}),
      ...(minted.drawn ? { image: minted.image } : {}),
    },
    ...(minted.drawn ? { accent: minted.accent } : {}),
  };
}

/** A gated position as the card is allowed to draw it. The covered branch keeps
 *  its emptiness across the boundary — nothing here can put a number back. */
function pointOf(p: GatedPosition): WatchingCardPerson["point"] {
  if (p.covered) {
    return {
      kind: "covered",
      ...(p.lastWatchedDay ? { lastWatched: p.lastWatchedDay } : {}),
    };
  }
  return p.furthest === undefined
    ? { kind: "unmarked" }
    : { kind: "open", furthest: p.furthest };
}

/** A person's first name, for the warm register the rest of the product uses. */
function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

// ── Cursors ─────────────────────────────────────────────────────────────────

/**
 * Resolve one `cp:` cursor back into a kind and an id.
 *
 * Validated rather than trusted: a cursor arrives from a platform, having been
 * round-tripped through a button id somebody could in principle type by hand. An
 * unreadable one is null, which the caller turns into "that button is from an
 * older Pendi" — exactly what it is.
 */
export function parseCompareCursor(
  rest: string,
): { kind: CompareKind; id: string } | null {
  const sep = rest.indexOf(":");
  if (sep === -1) return null;
  const kind = rest.slice(0, sep);
  // Taken WHOLE: `commands/paging.ts` splits a cursor on its first colon only
  // and hands the rest over intact, so an id that ever carried one would
  // survive. Ids reaching this package are bare keys today, and this is the
  // property that keeps the parser correct if that changes.
  const id = rest.slice(sep + 1);
  if (id.trim() === "") return null;
  return kind === "tc" || kind === "mc" ? { kind, id } : null;
}

/** The cursor a shelf row carries. Exported so a test can measure it against the
 *  budget rather than re-spelling the format. */
export function cursorFor(kind: CompareKind, id: string): string {
  return `${COMPARE_CURSOR}:${kind}:${id}`;
}

export const compareCommand: CommandSpec = {
  name: "compare",
  description: "See how you and your people are getting on, side by side",
  subcommands: [list, open, card],
  defaultSubcommand: "list",
};
