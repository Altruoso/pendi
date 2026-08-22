// `/releases` — what landed while you weren't looking, and what's nearly here.
//
// **A LIST, where the playlist is a carousel**, because the question is
// different: "what aired since I looked" is a SCAN, the answer is the set, and
// the aired-versus-coming split is most of the information in it. A carousel of
// one hides exactly the overview the command exists to give. The per-row
// affordance is a SELECT for the carousel's own reason — a shared row of
// buttons can only offer the verb most rows happen to share.
//
// **The one number this file refuses to compute** is the episode a release's
// free-text `label` names ("Ep 5", "Season finale", "Patch 7.2"). The regex
// that recovers it lives in `@pendi/engine`, and a second copy would agree on
// the day it was written and drift from then on — showing up as somebody told
// they are caught up on a show with an episode waiting. So this joins releases
// to tracked rows and stops, offering the same `playlist.ep` action the
// carousel does, which advances to the lowest UNMARKED episode whatever a label
// said.
//
// **Both window bounds are instants built in `ctx.zone`.** `/media/releases`
// takes bare dates or instants, and documents that the instants exist "so
// clients can window from THEIR local midnight" — a bot on a server in another
// zone passing bare dates asks for the UTC day and calls it the person's, which
// near either end silently includes or excludes a whole evening of releases.

import { z } from "zod";
import type { MediaRelease, TrackedMedia } from "@pendi/types";
import { arg } from "../args";
import { copy } from "../copy";
import { EPISODIC, nextEpisode } from "./media-status";
import { defineCommand } from "../spec";
import type { CommandSpec } from "../spec";
import { capLimit } from "../replies";
import type { BotCard, BotChoiceOption, Reply } from "../replies";
import type { BotCtx } from "../ctx";
import { addDays } from "../time";
import { localOf, toInstant } from "./when";

/** How far back "since you looked" reaches by default. */
const DEFAULT_BACK = 7;
/** How far ahead, by default — the same fortnight the API defaults to, so the
 *  bot and the app agree about what "coming up" means. */
const DEFAULT_AHEAD = 14;
/** Past a month in either direction the list stops being a glance. */
const MAX_SPAN = 30;

/** Rows on one page. **NOT `limits.cards`:** a page here is readable in one
 *  look, which is a fact about people rather than about how many embeds a
 *  vendor draws. A platform may run out of pictures, never of rows or doors. */
const PAGE_SIZE = 6;

/** Four digits, matching the reserve `pageCursorBudget` measures against. */
const MAX_PAGE = 9999;

/** The cursor prefix that says "this page belongs to `/releases`". Grammar
 *  `rl:<back>:<ahead>`, both bounded by {@link MAX_SPAN}, so the longest is
 *  `rl:30:30` — eight characters against the 47 a caller with no platform gets
 *  from `pageCursorBudget`, which keeps a page button encoding inline. */
export const RELEASES_CURSOR = "rl";

const args = z.object({
  back: arg
    .integer({
      desc: `How many days back (default ${DEFAULT_BACK})`,
      min: 0,
      max: MAX_SPAN,
    })
    .optional(),
  ahead: arg
    .integer({
      desc: `How many days ahead (default ${DEFAULT_AHEAD})`,
      min: 0,
      max: MAX_SPAN,
    })
    .optional(),
  page: arg
    .integer({ desc: "Which page (default 1)", min: 1, max: MAX_PAGE })
    .optional(),
});

export const releasesCommand: CommandSpec = defineCommand({
  name: "releases",
  description: "See what's aired from your playlist, and what's coming",
  args,
  handler: (ctx, a) =>
    renderReleasesPage(
      ctx,
      { back: a.back ?? DEFAULT_BACK, ahead: a.ahead ?? DEFAULT_AHEAD },
      a.page ?? 1,
    ),
});

/** The window a page is showing. Both halves ride in the cursor, so a page
 *  turned tomorrow shows the window it was drawn from. */
export interface ReleaseWindow {
  back: number;
  ahead: number;
}

/** One release, joined to the tracked row it belongs to. */
interface Row {
  release: MediaRelease;
  /** The row this release belongs to. Absent only where the join missed — the
   *  API filters releases to what the person tracks, so this is the narrow race
   *  of a title untracked between the two reads. */
  tracked?: TrackedMedia;
  /** Local day the release lands on, for the line. */
  day: string;
  /** True where the moment has already passed in the person's own zone. */
  aired: boolean;
}

/** One page of the release feed — the single renderer behind both doors, so
 *  tapping and typing cannot drift into two lists. Neither read may fail
 *  quietly: without releases there is no answer, and without tracked rows there
 *  is an answer with no doors on it. */
export async function renderReleasesPage(
  ctx: BotCtx,
  win: ReleaseWindow,
  page: number,
): Promise<Reply> {
  const today = ctx.zone.today();
  const zone = ctx.zone.timezone;
  // Local midnight to local end-of-day, as instants — see the file header.
  const from = toInstant(addDays(today, -win.back), 0, zone);
  const to = toInstant(addDays(today, win.ahead), 24 * 60 - 1, zone);

  const [releases, tracked] = await Promise.all([
    ctx.api.getReleases(from, to),
    ctx.api.getTrackedMedia(),
  ]);

  // Nothing tracked is a different sentence from nothing released: there is
  // nowhere for a release to come FROM yet.
  if (tracked.length === 0) return { text: copy.releases.notTracking() };

  const byKey = new Map(
    tracked.map((m) => [`${m.provider}:${m.externalId}`, m]),
  );
  // The same clock the window was cut from. Splitting on `Date.now()` asks one
  // question of two clocks — which days are in view, and which side of now each
  // row sits on — and the two disagreeing files a release under the wrong
  // heading.
  const now = ctx.zone.nowMs();
  const rows: Row[] = [];
  for (const release of releases) {
    const local = localOf(release.releaseAt, zone);
    // A release whose date will not parse cannot be placed on either side of
    // the split, and a feed is not something to trust unchecked.
    if (!local) continue;
    rows.push({
      release,
      ...(byKey.has(`${release.provider}:${release.externalId}`)
        ? { tracked: byKey.get(`${release.provider}:${release.externalId}`) }
        : {}),
      day: local.date,
      aired: Date.parse(release.releaseAt) <= now,
    });
  }

  if (rows.length === 0) {
    return { text: copy.releases.none(win.back, win.ahead) };
  }

  // Aired newest-first, coming soonest-first, aired before coming — both halves
  // running from "nearest to now" outward, the order somebody scanning for what
  // they missed and what is next reads in.
  const aired = rows
    .filter((r) => r.aired)
    .sort((a, b) => compare(b.release.releaseAt, a.release.releaseAt));
  const coming = rows
    .filter((r) => !r.aired)
    .sort((a, b) => compare(a.release.releaseAt, b.release.releaseAt));
  const ordered = [...aired, ...coming];

  const pageCount = Math.max(1, Math.ceil(ordered.length / PAGE_SIZE));
  // A page past the end lands on the last rather than on nothing: the feed
  // moves under a button drawn last week, and `pagePosition` says which page
  // this actually is.
  const current = Math.min(Math.max(1, Math.floor(page)), pageCount);
  const shown = ordered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  // `text` is the HEADING and the rows are the cards (`role: "entry"`), so two
  // lines is all it gets: which window, and how it splits. The split stays
  // legible without group headings because the rows run aired-then-coming and
  // each card names its own side.
  //
  // **It counts the whole SET, not the page.** Scoped to the slice it says "6
  // out now · 0 coming up" over page one of a window holding twelve aired and
  // nine coming — describing the six cards below it as though they were the
  // answer, on the one command whose shape rests on the set being the answer.
  const lines: string[] = [
    copy.releases.header(win.back, win.ahead),
    copy.releases.split(aired.length, coming.length),
  ];

  // One row per TITLE, not per release: two episodes of one show in a week are
  // two lines worth reading and one thing to do, and `+1 ep` advances by one
  // whichever row you pick.
  const options: BotChoiceOption[] = [];
  const offered = new Set<string>();
  for (const r of shown) {
    const m = r.tracked;
    if (!m || !r.aired) continue;
    // The same test `itemVerb` applies: episodic and unfinished. Not
    // "unwatched", which is the number this file refuses to compute.
    if (!EPISODIC.has(m.kind) || m.completedAt) continue;
    if (offered.has(m.id)) continue;
    offered.add(m.id);
    options.push({
      label: m.title,
      description: copy.releases.nextUp(m.kind, nextEpisode(m)),
      // The playlist's own action, so an episode marked from here and one
      // marked from the carousel are the same write.
      action: { kind: "playlist.ep", mediaId: m.id },
      textFallback: `/playlist ep ${m.title}`,
    });
    if (options.length >= capLimit(ctx.caps, "choiceOptions")) break;
  }

  // **Only say "caught up" where it is literally true**, and "no doors on this
  // page" is NOT that condition: a film or a game that landed yesterday and was
  // never opened draws no door either, so testing for doors tells somebody they
  // are caught up on a thing they had not started.
  //
  // **Asked of every aired row in the WINDOW, not of the page.** Scoped to the
  // slice, page two asserts "caught up on everything that's landed" while an
  // unopened title sits on page one. A row whose tracked title we could not
  // resolve cannot answer at all, and an unanswerable question is not a yes.
  const everyAiredRowIsFinished =
    aired.length > 0 && aired.every((r) => r.tracked?.completedAt);
  if (everyAiredRowIsFinished) {
    lines.push(copy.releases.allCaughtUp(win.back));
  }

  // No clamp of our own: the cards ARE the rows, so slicing to `limits.cards`
  // drops RELEASES rather than posters — and `degrade` already chains the
  // remainder into `followUps`. The doors stay on the first message and name
  // their titles in full, so an overflowed row is still reachable by name.
  const cards = shown.map((r) => releaseCard(r));

  return {
    text: lines.join("\n"),
    card: cards[0],
    ...(cards.length > 1 ? { cards: cards.slice(1) } : {}),
    ...(options.length > 0
      ? { choices: { placeholder: copy.releases.pickPlaceholder, options } }
      : {}),
    ...(pageCount > 1
      ? {
          paging: {
            page: current,
            pageCount,
            cursor: cursorFor(win),
            // The only way to turn a page with no buttons, so it has to name a
            // page that exists.
            textFallback: typedView(
              win,
              current < pageCount ? current + 1 : current - 1,
            ),
          },
        }
      : {}),
  };
}

/** One release as a row of the list. */
function releaseCard(r: Row): BotCard {
  return {
    title: r.release.title,
    ...(r.release.url ? { url: r.release.url } : {}),
    fields: [
      {
        label: r.aired ? copy.releases.airedField : copy.releases.comingField,
        value: `${r.release.label} · ${copy.when.shortDay(r.day)}`,
      },
    ],
    // Said out loud rather than inferred: `text` is the heading over the whole
    // feed, and folding it in would caption one episode with it.
    role: "entry",
    // `inset`, because several of these stack: ten rows with small pictures
    // still read as ten rows, where ten full-width ones are a wall of posters.
    ...(r.release.imageUrl
      ? {
          image: {
            url: r.release.imageUrl,
            prominence: "inset" as const,
            alt: r.release.title,
          },
        }
      : {}),
  };
}

/** ISO instants compare correctly as strings, which is why this is a string
 *  comparison and not a parse. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Resolve one `rl:` cursor back into the window it encodes. **Bounds are
 *  re-applied rather than trusted:** a cursor round-tripped through a button id
 *  somebody could in principle type by hand. */
export function parseReleasesCursor(rest: string): ReleaseWindow | null {
  const sep = rest.indexOf(":");
  if (sep === -1) return null;
  const back = Number(rest.slice(0, sep));
  const ahead = Number(rest.slice(sep + 1));
  if (!Number.isInteger(back) || !Number.isInteger(ahead)) return null;
  if (back < 0 || back > MAX_SPAN || ahead < 0 || ahead > MAX_SPAN) return null;
  return { back, ahead };
}

/** The cursor a page button carries. Exported so a test measures what this
 *  produces rather than re-spelling the format. */
export function cursorFor(win: ReleaseWindow): string {
  return `${RELEASES_CURSOR}:${win.back}:${win.ahead}`;
}

/** The typed form of one view. Both bounds are always spelled out, even where
 *  they match the defaults: a line somebody retypes should say what it does
 *  rather than rely on a default that could change. */
function typedView(win: ReleaseWindow, page: number): string {
  const parts = [`/releases back:${win.back}`, `ahead:${win.ahead}`];
  if (page > 1) parts.push(`page:${page}`);
  return parts.join(" ");
}
