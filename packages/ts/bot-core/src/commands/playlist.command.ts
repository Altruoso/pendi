// `/playlist` — queue something, and mark off what you watched. Where a reply's
// answer goes, and why this list is a carousel of one, are docs/BOT.md § "The
// reply model".
//
// The add flow is the one place in the package that caches domain data on
// purpose, and the distinction is worth keeping: a search hit is a provider's
// ANSWER, not state anybody can change behind us, so parking it in the pending
// store and carrying a nonce costs at worst "run the search again". The `+1 ep`
// button carries an id and re-reads, because watch progress IS state and a
// snapshot of it writes yesterday's episode count over today's.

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

/** The four buckets plus the escape hatch. `all` is spelled out rather than
 *  being the absent case, so "show me everything" is something a person can ASK
 *  for rather than get by deleting an argument. */
const STATUS_CHOICES = [...MEDIA_STATUSES, "all"] as unknown as [
  string,
  ...string[],
];

/** The cursor's "every bucket" / "every kind" value. Not the empty string:
 *  `decodeAction` refuses an empty cursor field, and a two-segment grammar with
 *  an empty segment is one truncation away from being unreadable. */
const ANY = "*";

/**
 * The cursor prefix that says "this page belongs to `/playlist list`". The
 * grammar is entirely ours, the core never parsing it: `pl:<status>:<kind>`,
 * either segment `*` for "every".
 *
 * **Twenty-two characters at the very worst** (`pl:not-started:webtoon`),
 * against the 47 a caller with no platform in hand gets — playlist.test.ts
 * measures the longest the grammar can produce, so a fifth bucket cannot
 * quietly push it over. Inside the budget a page button encodes INLINE and
 * keeps working forever rather than spilling to a store entry with a TTL.
 *
 * The page number is not in here: it rides on the action, so one cursor serves
 * every page and the same string can be drawn on every button in the row.
 */
export const PLAYLIST_LIST_CURSOR = "pl";

/** How far a typed `page:` may reach. Four digits, matching the reserve
 *  `pageCursorBudget` measures against — a bigger number encodes into a button
 *  id one character longer than the budget it was checked for. */
const MAX_PAGE = 9999;

/** How many titles ride on one page. Named because three things divide by it,
 *  and a carousel that pages by one while counting by another skips titles.
 *  Deliberately NOT `limits.cards`: the point is not "as many as fit" but
 *  "exactly one, so the buttons belong to it". */
const PAGE_SIZE = 1;

/** Below this, the lead line also names the other buckets and their counts — a
 *  shelf that short is one somebody is about to run out of, and the argument
 *  that reaches the rest should not wait for empty to introduce itself. */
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
        // The card IS the answer here, so it keeps the default `answer` role
        // and lets a rich adapter fold these words inside it.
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

    // One nonce each, so whichever the person picks is the exact hit they were
    // shown rather than a re-run of the search. Bounded BEFORE the loop, not by
    // `degrade` after it: every hit offered costs a pending-store entry.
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

    // A SEPARATE and smaller cap from the options', deliberately: a card is
    // decoration and an option is a door, so clamping them together drops
    // fifteen ways to pick a film to avoid fifteen bare rows.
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
    // A default rather than an optional, so the answer to a bare `/playlist
    // list` is stated here once instead of re-defaulted by each caller.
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
 * One page of the playlist: one title, with the verb that fits it. The single
 * renderer behind BOTH doors — the typed `page:2` and the Next button — so the
 * two cannot drift into two different lists.
 *
 * A pursuits failure degrades to "no pursuits" rather than failing the page:
 * the shelf is still worth showing without the hours a game is counted in.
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
  // Nothing under this KIND is a different sentence from nothing in this
  // BUCKET, and saying the second sends somebody looking for rows that were
  // never there.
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
  // A page past the end is not an error: the list shrinks and a button drawn
  // last week points at a page that has stopped existing. The last page is the
  // useful answer, and `pagePosition` says which page it actually is.
  const current = Math.min(Math.max(1, Math.floor(page)), pageCount);
  const row = rows[(current - 1) * PAGE_SIZE];

  const lines = [
    copy.playlist.listHeader(
      copy.playlist.statusWord(filter.status),
      rows.length,
      filter.kind ? copy.playlist.kindWord(filter.kind) : undefined,
    ),
  ];
  // A short shelf introduces the rest of the playlist; a long one doesn't, the
  // same summary on every page of nineteen being noise.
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
          // The ONLY way to turn a page on a surface with no buttons, so it
          // has to name a page that exists.
          textFallback: listCommand(
            filter,
            current < pageCount ? current + 1 : current - 1,
          ),
        }
      : undefined;

  // Page controls come out of the same budget, so the verb is asked for against
  // what is LEFT: a platform too small for both keeps the controls, because a
  // page you cannot act on beats a page you cannot leave. The verb is not lost
  // with it — its typed form joins the words instead.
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

/** Nothing in the bucket that was asked for. **The counts are the point:**
 *  answering "nothing on the go" to somebody holding twelve finished titles
 *  tells them their playlist is empty, which is false. */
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
  // The FULLEST other bucket rather than the first: naming a bucket of one when
  // twelve sit beside it is a worse suggestion than no suggestion.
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
 * Resolve one `pl:` cursor back into the filter it encodes. Null for anything
 * this build cannot read, which the caller turns into "that button is from an
 * older Pendi".
 *
 * **The one-segment form `pl:<kind>` is honoured too**, and means an UNFILTERED
 * list: reading those buttons as `watching` hands somebody a shorter list than
 * the one they were looking at when they pressed.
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

/** The kind half of a cursor. Null is "not a kind this build knows", which is a
 *  stale button. */
function parseKindSegment(seg: string): { kind?: string } | null {
  if (seg === ANY) return {};
  return (MediaKind.options as readonly string[]).includes(seg)
    ? { kind: seg }
    : null;
}

/** The cursor a page button carries ({@link PLAYLIST_LIST_CURSOR}). Exported so
 *  the budget assertion enumerates cursors this function produces rather than
 *  re-spelling the format and agreeing with a stale copy of it. */
export function cursorFor(filter: PlaylistFilter): string {
  const status = filter.status === "all" ? ANY : filter.status;
  return `${PLAYLIST_LIST_CURSOR}:${status}:${filter.kind ?? ANY}`;
}

/** The typed form of one view. `status` is always spelled out, even where it
 *  matches the default: a line somebody retypes should say what it does rather
 *  than rely on a default that could change. */
function listCommand(filter: PlaylistFilter, page?: number): string {
  const parts = [`/playlist list status:${filter.status}`];
  if (filter.kind) parts.push(`kind:${filter.kind}`);
  if (page != null && page > 1) parts.push(`page:${page}`);
  return parts.join(" ");
}

/**
 * The order a paged shelf needs: bucket, then kind, then alphabetical — so an
 * unfiltered carousel runs from what you are doing to what you have done, and a
 * paged list stays navigable because you can guess where something is before
 * turning to it.
 *
 * Every term is total and deterministic, so page four holds the same title
 * today and tomorrow. In a filtered view the first term is constant and falls
 * away on its own.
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
  // A kind this build has no name for sorts last: it is the one the reader is
  // least likely to be looking for.
  return i === -1 ? MediaKind.options.length : i;
}

/** One tracked title as the carousel's card. */
function trackedCard(
  m: TrackedMedia,
  status: MediaStatus,
  pursuit: Pursuit | undefined,
  filter: PlaylistFilter,
): BotCard {
  const fields: BotCardField[] = [
    { label: copy.playlist.kindLabel, value: copy.playlist.kindWord(m.kind) },
  ];
  // Only on the unfiltered view: on a filtered page every card carries the same
  // word as the line above it, and a field may only carry what the words do not
  // (docs/BOT.md § "The reply model").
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
    // Said out loud rather than inferred: `text` is the heading over the shelf,
    // and folding it into the card would caption Frieren with it. A page of one
    // card is exactly where a guess from `image.prominence` breaks.
    role: "entry",
    // `hero`, because a carousel page holds exactly one title — no column of
    // rows for a small picture to stay aligned with. A stacked list still wants
    // `inset`; see `searchCard`, which takes prominence from its caller.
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
    // An `inset` hit is one of several, so it is a row and says so; a `hero` is
    // the single answer and keeps the default. The role rides WITH the
    // prominence rather than being inferred from it downstream.
    ...(prominence === "inset" ? { role: "entry" as const } : {}),
    ...(hit.imageUrl
      ? { image: { url: hit.imageUrl, prominence, alt: hit.title } }
      : {}),
  };
}

/** Where this title has got to. Three sources for three kinds of thing: an
 *  episodic row counts itself, a game counts through its pursuit's hours, and a
 *  film has nothing between "watched" and "didn't" — where an empty row would
 *  be worse than no row. */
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
 * Which one you get is a fact about the THING, not about what the rest of the
 * page happened to need:
 *
 * - **Episodic** — `+1 ep` / `+1 ch`, offered on a caught-up row too, because
 *   "caught up" is measured against the total this row was told about and a
 *   weekly show may have aired past it. If it hasn't, `markNextEpisode` says
 *   "you're caught up on X" by name, which beats a missing button.
 * - **Counted in time** — the pursuit's own log form, in its own unit.
 *   `progress.pick` re-resolves the pursuit before asking, so a renamed or
 *   finished one answers honestly instead of writing to a stale id.
 * - **Counted in time, not counted YET** — "Start counting", promoting in one
 *   tap. The label names no unit because the endpoint derives it.
 * - **Nothing** — finished, or a SHELVED pursuit: that is still counting the
 *   title and simply not taking logs today, so re-promoting is not the answer.
 *
 * Only an ACTIVE pursuit gets the log button, because `/progress` collects
 * active pursuits alone and a button whose handler cannot find what it points
 * at is worse than none.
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
      // `collectTargets` drops the playlist row for a title whose pursuit is
      // already listed; without that, `matchByName` returns two exact hits and
      // the picker offers this very command again. A fallback that loops is
      // not a door.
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

/** The typed door onto the `+1 ep` button — every button in this package needs
 *  one, an affordance reachable only by tapping being a feature that silently
 *  does not exist on a text-only surface. Runs the same `markNextEpisode`. */
const ep = defineSubcommand({
  name: "ep",
  // The NAME stays `ep`: it is syntax, and the typed door every button falls
  // back to. The description is prose, and prose saying "episode" describes a
  // command that also marks chapters.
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
 * `/playlist pursue` — the manual door onto what makes "Log hours" possible: a
 * game in a playlist has nowhere to put an hour until it is promoted.
 *
 * Promotion is idempotent on the server (`byMediaId` returns the pursuit that
 * already exists), so running this twice is safe. We look first anyway, because
 * "already being counted" is more useful than a confirmation of something that
 * didn't happen.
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
      // A picker, because promoting HAS an action of its own: `itemVerb` draws
      // a button carrying exactly `{ kind: "playlist.pursue", mediaId }`. One
      // verb per row and an action carrying the whole payload is what a select
      // is for.
      return {
        text: copy.playlist.ambiguous(a.title),
        choices: {
          placeholder: copy.playlist.pursuePlaceholder,
          options: hit.items.map(
            (m): BotChoiceOption => ({
              label: elideMiddle(m.title, capLimit(ctx.caps, "labelChars")),
              // The kind is what tells two same-named rows apart.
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

/** Promote a title, or say it is already promoted — then offer the log. The one
 *  place it happens, shared by `/playlist pursue` and the "Start counting"
 *  button. `existing` is what the caller already read. */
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
  // Classified rather than assumed: hardcoding "watching" hands a FINISHED
  // manga a `+1 ch` button that writes onto a row with `completedAt` set, while
  // the carousel draws nothing and `/playlist ep` refuses it. Three surfaces,
  // one answer, because they ask the same function.
  const verb = itemVerb(
    media,
    classifyMedia(media, pursuit),
    pursuit,
    ctx.caps,
  );
  return { text, ...(verb ? { actions: [verb] } : {}) };
}

/**
 * Mark the next unwatched episode. Re-reads first and derives "next" from what
 * is STORED, so two taps from two devices advance to two different episodes.
 *
 * `captureDay` is passed explicitly in the PERSON's zone: `updateTrackedMedia`
 * otherwise stamps the client HOST's local day, filing the episode under the
 * wrong calendar day for a bot running in another timezone.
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
    // Elided from the middle: two rows of a picker that read the same are
    // worse than either of them.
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
