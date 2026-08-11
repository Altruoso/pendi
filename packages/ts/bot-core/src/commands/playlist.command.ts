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
// ── Why this list PAGES rather than overflowing ─────────────────────────────
//
// Cards past `limits.cards` do not vanish — `degrade` moves them to a follow-up
// message. But the BUTTONS stay on the first message, so a title's `+1 ep`
// button ends up on a different message from the title it belongs to. That is
// the confusion the developer met head-on, and a page is the fix: a page never
// exceeds what one message can draw, so a row and its button are always looking
// at each other.

import { z } from "zod";
import {
  MediaKind,
  type MediaSearchResult,
  type TrackedMedia,
} from "@pendi/types";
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

/** Kinds that advance one unit at a time, and so get a `+1 ep` affordance. A
 *  film has nothing to increment. */
const EPISODIC = new Set(["anime", "tv", "manga", "webtoon", "fiction"]);

const KIND_CHOICES = MediaKind.options as unknown as [string, ...string[]];

/**
 * The cursor prefix that says "this page belongs to `/playlist list`".
 *
 * A `page.turn` cursor is opaque to the core, so its grammar is entirely ours:
 * `pl:<kind>`, where the kind is a `MediaKind` or `*` for the unfiltered list.
 * Ten characters at the very worst (`pl:webtoon`), against the 79 that
 * `pageCursorBudget(DISCORD_LIMITS.actionIdChars)` allows and the 47 a caller
 * with no platform in hand gets — so a page button encodes inline and keeps
 * working forever, rather than spilling into the pending store to expire on a
 * TTL. Paging is exactly the feature people scroll back to.
 *
 * The page number is NOT in here: it rides on the action itself, so one cursor
 * serves every page of one list and the same string can be drawn on every
 * button in the row.
 */
export const PLAYLIST_LIST_CURSOR = "pl";

/** The cursor's "no filter" value. Not the empty string: `decodeAction` refuses
 *  an empty cursor field, so the unfiltered list has to say so out loud. */
const ALL_KINDS = "*";

/**
 * How far a typed `page:` may reach.
 *
 * Four digits, matching the reserve `pageCursorBudget` measures against. A
 * bigger number would encode into a button id one character longer than the
 * budget it was checked for.
 */
const MAX_PAGE = 9999;

/**
 * How many titles a page holds when the platform has not said how many it can
 * draw.
 *
 * Five, and the figure is counted rather than borrowed. A tracked title folded
 * through `cardToLines` is up to five lines — title, `Kind`, `Progress`, the
 * link, the poster — so ten of them is a fifty-line message before the lead
 * line and the per-row fallbacks. That is the same wall the developer
 * complained about, relocated to the poorest surface. `/todo list`'s ten is not
 * a precedent for this: a to-do folds to ONE line.
 */
const TEXT_PAGE_SIZE = 5;

/**
 * How many titles ride on one page.
 *
 * One title is one card, so the ceiling is what the platform says it will draw:
 * a page bigger than that spills into follow-up messages, which is the exact
 * failure paging exists to prevent.
 *
 * Two cases where that number is not available, and both fall back:
 *
 * - **The platform declared no `limits`.** `capLimit` would answer 1, out of
 *   `CONSERVATIVE_LIMITS` — which is right as "an id that fits here fits
 *   everywhere" and absurd as a page size, because a forty-title playlist
 *   becomes forty pages of one card. An adapter that declares nothing gets a
 *   readable page instead — and, if it really does draw a single card, FOUR
 *   follow-up messages behind it, since `degrade` chunks the overflow by that
 *   same limit of one. Five messages a page against forty single-card pages is
 *   the better of two bad answers, and neither is good: it is the reason the
 *   README asks every adapter to supply `limits`.
 * - **The tier is `text`.** There `degrade` draws no cards at all — it folds
 *   each into words — so a declared card ceiling describes nothing that is
 *   being drawn, and the readable-length figure is the honest one.
 */
function pageSizeFor(caps: ReplyCapabilities): number {
  if (caps.limits?.cards == null || caps.tier === "text") {
    return TEXT_PAGE_SIZE;
  }
  return capLimit(caps, "cards");
}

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
        // than the inset a row of ten would need.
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
  handler: (ctx, args) => renderPlaylistPage(ctx, args.kind, args.page ?? 1),
});

/**
 * One page of the playlist, one card per title.
 *
 * The single renderer behind both doors — the typed `/playlist list page:2` and
 * the page button — so a page reached by tapping and a page reached by typing
 * cannot drift into two different lists.
 */
export async function renderPlaylistPage(
  ctx: BotCtx,
  kind: string | undefined,
  page: number,
): Promise<Reply> {
  const all = await ctx.api.getTrackedMedia();
  // Copied before sorting: `sort` is in place, and the unfiltered branch would
  // otherwise reorder the caller's own array as a side effect of reading it.
  const items = [...(kind ? all.filter((m) => m.kind === kind) : all)].sort(
    byKindThenTitle,
  );
  if (items.length === 0) {
    return {
      text: kind
        ? copy.playlist.listEmptyKind(copy.playlist.kindWord(kind))
        : copy.playlist.listEmpty(),
    };
  }

  const size = pageSizeFor(ctx.caps);
  const pageCount = Math.max(1, Math.ceil(items.length / size));
  // A page past the end is not an error. The list shrinks — something gets
  // finished, or filtered out — and a button drawn last week points at a page
  // that has since stopped existing. Showing the last page is the useful
  // answer, and the header says which page it is, so nobody is left believing
  // they are somewhere they aren't.
  const current = Math.min(Math.max(1, Math.floor(page)), pageCount);
  const shown = items.slice((current - 1) * size, current * size);

  const cards = shown.map(trackedCard);
  const reply: Reply = {
    text: copy.playlist.listHeader(
      shown.length,
      items.length,
      kind ? copy.playlist.kindWord(kind) : undefined,
    ),
    card: cards[0],
    ...(cards.length > 1 ? { cards: cards.slice(1) } : {}),
  };

  if (pageCount > 1) {
    reply.paging = {
      page: current,
      pageCount,
      cursor: `${PLAYLIST_LIST_CURSOR}:${kind ?? ALL_KINDS}`,
      // The next page where there is one, the previous where there isn't —
      // this line is the ONLY way to turn a page on a surface with no buttons,
      // so it has to name a page that exists.
      textFallback: pageCommand(
        kind,
        current < pageCount ? current + 1 : current - 1,
      ),
    };
  }

  const episodic = shown.filter((m) => EPISODIC.has(m.kind) && !m.completedAt);
  if (episodic.length > 0) {
    // Page controls come out of the same budget as everything else, and
    // `degrade` reserves them only where paging actually survives. So the
    // few→buttons / many→select fork has to ask the same question `degrade` is
    // about to: a fork that ignored the reservation would emit two buttons more
    // than fit, and watch them overflow onto a message of their own.
    const budget = Math.max(
      0,
      buttonBudget(ctx.caps) - (reply.paging ? PAGE_CONTROL_SLOTS : 0),
    );
    if (episodic.length <= budget) {
      reply.actions = episodic.map((m) => episodeButton(m, ctx.caps));
    } else {
      reply.choices = {
        placeholder: copy.playlist.episodePlaceholder,
        options: episodic.map((m) => episodeOption(m, ctx.caps)),
      };
    }
  }

  return reply;
}

/**
 * Resolve one `pl:` cursor back into the filter it encodes.
 *
 * Null for anything this build cannot read — a kind that has left the enum, or
 * a string somebody made up. The caller turns that into "that button is from an
 * older Pendi", which is exactly what it is.
 */
export function parsePlaylistCursor(rest: string): { kind?: string } | null {
  if (rest === ALL_KINDS) return {};
  return (MediaKind.options as readonly string[]).includes(rest)
    ? { kind: rest }
    : null;
}

/** The typed form of one page — the door behind every page button. */
function pageCommand(kind: string | undefined, page: number): string {
  return `/playlist list${kind ? ` kind:${kind}` : ""} page:${page}`;
}

/**
 * The order a paged list needs.
 *
 * Grouped by kind, because a mixed playlist reads as sections rather than as
 * one undifferentiated column — the shape this command already had, kept.
 * Within a kind, unfinished before finished (a title you have already watched
 * should not push a half-watched one onto page two), then alphabetical, which
 * is what makes a paged list navigable: you can guess which page something is
 * on before you turn to it.
 *
 * Kinds run in the enum's own order rather than in the order rows happen to
 * arrive, so page one holds the same titles today and tomorrow.
 */
function byKindThenTitle(a: TrackedMedia, b: TrackedMedia): number {
  const ka = kindRank(a.kind);
  const kb = kindRank(b.kind);
  if (ka !== kb) return ka - kb;
  const fa = a.completedAt ? 1 : 0;
  const fb = b.completedAt ? 1 : 0;
  if (fa !== fb) return fa - fb;
  return a.title.localeCompare(b.title);
}

function kindRank(kind: string): number {
  const i = (MediaKind.options as readonly string[]).indexOf(kind);
  // A kind this build has no name for sorts last rather than first: it is the
  // one the reader is least likely to be looking for.
  return i === -1 ? MediaKind.options.length : i;
}

/** One tracked title as a row: its poster beside its words, its title pointing
 *  at wherever the provider says it lives. */
function trackedCard(m: TrackedMedia): BotCard {
  const fields: BotCardField[] = [
    { label: copy.playlist.kindLabel, value: copy.playlist.kindWord(m.kind) },
  ];
  const progress = progressValue(m);
  if (progress) {
    fields.push({ label: copy.playlist.progressLabel, value: progress });
  }
  return {
    title: m.title,
    ...(m.url ? { url: m.url } : {}),
    fields,
    // `inset`, always: ten heroes are not a list any more, they are ten posters
    // with captions.
    ...(m.imageUrl
      ? {
          image: {
            url: m.imageUrl,
            prominence: "inset" as const,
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
    ...(hit.imageUrl
      ? { image: { url: hit.imageUrl, prominence, alt: hit.title } }
      : {}),
  };
}

/**
 * Where this title has got to, in words.
 *
 * Absent for a film nobody has finished — there is no progress to report on a
 * thing you either watched or didn't, and an empty row is worse than no row.
 */
function progressValue(m: TrackedMedia): string | undefined {
  if (m.completedAt) return copy.playlist.progressFinished();
  if (!EPISODIC.has(m.kind)) return undefined;
  const seen = m.watchedEpisodes.length;
  const total = m.meta?.episodes;
  if (total) return copy.playlist.progressOf(seen, total);
  return seen > 0
    ? copy.playlist.progressSoFar(seen, m.kind)
    : copy.playlist.progressNone();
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

/** The lowest positive number not already marked — so a gap left by watching
 *  out of order is offered again rather than skipped past. */
function nextEpisode(m: TrackedMedia): number {
  const seen = new Set(m.watchedEpisodes);
  let n = 1;
  while (seen.has(n)) n++;
  return n;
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
  subcommands: [add, list, ep],
};
