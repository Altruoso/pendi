// `/releases` — what landed while you weren't looking, and what's nearly here.
//
// ── Why this one is a LIST and the playlist is a carousel ────────────────────
//
// playlist.command.ts pages one title at a time, and the argument for it is
// sound: with one card in view its buttons belong to it and nothing else, so an
// anime gets `+1 ep` and a game gets "Log hours". None of that applies here,
// because the question is different. "What aired since I looked" is a SCAN —
// the answer is the set, and the aired-versus-coming split is most of the
// information in it. A carousel of one would hide exactly the overview the
// command exists to give, and make somebody press "next" five times to learn
// that nothing much happened.
//
// So the page holds several rows, and the per-row affordance is a SELECT rather
// than a row of buttons. That is the same reasoning the playlist reached by a
// different road: a shared row of buttons can only ever offer the verb most
// rows happen to share, and its buttons end up nowhere near the row they belong
// to. A select has one row per title carrying that title's own action, which is
// the shape replies.ts describes for options that are data rather than verbs.
//
// ── The one number this file refuses to compute ──────────────────────────────
//
// A release's `label` is free text — "Ep 5", "Season finale", "Patch 7.2". It
// is tempting to pull the 5 out of it and compare against `watchedEpisodes` to
// show only what is genuinely unwatched. commands/media-status.ts already
// refused that, and the refusal holds here for the reason it gives: the regex
// that recovers an episode number from a label lives in `@pendi/engine`, and a
// second copy of it would agree on the day it was written and drift from then
// on. A disagreement between two copies shows up as somebody being told they
// are caught up on a show with an episode waiting.
//
// So this file joins releases to tracked rows and stops there. Where a row is
// episodic and unfinished it offers the SAME `playlist.ep` action the carousel
// does — which advances to the lowest unmarked episode, whatever a label said.
// The bot never claims the aired episode and the next unwatched one are the
// same number; it offers the verb and lets the row answer.
//
// ── Windowing from the person's own midnight ─────────────────────────────────
//
// `/media/releases` takes bare dates OR full instants, and documents that the
// instants exist "so clients can window from THEIR local midnight". A bot on a
// server in another zone that passed bare dates would ask for the UTC day and
// call it the person's — which near either end of the window silently includes
// or excludes a whole evening of releases. So both bounds are built with
// `toInstant` in `ctx.zone`.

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

/** How far back "since you looked" reaches by default. A week is the honest
 *  answer to how often somebody checks a watchlist. */
const DEFAULT_BACK = 7;
/** How far ahead, by default — the same fortnight the API itself defaults to,
 *  so the bot and the app agree about what "coming up" means. */
const DEFAULT_AHEAD = 14;
/** Past a month in either direction the list stops being a glance. */
const MAX_SPAN = 30;

/**
 * Rows on one page.
 *
 * Six, and NOT `limits.cards`: the point of a page here is that it is readable
 * in one look, which is a fact about people rather than about how many embeds a
 * vendor will draw. The cards are clamped separately below — a platform is
 * allowed to run out of pictures, never out of rows or doors.
 */
const PAGE_SIZE = 6;

/** Four digits of page, matching the reserve `pageCursorBudget` measures
 *  against — the same ceiling `/playlist list` holds itself to. */
const MAX_PAGE = 9999;

/**
 * The cursor prefix that says "this page belongs to `/releases`".
 *
 * Grammar: `rl:<back>:<ahead>`, both plain integers bounded by {@link MAX_SPAN},
 * so the longest this can ever produce is `rl:30:30` — eight characters against
 * the 47 a caller with no platform in hand gets from `pageCursorBudget`. Well
 * inside, which means a page button encodes inline and keeps working rather
 * than spilling into the pending store to expire on a TTL.
 */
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
  /** The row this release belongs to. Absent where the join missed — the API
   *  filters releases to what the person tracks, so this is the narrow race of
   *  a title untracked between the two reads rather than an expected state. */
  tracked?: TrackedMedia;
  /** Local day the release lands on, for the line. */
  day: string;
  /** True where the moment has already passed in the person's own zone. */
  aired: boolean;
}

/**
 * One page of the release feed.
 *
 * The single renderer behind both doors — the typed `/releases page:2` and the
 * Next button — so a page reached by tapping and one reached by typing cannot
 * drift into two different lists.
 *
 * Two reads in parallel. Neither is optional and neither is allowed to fail
 * quietly: without releases there is no answer, and without tracked rows there
 * is an answer with no doors on it, which is the half that makes this command
 * worth having.
 */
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
  // nowhere for a release to come FROM yet, and telling somebody with an empty
  // playlist that it was a quiet fortnight would send them looking for rows
  // that were never going to be there.
  if (tracked.length === 0) return { text: copy.releases.notTracking() };

  const byKey = new Map(
    tracked.map((m) => [`${m.provider}:${m.externalId}`, m]),
  );
  // The same clock the window above was cut from. Splitting on `Date.now()`
  // here would ask one question of two clocks: the window says which days are
  // in view, this says which side of now each row sits on, and the two
  // disagreeing puts a release in the list under the wrong heading.
  const now = ctx.zone.nowMs();
  const rows: Row[] = [];
  for (const release of releases) {
    const local = localOf(release.releaseAt, zone);
    // A release whose date will not parse is a row we cannot place on either
    // side of the split, and a feed is not something to trust unchecked.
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

  // Aired newest-first, coming soonest-first, aired before coming. Both halves
  // run from "nearest to now" outward, which is the order somebody scanning for
  // what they missed and what is next actually reads in.
  const aired = rows
    .filter((r) => r.aired)
    .sort((a, b) => compare(b.release.releaseAt, a.release.releaseAt));
  const coming = rows
    .filter((r) => !r.aired)
    .sort((a, b) => compare(a.release.releaseAt, b.release.releaseAt));
  const ordered = [...aired, ...coming];

  const pageCount = Math.max(1, Math.ceil(ordered.length / PAGE_SIZE));
  // A page past the end lands on the last one rather than on nothing — the feed
  // moves under a button drawn last week, and `pagePosition` says which page
  // this actually is, so nobody is left believing they are somewhere they
  // aren't.
  const current = Math.min(Math.max(1, Math.floor(page)), pageCount);
  const shown = ordered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  // ── `text` is the HEADING; the rows are the cards ──────────────────────────
  //
  // It used to be both, and that was the wall this command was written to
  // avoid: every release was printed here AND drawn as a card, so a rich
  // surface said each one twice, and the text tier said it three times over —
  // `degrade` folds every card back into these same words. `role: "entry"`
  // states the contract plainly ("`text` is the heading OVER the list"), and
  // two lines is all a heading gets: which window, and how it splits.
  //
  // The split stays legible without group headings, because the rows are
  // ordered aired-then-coming and each card names its own side ("Out" / "Due").
  //
  // **It counts the whole SET, not the page.** A heading that reported the
  // slice said "6 out now · 0 coming up" over page one of a window holding
  // twelve aired and nine coming — describing the six cards below it as though
  // they were the answer, on the one command whose whole shape rests on the set
  // being the answer. Every other header in the package counts the set:
  // `/todo` and `/remind` say "showing X of Y", `playlist.listHeader` takes the
  // total, and `/hangout list` counts every upcoming plan while showing one a
  // page. `pagePosition` says which slice you are looking at.
  const lines: string[] = [
    copy.releases.header(win.back, win.ahead),
    copy.releases.split(aired.length, coming.length),
  ];

  // The doors: one row per TITLE, not per release. Two episodes of one show in
  // the same week are two lines worth reading and one thing to do — `+1 ep`
  // advances by one whichever row you pick, so a second identical option would
  // be a choice with no difference behind it.
  const options: BotChoiceOption[] = [];
  const offered = new Set<string>();
  for (const r of shown) {
    const m = r.tracked;
    if (!m || !r.aired) continue;
    // The same test `itemVerb` applies, deliberately: episodic and unfinished.
    // Not "unwatched", which is the number this file refuses to compute.
    if (!EPISODIC.has(m.kind) || m.completedAt) continue;
    if (offered.has(m.id)) continue;
    offered.add(m.id);
    options.push({
      label: m.title,
      description: copy.releases.nextUp(m.kind, nextEpisode(m)),
      // The playlist's own action, reused rather than reinvented — so an
      // episode marked from here and one marked from the carousel are the same
      // write, with the same re-read behind it.
      action: { kind: "playlist.ep", mediaId: m.id },
      textFallback: `/playlist ep ${m.title}`,
    });
    if (options.length >= capLimit(ctx.caps, "choiceOptions")) break;
  }

  // ── Only say "caught up" where it is literally true ────────────────────────
  //
  // Two things had to be got right here and the second outlived the first.
  //
  // "No doors on this page" is NOT the condition: a film or a game that landed
  // yesterday and was never opened draws no door either — it is not episodic,
  // so there is no `+1` to offer — and testing for doors told somebody they
  // were caught up on a thing they had not started, which is the exact claim
  // this file's header spends a paragraph refusing to make.
  //
  // **And the question is asked of every aired row in the WINDOW, not of the
  // page.** Scoped to the slice, a window with eight aired rows would let page
  // two assert "you're caught up on everything that's landed" while an unopened
  // title sat on page one. The sentence says "everything", so it has to have
  // looked at everything. A row whose tracked title we could not resolve cannot
  // answer at all, and an unanswerable question is not a yes.
  //
  // The sentence also names the stretch it looked at, because the window is not
  // everything either: unqualified, `/releases back:3` would tell somebody with
  // a month of unwatched episodes that they were caught up on everything that
  // had landed.
  const everyAiredRowIsFinished =
    aired.length > 0 && aired.every((r) => r.tracked?.completedAt);
  if (everyAiredRowIsFinished) {
    lines.push(copy.releases.allCaughtUp(win.back));
  }

  // Every row on the page gets a card, with no clamp of our own. The cards ARE
  // the rows now, so slicing them to `limits.cards` would drop releases rather
  // than posters — and `degrade` already chains the remainder into `followUps`
  // instead of dropping anything. The doors stay on the first message and name
  // their titles in full, so a row that overflows is still reachable by name.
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
            // The next page where there is one, the previous where there isn't
            // — this line is the only way to turn a page with no buttons, so it
            // has to name a page that exists.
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
    // A row of a list, said out loud rather than inferred. `text` here is the
    // heading over the whole feed, and folding it into a card would caption one
    // episode with it.
    role: "entry",
    // `inset`, because several of these stack: ten rows with small pictures
    // still read as ten rows, where ten full-width ones are a wall of posters
    // with captions. The carousel wants `hero` for the opposite reason.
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

/** ISO instants compare correctly as strings, and this names why rather than
 *  leaving a bare `<` for a reader to verify. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Resolve one `rl:` cursor back into the window it encodes.
 *
 * Null for anything this build cannot read, which the caller turns into "that
 * button is from an older Pendi" — exactly what it is. Bounds are re-applied
 * here rather than trusted: a cursor arrives from a platform, having been
 * round-tripped through a button id somebody could in principle type by hand.
 */
export function parseReleasesCursor(rest: string): ReleaseWindow | null {
  const sep = rest.indexOf(":");
  if (sep === -1) return null;
  const back = Number(rest.slice(0, sep));
  const ahead = Number(rest.slice(sep + 1));
  if (!Number.isInteger(back) || !Number.isInteger(ahead)) return null;
  if (back < 0 || back > MAX_SPAN || ahead < 0 || ahead > MAX_SPAN) return null;
  return { back, ahead };
}

/** The cursor a page button carries — see {@link RELEASES_CURSOR}. Exported so
 *  a test can measure the longest one the grammar can produce against the
 *  budget, rather than re-spelling the format and agreeing with a stale copy. */
export function cursorFor(win: ReleaseWindow): string {
  return `${RELEASES_CURSOR}:${win.back}:${win.ahead}`;
}

/**
 * The typed form of one view — the door behind every page button.
 *
 * Both bounds are always spelled out, even where they match the defaults: a
 * line somebody retypes should say what it does rather than relying on a
 * default that could change.
 *
 */
function typedView(win: ReleaseWindow, page: number): string {
  const parts = [`/releases back:${win.back}`, `ahead:${win.ahead}`];
  if (page > 1) parts.push(`page:${page}`);
  return parts.join(" ");
}
