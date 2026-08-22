// `/compare` — the things you and somebody else are following at the same time.
// Argued in docs/COMPARISONS.md and docs/WATCHING-TOGETHER.md.
//
// **One command covers two entities**, because to a person a shared metric and
// a shared title are one thing: something followed side by side. Two commands
// would make somebody remember which of their own arrangements was which, which
// is our tables leaking into their vocabulary. The two READINGS stay completely
// separate below — a metric is days and a title is a position — and nothing
// here has a template that takes both.
//
// **Nobody is ranked, and it is the SHAPE that enforces it**, not care:
//
//  - Members are drawn in the server's own `joinedAt` order and nothing here
//    sorts anybody. `progress` and `series` join to `members` ON `userId`
//    through a Map, never by index — different tiebreakers and different caps,
//    so an index zip prints one person's name over another's numbers.
//  - Every line-builder in copy.ts is handed ONE person's numbers, so no
//    template could express a relation between two of them.
//  - `aboveAxis` and the band are read by NOTHING here: they are chart geometry
//    and the only thing a text surface could do with either is characterise
//    somebody.
//
// **The card never asks.** `/compare open` draws lids and offers one deliberate
// tap (spoiler.ts); `/compare card` refuses whatever the person asks for,
// because a picture gets published and a revealed one puts somebody else's
// number in front of readers who never asked.
//
// **Answering an invitation, creating, inviting and renaming are all the app's
// doors**, the way trackers and projects are — docs/BOT.md § "How the bot
// sounds" for why the one branch a tap could carry is the one not to offer
// alone.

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

/** How much of a metric's history one reading covers — app-core's own
 *  `TODAY_WINDOW_DAYS`, restated rather than imported because this package does
 *  not depend on a Svelte one. **It must stay equal to it:** a bot picking its
 *  own window means two readings of one comparison that never quite agree. */
const WINDOW_DAYS = 14;

/** How many rows one shelf message shows before deferring to the app. The same
 *  ceiling `/project list` holds itself to. */
const LIST_CAP = 10;

/** The cursor prefix that says "this page belongs to `/compare open`". Grammar
 *  `cp:<tc|mc>:<id>`, the id taken WHOLE after the second colon. **The middle
 *  segment is not decoration:** there are two id spaces behind this command, so
 *  a cursor naming only an id is a lookup that can answer from the wrong
 *  table. */
export const COMPARE_CURSOR = "cp";

/** Which of the two entities a shelf row, cursor or resolution refers to. Not a
 *  boolean, because a third arrangement is a value. */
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
            // Page one of this comparison's own view — the reading that
            // already exists, rather than a second action kind putting two ways
            // to reach one page in the vocabulary.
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
  // Says what lands and what it costs BEFORE it is run — a slash command's
  // argument hint is the one place that is genuinely before, in a way a line in
  // the answer can never be.
  description: "Draw where everyone's got to — this chat keeps its own copy",
  args: cardArgs,
  async handler(ctx, a): Promise<Reply> {
    const found = await resolve(ctx, a.what);
    if ("reply" in found) return found.reply;
    const entry = found.entry;
    // A shared metric has no card kind yet.
    if (entry.kind === "tc") {
      return { text: copy.compare.noMetricCard(entry.subject) };
    }
    if (entry.waiting) return answerInApp(ctx, entry.subject);
    return renderWatchingCard(ctx, entry.id);
  },
});

/** A resolved shelf entry, or the reply that explains why there isn't one. */
type Resolved = { entry: Entry } | { reply: Reply };

/** Both lists, flattened into rows. Neither read is optional: a shelf missing
 *  half of itself sends somebody looking for what they can see in the app. */
async function shelf(ctx: BotCtx): Promise<Entry[]> {
  const [metrics, titles] = await Promise.all([
    ctx.api.listTrackerComparisons(),
    ctx.api.listMediaComparisons(),
  ]);
  const me = ctx.link.linked ? ctx.link.pendiUserId : undefined;
  // Grouped rather than interleaved, each group in the server's own order: any
  // merge rule is an ordering invented over two things with no shared key, and
  // "newest first" across two tables is still a claim nobody asked for.
  return [
    ...metrics.map((c) => entryOf("tc", c.id, c.name, c.members, me)),
    ...titles.map((c) => entryOf("mc", c.id, c.title, c.members, me)),
  ];
}

/** One row, from whichever entity produced it. The member shapes differ in the
 *  fields this file does not read, and agree in the ones it does. */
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
    // From the ACCEPTED members, never from `owner`: that field is the
    // historical creator and can credit somebody who left long ago.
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

/** One comparison, read — the single renderer behind three doors (typed, shelf
 *  row, reveal button), so tapping and typing are the same reading.
 *  Module-private, because only this file can produce an {@link Entry};
 *  {@link renderById} is the door for anything holding an id. */
async function renderComparison(
  ctx: BotCtx,
  entry: Entry,
  revealed: boolean,
): Promise<Reply> {
  // An invitation is not read before it is answered — independently of what the
  // server would do: somebody's daily numbers are a thing the receiver says yes
  // to, and reading them first takes the answer as given.
  if (entry.waiting) return answerInApp(ctx, entry.subject);
  return entry.kind === "tc"
    ? renderMetric(ctx, entry.id)
    : renderTitle(ctx, entry.id, revealed);
}

/** Whether this is genuinely a comparison of one. **Counts every member, not
 *  the accepted ones:** a comparison is BORN with one accepted creator and one
 *  pending invitee, and counting acceptances prints `• Sam — not in yet` with
 *  `Nobody else is in yet.` directly under it. Somebody with an invitation out
 *  is waiting, not alone. */
function alone(
  members: readonly (ComparisonMember | MediaComparisonMember)[],
): boolean {
  return members.length <= 1;
}

/** An invitation the bot shows and does not answer, with the door to the place
 *  that does. Both entrances to a waiting row land here, so the sentence and
 *  its button cannot come apart. Its label is `copy.compare.openButton` and not
 *  `copy.track.createButton` — see that string's own note. */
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

/** The renderer a cursor and the reveal button reach. They hold an id and
 *  nothing else, so they look the row up — which is also how they notice it has
 *  gone. */
export async function renderById(
  ctx: BotCtx,
  kind: CompareKind,
  id: string,
  revealed = false,
): Promise<Reply> {
  const entry = (await shelf(ctx)).find((e) => e.kind === kind && e.id === id);
  // Deleted, or left, between the button being drawn and pressed.
  if (!entry) return { text: copy.compare.gone() };
  return renderComparison(ctx, entry, revealed);
}

async function renderMetric(ctx: BotCtx, id: string): Promise<Reply> {
  const to = ctx.zone.today();
  const from = addDays(to, -(WINDOW_DAYS - 1));
  // `tz` is an OFFSET IN MINUTES, positive west of UTC — not the IANA string
  // the link stores (docs/BOT.md § "Logging a tracker"). Passing the zone name,
  // or flipping the sign, silently buckets somebody's evening into another day.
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
  // Joined on `userId`, never by index: `members` carries everybody while
  // `series` carries capped participants, so equal length proves nothing and a
  // zip prints one person's name over another's numbers.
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

/** One member's row on a metric. **`kind` is read FIRST and through
 *  `isComparisonWatcher`**, never by comparing the string: a row stored before
 *  watchers existed carries no kind, so `kind === "participant"` is false for
 *  every one of them — and reading it first stops a watcher's permanent
 *  `hasBound: false` rendering as "hasn't picked a tracker yet". */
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
  // `typical` is 0 on an empty window, which is ABSENCE rather than a measured
  // zero: the feature filters to positive days before computing anything.
  if (s.typical === 0 && s.total === 0) return copy.compare.metricNothing(name);
  return copy.compare.metricLine(name, s.typical, s.unit, s.goal);
}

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
      // Provider art, never a member's own library asset — the service
      // snapshots the stored column for exactly that reason.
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
    // Drawn only where something is actually held back: a button that reveals
    // nothing teaches people their taps do nothing.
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

/** Read one title, and everything the gate needs to judge it. **The second read
 *  is the one easy to leave out:** the viewer's own playlist row is what places
 *  a WATCHER, who is never in `progress` and may still be three episodes in. A
 *  read that FAILS is reported as failure rather than as an empty playlist —
 *  only one of those two answers is safe to act on. */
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

/**
 * Draw one title as a card.
 *
 * **The gate runs at rest, and takes no reveal.** A picture gets published, and
 * a revealed one puts another member's number in front of every reader in the
 * room — none of whom asked, and one of whom is the person whose number it is.
 * `reveal:true` is something somebody does to their own screen.
 *
 * Only a member may mint one, drawn to the minter's own frontier: the API
 * enforces the first, the gate the second, the copy says both.
 */
async function renderWatchingCard(ctx: BotCtx, id: string): Promise<Reply> {
  const read = await readTitle(ctx, id);
  if ("reply" in read) return read.reply;
  const { c, positions } = read.at(false);

  const me = ctx.link.linked ? ctx.link.pendiUserId : undefined;
  // Built from the MEMBERS and joined on `userId`. A member with no gated
  // position is a watcher, a pending invitee or somebody the payload did not
  // carry — none of whom is drawn, because the card draws positions.
  const people: WatchingCardPerson[] = [];
  for (const m of c.members) {
    const p = positions.get(m.user.id);
    if (!p) continue;
    people.push({
      // The row carries its own id, which the mint route filters against.
      // There is no second list to keep in step: a row that is drawn is a row
      // that was checked.
      id: m.user.id,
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

  // `viewerId` is the MINTER, and the mint route refuses a card drawn to
  // anyone else's frontier. A device grant is a plain session with no link row
  // and so no id to claim, which leaves no spec that could be built honestly —
  // and the words were always the whole answer.
  const minted: MintedCard = me
    ? await mintCard(
        ctx,
        CARD_KINDS.watching,
        {
          comparisonId: c.id,
          viewerId: me,
          title: c.title,
          unit: copy.playlist.partWord(c.mediaKind),
          people,
          // No `note`: the card never invents encouragement it has no basis
          // for, and one read of one title is no basis.
        } satisfies WatchingCardSpec,
        "hero",
      )
    : { drawn: false };

  // The warning goes with the PICTURE and only with it: beside a reply that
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

/** A person's first name, for the register the rest of the product uses. */
function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** Resolve one `cp:` cursor back into a kind and an id. Validated rather than
 *  trusted: it round-tripped through a button id somebody could in principle
 *  type by hand. Null is "that button is from an older Pendi". */
export function parseCompareCursor(
  rest: string,
): { kind: CompareKind; id: string } | null {
  const sep = rest.indexOf(":");
  if (sep === -1) return null;
  const kind = rest.slice(0, sep);
  // Taken WHOLE: `commands/paging.ts` splits on the first colon only and hands
  // the rest over intact, so an id that ever carried a colon still survives.
  const id = rest.slice(sep + 1);
  if (id.trim() === "") return null;
  return kind === "tc" || kind === "mc" ? { kind, id } : null;
}

/** The cursor a shelf row carries. Exported so a test measures what this
 *  produces rather than re-spelling the format. */
export function cursorFor(kind: CompareKind, id: string): string {
  return `${COMPARE_CURSOR}:${kind}:${id}`;
}

export const compareCommand: CommandSpec = {
  name: "compare",
  description: "See how you and your people are getting on, side by side",
  subcommands: [list, open, card],
  defaultSubcommand: "list",
};
