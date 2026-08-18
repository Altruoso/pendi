// `/playlist` — queue something, and mark off what you watched.
//
// The add flow is the one place in the package that caches domain data on
// purpose, and it is worth being precise about why that is safe. A search hit
// is not state that anybody can change behind us — it is a provider's answer to
// a query, and the thing the person is about to accept. It is far too big for a
// button id (provider, external id, kind, title, artwork, metadata), so it goes
// into the pending store and the button carries only the nonce. Fifteen minutes
// later it is gone and the answer is "run the search again", which is true and
// cheap.
//
// Contrast the `+1 ep` button, which carries only the tracked item's id and
// re-reads: watch progress IS state, it changes on a phone, and a snapshot of
// it would write yesterday's episode count back over today's.
//
// ── Where the answer lives, and why a FIELD is not a safe place for it ──────
//
// The rule the whole package follows, stated here because this is the command
// that needed both halves of it:
//
// **`text` carries the answer, unless the answer is a list of rows.** A reply
// whose answer fits one card — `/day`, `/free`, `/track list` — says the whole
// thing in words and gives the card a title and a subtitle, nothing more. That
// is not a bare heading over an empty box: a rich adapter folds the message
// text into that card's description, so the person sees a titled card with the
// answer inside it, and the poorest surface reads the same words with no card
// at all. A reply whose answer is N rows gives each row its own card and lets
// `text` be a lead line, because repeating twenty titles above twenty cards
// says everything twice on any platform that draws both, which is the wall this
// command shipped as.
//
// **Fields only ever carry what the words do NOT.** This is the part that is
// easy to get wrong, and it is not a matter of taste: `degrade` clamps a card's
// rows to `cardFields` and there is NO overflow path for them. Cards past the
// limit chain into `followUps`; fields past the limit are simply gone. So a day
// with fourteen blocks rendered as fourteen fields loses four of them, silently,
// on any platform reporting ten — which is every platform that supplies no
// limits at all. A field is therefore only safe for something the text is not
// carrying: the `Kind` and `Progress` beside a title here are safe, because the
// lead line never claimed to say them.
//
// Nothing is lost by the poorest surface either way: `degrade` folds every card
// into words at the `text` tier, posters and links included.
//
// ── Why this list is a CAROUSEL of one ──────────────────────────────────────
//
// It used to draw every tracked title it had. Eight embeds in one message,
// mixing "Not started yet" with "19 of 19" and "Finished ✓", under a shared row
// of four `+1 ep` buttons that covered half of them — and a game with no
// affordance at all, because a shared button row can only ever offer the verb
// that most rows happen to share. A shelf of a thousand finished shows would
// have been a thousand cards, and not one of them was what the person opened
// the command to do.
//
// Two changes, and they solve different halves of that:
//
// **The list FILTERS, defaulting to what you can act on.** `status` is
// `watching` unless you say otherwise, so the answer is the handful of things
// actually on the go. The other buckets are an argument away, and the empty
// state names them with counts — because a person whose "in progress" shelf is
// empty has to be told their twelve finished titles still exist, or the bot has
// hidden their own playlist from them. See commands/media-status.ts for how the
// four states are derived and what the bot does NOT claim to know.
//
// **The page holds ONE title.** That is what makes the verb fit the thing: with
// one card in view its buttons belong to it and nothing else, so an anime gets
// `+1 ep`, a manga gets `+1 ch`, and Baldur's Gate III gets "Log hours" against
// the pursuit that counts it. A shared row could never have offered the third
// one, which is exactly why the game sat there with no button.
//
// Paging rather than overflow, for the reason that outlived the redesign: cards
// past `limits.cards` chain into a follow-up message while the BUTTONS stay on
// the first, so a title's button ends up on a different message from the title
// it belongs to.

import { z } from "zod";
import {
  MediaKind,
  type MediaSearchResult,
  type Pursuit,
  type TrackedMedia,
} from "@pendi/types";
import { arg } from "../args";
import { copy } from "../copy";
import { matchByName } from "../match";
import { elideMiddle, subjectLabel } from "./labels";
import {
  EPISODIC,
  MEDIA_STATUSES,
  type MediaStatus,
  classifyMedia,
  countByStatus,
  nextEpisode,
  pursuitsByMedia,
  statusRank,
} from "./media-status";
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

const KIND_CHOICES = MediaKind.options as unknown as [string, ...string[]];

/** The `status` argument's values: the four buckets plus the escape hatch.
 *  `all` is spelled out rather than being the absent case, so that "show me
 *  everything" is something a person can ASK for rather than something they get
 *  by deleting an argument. */
const STATUS_CHOICES = [...MEDIA_STATUSES, "all"] as unknown as [
  string,
  ...string[],
];

/** The cursor's "every bucket" / "every kind" value. Not the empty string:
 *  `decodeAction` refuses an empty cursor field, and a two-segment grammar with
 *  an empty segment is one truncation away from being unreadable. */
const ANY = "*";

/**
 * The cursor prefix that says "this page belongs to `/playlist list`".
 *
 * A `page.turn` cursor is opaque to the core, so its grammar is entirely ours:
 * `pl:<status>:<kind>`, where the status is a {@link MediaStatus} or `*` for
 * every bucket, and the kind is a `MediaKind` or `*` for every kind.
 *
 * **Twenty-two characters at the very worst** (`pl:not-started:webtoon`),
 * against the 79 that `pageCursorBudget(DISCORD_LIMITS.actionIdChars)` allows
 * and the 47 a caller with no platform in hand gets. Measured rather than
 * eyeballed — playlist.test.ts asserts the longest one the grammar can produce
 * against both budgets, so a fifth bucket or a longer kind cannot quietly push
 * it over. Staying inside means a page button encodes inline and keeps working
 * forever, rather than spilling into the pending store to expire on a TTL, and
 * paging is exactly the feature people scroll back to.
 *
 * The page number is NOT in here: it rides on the action itself, so one cursor
 * serves every page of one list and the same string can be drawn on every
 * button in the row.
 */
export const PLAYLIST_LIST_CURSOR = "pl";

/**
 * How far a typed `page:` may reach.
 *
 * Four digits, matching the reserve `pageCursorBudget` measures against. A
 * bigger number would encode into a button id one character longer than the
 * budget it was checked for. It is also a real ceiling now rather than a
 * generous one: at one title a page, a shelf of ten thousand is ten thousand
 * pages — and somebody with that many has a scrolling problem no page argument
 * solves.
 */
const MAX_PAGE = 9999;

/**
 * How many titles ride on one page. One. See the file header.
 *
 * Named rather than inlined because three separate things divide by it, and a
 * carousel that pages by one while counting by another is a list that skips
 * titles. It does NOT consult `limits.cards`: the point is not "as many as fit"
 * but "exactly one, so the buttons belong to it", which is the same number on
 * every platform including the ones that draw no cards at all.
 */
const PAGE_SIZE = 1;

/** Below this, the lead line also names the other buckets and their counts.
 *  Three because a shelf that short is one somebody is about to run out of, and
 *  the argument that reaches the rest of their playlist should not wait until
 *  the list is empty to introduce itself. */
const NEAR_EMPTY = 3;

const addArgs = z.object({
  query: arg.string({ desc: "Title to look for", min: 1 }),
  kind: arg
    .choice({ desc: "Narrow it to one kind", choices: KIND_CHOICES })
    .optional(),
});

const add = defineSubcommand({
  name: "add",
  description: "Find something and add it to your playlist",
  args: addArgs,
  async handler(ctx, args): Promise<Reply> {
    const found = await ctx.api.searchMedia(
      args.query,
      args.kind as MediaSearchResult["kind"] | undefined,
    );
    const results = found.results;

    if (results.length === 0)
      return { text: copy.playlist.searchEmpty(args.query) };

    if (results.length === 1) {
      const hit = results[0];
      const nonce = await ctx.store.put(hit);
      return {
        text: describe(hit),
        // One thing, shown properly — so the poster gets the full width rather
        // than the inset a row of ten would need. The card IS the answer here,
        // so it keeps the default `answer` role and lets a rich adapter fold
        // these words inside it.
        card: searchCard(hit, "hero"),
        actions: [
          {
            label: copy.playlist.addButton,
            style: "primary",
            action: { kind: "media.track", nonce },
            textFallback: `/playlist add ${hit.title}`,
          },
        ],
      };
    }

    // Several matches: one nonce each, so whichever the person picks is the
    // exact hit they were shown rather than a re-run of the search.
    // Bounded before the loop, not by `degrade` after it: every hit offered
    // costs a pending-store entry, and parking two hundred of them to show
    // twenty-five would be work done purely to be thrown away.
    const hits = results.slice(0, capLimit(ctx.caps, "choiceOptions"));
    const options: BotChoiceOption[] = [];
    for (const hit of hits) {
      const nonce = await ctx.store.put(hit);
      options.push({
        label: elideMiddle(hit.title, capLimit(ctx.caps, "labelChars")),
        description: describeShort(hit),
        action: { kind: "media.track", nonce },
        textFallback: `/playlist add ${hit.title}`,
      });
    }

    // Posters for as many hits as the platform will draw cards for — a SEPARATE
    // and smaller number, deliberately. A card is decoration and an option is a
    // door, so clamping the two together would drop fifteen ways to pick a film
    // in order to avoid showing ten posters and fifteen bare rows. Cards are
    // what a platform is allowed to run out of.
    const cards = hits
      .slice(0, capLimit(ctx.caps, "cards"))
      .map((hit) => searchCard(hit, "inset"));
    return {
      text: copy.playlist.searchHeader(args.query, hits.length, results.length),
      card: cards[0],
      ...(cards.length > 1 ? { cards: cards.slice(1) } : {}),
      choices: { placeholder: copy.playlist.pickPlaceholder, options },
    };
  },
});

const listArgs = z.object({
  status: arg
    .choice({
      desc: "Which shelf — in progress by default",
      choices: STATUS_CHOICES,
    })
    // A default rather than an optional, so the ANSWER to a bare `/playlist
    // list` is stated here once instead of being re-defaulted by each caller.
    .default("watching"),
  kind: arg
    .choice({ desc: "Only show one kind", choices: KIND_CHOICES })
    .optional(),
  page: arg
    .integer({ desc: "Which page (default 1)", min: 1, max: MAX_PAGE })
    .optional(),
});

const list = defineSubcommand({
  name: "list",
  description: "See what's in your playlist",
  args: listArgs,
  handler: (ctx, args) =>
    renderPlaylistPage(
      ctx,
      { status: args.status as PlaylistFilter["status"], kind: args.kind },
      args.page ?? 1,
    ),
});

/** Which shelf a page is showing. Both halves ride in the cursor, so a page
 *  turned tomorrow shows the same shelf it was drawn from. */
export interface PlaylistFilter {
  status: MediaStatus | "all";
  kind?: string;
}

/**
 * One page of the playlist: one title, with the verb that fits it.
 *
 * The single renderer behind both doors — the typed `/playlist list page:2` and
 * the Next button — so a page reached by tapping and a page reached by typing
 * cannot drift into two different lists.
 *
 * Two reads, in parallel. Pursuits are needed twice over and neither use is
 * optional: they are where a game's hours live, so they decide whether Baldur's
 * Gate III is `watching` or `not-started`, and they carry the id the "Log
 * hours" button acts on. A failure there degrades to "no pursuits" rather than
 * failing the whole page — the shelf is still worth showing without them, and
 * `/progress` already treats the call the same way.
 */
export async function renderPlaylistPage(
  ctx: BotCtx,
  filter: PlaylistFilter,
  page: number,
): Promise<Reply> {
  const [all, pursuits] = await Promise.all([
    ctx.api.getTrackedMedia(),
    ctx.api.getPursuits().catch(() => [] as Pursuit[]),
  ]);
  const linked = pursuitsByMedia(pursuits);

  const ofKind = filter.kind ? all.filter((m) => m.kind === filter.kind) : all;
  // Nothing at all under this kind is a different sentence from nothing in this
  // BUCKET: telling somebody with forty titles and no manga that their manga
  // shelf is "not started" would send them looking for rows that were never
  // there.
  if (ofKind.length === 0) {
    return {
      text: filter.kind
        ? copy.playlist.listEmptyKind(copy.playlist.kindWord(filter.kind))
        : copy.playlist.listEmpty(),
    };
  }

  const counts = countByStatus(ofKind, linked);
  const rows = ofKind
    .map((m) => ({ m, status: classifyMedia(m, linked.get(m.id)) }))
    .filter((r) => filter.status === "all" || r.status === filter.status)
    // Copied by `map` already, so this sort touches nothing the caller owns.
    .sort(compareRows);

  if (rows.length === 0) return emptyBucket(filter, counts);

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  // A page past the end is not an error. The list shrinks — something gets
  // finished, or filtered out — and a button drawn last week points at a page
  // that has since stopped existing. Showing the last page is the useful
  // answer, and `pagePosition` says which page it is, so nobody is left
  // believing they are somewhere they aren't.
  const current = Math.min(Math.max(1, Math.floor(page)), pageCount);
  const row = rows[(current - 1) * PAGE_SIZE];

  const lines = [
    copy.playlist.listHeader(
      copy.playlist.statusWord(filter.status),
      rows.length,
      filter.kind ? copy.playlist.kindWord(filter.kind) : undefined,
    ),
  ];
  // A short shelf introduces the rest of the playlist. A long one doesn't: the
  // same summary on every page of nineteen is noise, and the argument has
  // already been discovered by anyone that deep into the list.
  if (rows.length <= NEAR_EMPTY) {
    const line = otherBuckets(filter, counts);
    if (line) lines.push(line);
  }

  const paging =
    pageCount > 1
      ? {
          page: current,
          pageCount,
          cursor: cursorFor(filter),
          // The next page where there is one, the previous where there isn't —
          // this line is the ONLY way to turn a page on a surface with no
          // buttons, so it has to name a page that exists.
          textFallback: listCommand(
            filter,
            current < pageCount ? current + 1 : current - 1,
          ),
        }
      : undefined;

  // Page controls come out of the same budget as everything else, and `degrade`
  // reserves them only where paging actually survives — so the verb has to be
  // asked for against what is LEFT. A platform too small to hold both keeps the
  // page controls and loses the button, because a page you cannot act on is
  // still better than a page you cannot leave. The verb is not lost with it:
  // its typed form joins the words instead, which is the floor this package
  // holds everywhere.
  const budget = Math.max(
    0,
    buttonBudget(ctx.caps) - (paging ? PAGE_CONTROL_SLOTS : 0),
  );
  const verb = itemVerb(row.m, row.status, linked.get(row.m.id), ctx.caps);
  if (verb && budget < 1) lines.push(verb.textFallback);

  return {
    text: lines.join("\n"),
    card: trackedCard(row.m, row.status, linked.get(row.m.id), filter),
    ...(verb && budget >= 1 ? { actions: [verb] } : {}),
    ...(paging ? { paging } : {}),
  };
}

/**
 * Nothing in the bucket that was asked for.
 *
 * The counts are the point. `/playlist list` answering "nothing on the go" to
 * somebody holding three unstarted titles and twelve finished ones has told
 * them their playlist is empty, which is false — and the `status` argument is
 * only discoverable if something says it out loud.
 */
function emptyBucket(
  filter: PlaylistFilter,
  counts: Record<MediaStatus, number>,
): Reply {
  const lead = copy.playlist.statusEmpty(filter.status);
  const line = otherBuckets(filter, counts);
  return { text: line ? `${lead} ${line}` : lead };
}

/** "3 not started · 2 caught up · 12 finished — /playlist list
 *  status:not-started opens those." Empty where there is nowhere else to go. */
function otherBuckets(
  filter: PlaylistFilter,
  counts: Record<MediaStatus, number>,
): string | null {
  const others = MEDIA_STATUSES.filter(
    (s) => s !== filter.status && counts[s] > 0,
  );
  if (others.length === 0) return null;
  // The door points at the FULLEST other bucket rather than the first: it is
  // the one most likely to be what they were looking for, and naming a bucket
  // of one when twelve sit beside it is a worse suggestion than no suggestion.
  const fullest = others.reduce((a, b) => (counts[b] > counts[a] ? b : a));
  const summary = copy.playlist.statusCounts(
    others.map((s) => ({
      word: copy.playlist.statusWord(s),
      count: counts[s],
    })),
  );
  return `${summary} — ${copy.playlist.statusDoor(
    listCommand({ status: fullest, kind: filter.kind }),
  )}`;
}

/**
 * Resolve one `pl:` cursor back into the filter it encodes.
 *
 * Null for anything this build cannot read — a bucket or kind that has left the
 * vocabulary, or a string somebody made up. The caller turns that into "that
 * button is from an older Pendi", which is exactly what it is.
 *
 * **The one-segment form is honoured too**, and deliberately: buttons drawn
 * before the carousel said `pl:<kind>` and meant an unfiltered list, so they
 * resolve to `status: "all"` — the shelf they were actually showing. Reading
 * them as `watching` would silently hand somebody a shorter list than the one
 * they were looking at when they pressed the button.
 */
export function parsePlaylistCursor(rest: string): PlaylistFilter | null {
  const sep = rest.indexOf(":");
  if (sep === -1) {
    const kind = parseKindSegment(rest);
    return kind === null ? null : { status: "all", ...kind };
  }
  const status = rest.slice(0, sep);
  const kind = parseKindSegment(rest.slice(sep + 1));
  if (kind === null) return null;
  if (status === ANY) return { status: "all", ...kind };
  return (MEDIA_STATUSES as readonly string[]).includes(status)
    ? { status: status as MediaStatus, ...kind }
    : null;
}

/** The kind half of a cursor: a `MediaKind`, or `*` for every kind. Null is
 *  "not a kind this build knows", which is a stale button. */
function parseKindSegment(seg: string): { kind?: string } | null {
  if (seg === ANY) return {};
  return (MediaKind.options as readonly string[]).includes(seg)
    ? { kind: seg }
    : null;
}

/**
 * The cursor a page button carries — see {@link PLAYLIST_LIST_CURSOR}.
 *
 * Exported so the budget assertion can enumerate every cursor the grammar can
 * produce and measure the longest, rather than a test re-spelling the format
 * and agreeing with a stale copy of it.
 */
export function cursorFor(filter: PlaylistFilter): string {
  const status = filter.status === "all" ? ANY : filter.status;
  return `${PLAYLIST_LIST_CURSOR}:${status}:${filter.kind ?? ANY}`;
}

/**
 * The typed form of one view — the door behind every page button, and behind
 * every "the rest of your playlist is over here" line.
 *
 * `status` is always spelled out, even where it matches the default. A line
 * somebody retypes should say what it does rather than relying on a default
 * that could change, and `/playlist list status:watching` is the sentence the
 * README asks a fallback to be.
 */
function listCommand(filter: PlaylistFilter, page?: number): string {
  const parts = [`/playlist list status:${filter.status}`];
  if (filter.kind) parts.push(`kind:${filter.kind}`);
  if (page != null && page > 1) parts.push(`page:${page}`);
  return parts.join(" ");
}

/**
 * The order a paged shelf needs.
 *
 * On `all`, bucket first — so the carousel runs from what you are doing to what
 * you have done rather than alphabetically through an enum, and the first page
 * is the useful one even with no filter. Then kind, because a mixed playlist
 * reads as sections; then alphabetical, which is what makes a paged list
 * navigable: you can guess roughly where something is before you turn to it.
 *
 * Every term is total and deterministic, so page four holds the same title
 * today and tomorrow. Within a filtered view the first term is constant and
 * falls away on its own — no branch needed.
 */
function compareRows(
  a: { m: TrackedMedia; status: MediaStatus },
  b: { m: TrackedMedia; status: MediaStatus },
): number {
  const sr = statusRank(a.status) - statusRank(b.status);
  if (sr !== 0) return sr;
  const kr = kindRank(a.m.kind) - kindRank(b.m.kind);
  if (kr !== 0) return kr;
  return a.m.title.localeCompare(b.m.title);
}

function kindRank(kind: string): number {
  const i = (MediaKind.options as readonly string[]).indexOf(kind);
  // A kind this build has no name for sorts last rather than first: it is the
  // one the reader is least likely to be looking for.
  return i === -1 ? MediaKind.options.length : i;
}

/** One tracked title as the carousel's card: its poster beside its words, its
 *  title pointing at wherever the provider says it lives. */
function trackedCard(
  m: TrackedMedia,
  status: MediaStatus,
  pursuit: Pursuit | undefined,
  filter: PlaylistFilter,
): BotCard {
  const fields: BotCardField[] = [
    { label: copy.playlist.kindLabel, value: copy.playlist.kindWord(m.kind) },
  ];
  // Which bucket, but only on the unfiltered view. On a filtered page every
  // card would carry the same word as the line above it, which is a row that
  // says nothing — and the file header's rule is that a field only ever carries
  // what the words do not.
  if (filter.status === "all") {
    fields.push({
      label: copy.playlist.statusLabel,
      value: copy.playlist.statusWord(status),
    });
  }
  const progress = progressValue(m, status, pursuit);
  if (progress) {
    fields.push({ label: copy.playlist.progressLabel, value: progress });
  }
  return {
    title: m.title,
    ...(m.url ? { url: m.url } : {}),
    fields,
    // A row of a list, said out loud rather than inferred. `text` here is the
    // heading over the shelf — "In your playlist — in progress · 19 titles" —
    // and folding that into the card would caption Frieren with it. The page
    // holds one card, which is exactly the case where guessing from
    // `image.prominence` used to break.
    role: "entry",
    // `hero`, because a carousel page holds exactly one title: there is no
    // column of rows for a small picture to keep aligned, and cover art is how
    // somebody recognises what they are looking at before they read a word of
    // it. A stacked list still wants `inset` — see `searchCard`, which takes
    // the prominence from its caller for that reason.
    ...(m.imageUrl
      ? {
          image: {
            url: m.imageUrl,
            prominence: "hero" as const,
            alt: m.title,
          },
        }
      : {}),
  };
}

/** One search hit as a card. `prominence` is the caller's, because one hit and
 *  a list of them want different amounts of room. */
function searchCard(
  hit: MediaSearchResult,
  prominence: "inset" | "hero",
): BotCard {
  return {
    title: hit.title,
    ...(hit.url ? { url: hit.url } : {}),
    ...(hit.subtitle ? { subtitle: hit.subtitle } : {}),
    fields: [
      {
        label: copy.playlist.kindLabel,
        value: copy.playlist.kindWord(hit.kind),
      },
      ...(hit.year ? [{ label: "Year", value: String(hit.year) }] : []),
    ],
    // An `inset` hit is one of several being offered, so it is a row and says
    // so; a `hero` is the single answer and keeps the default. The two callers
    // differ on exactly this, which is why the role rides with the prominence
    // rather than being inferred from it downstream.
    ...(prominence === "inset" ? { role: "entry" as const } : {}),
    ...(hit.imageUrl
      ? { image: { url: hit.imageUrl, prominence, alt: hit.title } }
      : {}),
  };
}

/**
 * Where this title has got to, in words.
 *
 * Three sources, because three kinds of thing are being counted. An episodic
 * row counts itself. A game counts through the pursuit that holds its hours.
 * A film that nobody has finished has no progress to report at all — there is
 * nothing between "watched" and "didn't", and an empty row is worse than no
 * row.
 */
function progressValue(
  m: TrackedMedia,
  status: MediaStatus,
  pursuit: Pursuit | undefined,
): string | undefined {
  if (status === "completed") return copy.playlist.progressFinished();

  if (EPISODIC.has(m.kind)) {
    if (status === "caught-up") return copy.playlist.progressCaughtUp();
    const seen = m.watchedEpisodes.length;
    const total = m.meta?.episodes;
    if (total) return copy.playlist.progressOf(seen, total);
    return seen > 0
      ? copy.playlist.progressSoFar(seen, m.kind)
      : copy.playlist.progressNone();
  }

  if (pursuit) {
    const { current, total, unit } = pursuit.progress;
    return total != null
      ? copy.playlist.pursuitProgressOf(current, total, unit)
      : copy.playlist.pursuitProgressSoFar(current, unit);
  }
  return status === "not-started" ? copy.playlist.progressNone() : undefined;
}

/**
 * The one verb this title deserves — the whole reason a page holds one card.
 *
 * Three answers, and which one you get is a fact about the THING rather than
 * about what the rest of the page happened to need:
 *
 * - **Episodic** — `+1 ep`, or `+1 ch` for a manga. Offered on a caught-up row
 *   too, and that is deliberate: "caught up" here is measured against the total
 *   this row was told about, so a weekly show may well have aired past it. If
 *   it hasn't, `markNextEpisode` says "you're caught up on X" by name, which is
 *   a better answer than a missing button.
 * - **Counted in time** — the pursuit's own log form, in the pursuit's own unit.
 *   This is the affordance a shared button row could never offer, and the one
 *   the developer went looking for: a game gets "Log hours", not `+1 ep`.
 *   `progress.pick` re-resolves the pursuit before asking, so a renamed or
 *   finished one answers honestly instead of writing to a stale id.
 * - **Counted in time, but not counted YET** — "Start counting", which promotes
 *   the title to a pursuit in one tap. This is the half that used to be a
 *   sentence: a game nothing tracks is the COMMON case for a game somebody just
 *   added, so making the developer type a command first to reach the button
 *   they wanted would have left the original complaint standing. The label
 *   names no unit because the endpoint derives it.
 * - **Nothing** — a finished title, or one whose pursuit is shelved. A shelved
 *   pursuit is still counting the title; it simply is not taking logs today,
 *   and re-promoting it is not the answer.
 *
 * Only an ACTIVE pursuit gets the log button, because `/progress` collects
 * active pursuits alone — drawing one for a shelved pursuit would produce a
 * button whose own handler cannot find what it points at.
 */
function itemVerb(
  m: TrackedMedia,
  status: MediaStatus,
  pursuit: Pursuit | undefined,
  caps: ReplyCapabilities,
): BotButton | null {
  if (status === "completed") return null;

  if (EPISODIC.has(m.kind)) return episodeButton(m, caps);

  if (!pursuit) {
    return {
      label: subjectLabel(
        copy.playlist.startCountingButton(),
        m.title,
        capLimit(caps, "labelChars"),
      ),
      style: "secondary",
      action: { kind: "playlist.pursue", mediaId: m.id },
      textFallback: `/playlist pursue ${m.title}`,
    };
  }

  if (pursuit.status === "active") {
    return {
      label: subjectLabel(
        copy.playlist.logButton(pursuit.progress.unit),
        m.title,
        capLimit(caps, "labelChars"),
      ),
      style: "secondary",
      action: { kind: "progress.pick", subject: "pursuit", id: pursuit.id },
      // `/progress` resolves this by name, and `collectTargets` deliberately
      // drops the playlist row for a title whose pursuit is already listed —
      // otherwise the pursuit and the media row share a title, `matchByName`
      // returns two exact hits, and the picker it opens offers this very
      // command again. See the note there: a fallback that loops is not a door.
      textFallback: `/progress target:${m.title}`,
    };
  }
  return null;
}

const epArgs = z.object({
  title: arg.string({
    desc: "Which title — part of the name is enough",
    min: 1,
  }),
});

/**
 * The typed door onto the `+1 ep` button.
 *
 * Every button in this package needs one: a text-only surface has no buttons,
 * so an affordance reachable only by tapping is a feature that silently does
 * not exist there. This runs the same `markNextEpisode` the button does, so the
 * two can never mean different things.
 */
const ep = defineSubcommand({
  name: "ep",
  // The NAME stays `ep`: it is syntax, and `/playlist ep <title>` is the typed
  // door every button falls back to. The description is prose, and prose that
  // says "episode" describes a command that also marks chapters.
  description: "Mark the next one of something you're watching or reading",
  args: epArgs,
  async handler(ctx, a): Promise<Reply> {
    const watching = (await ctx.api.getTrackedMedia()).filter(
      (m) => EPISODIC.has(m.kind) && !m.completedAt,
    );
    if (watching.length === 0) return { text: copy.playlist.nothingEpisodic() };

    const hit = matchByName(watching, a.title, (m) => m.title);
    if (hit.kind === "one") return markNextEpisode(ctx, hit.item.id);
    if (hit.kind === "many") {
      return {
        text: copy.playlist.ambiguous(a.title),
        choices: {
          placeholder: copy.playlist.episodePlaceholder,
          options: hit.items.map((m) => episodeOption(m, ctx.caps)),
        },
      };
    }
    return { text: copy.playlist.notWatching(a.title) };
  },
});

const pursueArgs = z.object({
  title: arg.string({
    desc: "Which title — part of the name is enough",
    min: 1,
  }),
});

/**
 * `/playlist pursue` — start counting your time on something.
 *
 * The manual door onto the thing that makes "Log hours" possible at all. A game
 * sitting in a playlist has nowhere to put an hour: hours live on a pursuit,
 * and a tracked title only has one once it has been promoted. This is that
 * promotion, as a command somebody can type — which is what "AI is a feature,
 * never a gate" requires of any capability, and what the text tier requires of
 * any affordance.
 *
 * Promotion is idempotent on the server (`byMediaId` returns the pursuit that
 * already exists rather than making a second), so running this twice is safe.
 * We look first anyway, because "already on your shelf" is a more useful answer
 * than a confirmation of something that didn't happen.
 */
const pursue = defineSubcommand({
  name: "pursue",
  description: "Start counting your time on something in your playlist",
  args: pursueArgs,
  async handler(ctx, a): Promise<Reply> {
    const [all, pursuits] = await Promise.all([
      ctx.api.getTrackedMedia(),
      ctx.api.getPursuits().catch(() => [] as Pursuit[]),
    ]);
    const hit = matchByName(all, a.title, (m) => m.title);
    if (hit.kind === "none") {
      return { text: copy.playlist.notInPlaylist(a.title) };
    }
    if (hit.kind === "many") {
      // A picker, because promoting DOES have an action of its own.
      //
      // This branch used to say the opposite — "promoting carries no action of
      // its own, so a picker would be a menu whose rows do nothing" — and the
      // same file disproved it forty lines up: `itemVerb` draws a "Start
      // counting" button carrying exactly `{ kind: "playlist.pursue", mediaId }`
      // with exactly the `textFallback` this branch was printing as a line to
      // retype. One verb per row, and an action that carries the whole payload,
      // is the shape a select is for.
      return {
        text: copy.playlist.ambiguous(a.title),
        choices: {
          placeholder: copy.playlist.pursuePlaceholder,
          options: hit.items.map(
            (m): BotChoiceOption => ({
              label: elideMiddle(m.title, capLimit(ctx.caps, "labelChars")),
              // The kind is what tells two same-named rows apart, and it is
              // what the title alone could not say.
              description: copy.playlist.kindWord(m.kind),
              action: { kind: "playlist.pursue", mediaId: m.id },
              textFallback: `/playlist pursue ${m.title}`,
            }),
          ),
        },
      };
    }

    return promoteMedia(
      ctx,
      hit.item,
      pursuitsByMedia(pursuits).get(hit.item.id),
    );
  },
});

/**
 * Promote a title, or say it is already promoted — then offer the log.
 *
 * The one place the promotion happens, shared by `/playlist pursue` and the
 * "Start counting" button, so the typed door and the tap cannot come to mean
 * two different things. `existing` is what the caller already read; passing it
 * in rather than re-fetching keeps the button's path to one extra request.
 */
export async function promoteMedia(
  ctx: BotCtx,
  media: TrackedMedia,
  existing: Pursuit | undefined,
): Promise<Reply> {
  const pursuit =
    existing ?? (await ctx.api.promoteMediaToPursuit({ mediaId: media.id }));
  const text = existing
    ? copy.playlist.alreadyPursued(media.title, pursuit.progress.unit)
    : copy.playlist.pursued(media.title, pursuit.progress.unit);
  // Classified rather than assumed. Hardcoding "watching" here handed a
  // FINISHED manga a `+1 ch` button that wrote a fresh episode onto a row with
  // `completedAt` set — while the carousel drew nothing for the same title and
  // the button's own `/playlist ep` door refused it. Three surfaces, two
  // answers; asking the same function they all ask is what keeps them one.
  const verb = itemVerb(
    media,
    classifyMedia(media, pursuit),
    pursuit,
    ctx.caps,
  );
  return { text, ...(verb ? { actions: [verb] } : {}) };
}

/**
 * Mark the next unwatched episode.
 *
 * Re-reads the row first and derives "next" from what is stored, so two taps
 * from two devices advance to two different episodes rather than both writing
 * the same one. `captureDay` is passed explicitly in the PERSON's zone —
 * `updateTrackedMedia` otherwise stamps the CLIENT HOST's local day, which for
 * a bot on a server in another timezone would file the episode under the wrong
 * calendar day in their "episodes per day" view.
 */
export async function markNextEpisode(
  ctx: BotCtx,
  mediaId: string,
): Promise<Reply> {
  const current = (await ctx.api.getTrackedMedia()).find(
    (m) => m.id === mediaId,
  );
  if (!current) return { text: copy.playlist.expired() };

  const total = current.meta?.episodes ?? undefined;
  const next = nextEpisode(current);
  if (total != null && next > total) {
    return { text: copy.playlist.allWatched(current.title) };
  }

  const updated = await ctx.api.updateTrackedMedia(mediaId, {
    watchedEpisodes: [...current.watchedEpisodes, next].sort((a, b) => a - b),
    captureDay: ctx.zone.today(),
  });

  return {
    text: copy.playlist.episodeLogged(updated.title, next, updated.kind),
    ...(updated.completedAt
      ? {}
      : { actions: [episodeButton(updated, ctx.caps)] }),
  };
}

function episodeButton(m: TrackedMedia, caps: ReplyCapabilities): BotButton {
  return {
    label: subjectLabel(
      copy.playlist.episodeButton(m.kind),
      m.title,
      capLimit(caps, "labelChars"),
    ),
    style: "secondary",
    action: { kind: "playlist.ep", mediaId: m.id },
    textFallback: `/playlist ep ${m.title}`,
  };
}

function episodeOption(
  m: TrackedMedia,
  caps: ReplyCapabilities,
): BotChoiceOption {
  return {
    // Elided from the middle for the same reason the button is: two rows of a
    // picker that read the same are worse than either of them.
    label: elideMiddle(m.title, capLimit(caps, "labelChars")),
    description: `Next: ${nextEpisode(m)}`,
    action: { kind: "playlist.ep", mediaId: m.id },
    textFallback: `/playlist ep ${m.title}`,
  };
}

function describe(hit: MediaSearchResult): string {
  const bits = [hit.kind, hit.year ? String(hit.year) : null].filter(Boolean);
  return `${hit.title} (${bits.join(", ")})`;
}

function describeShort(hit: MediaSearchResult): string {
  return [hit.kind, hit.year ? String(hit.year) : null]
    .filter(Boolean)
    .join(" · ");
}

export const playlistCommand: CommandSpec = {
  name: "playlist",
  description: "Queue and browse the things you're watching and reading",
  subcommands: [add, list, ep, pursue],
};
