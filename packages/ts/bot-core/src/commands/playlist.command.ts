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

import { z } from "zod";
import {
  MediaKind,
  type MediaSearchResult,
  type TrackedMedia,
} from "@pendi/types";
import { arg } from "../args";
import { copy } from "../copy";
import { matchByName } from "../match";
import { defineSubcommand } from "../spec";
import type { CommandSpec } from "../spec";
import { buttonBudget, capLimit } from "../replies";
import type { BotButton, BotChoiceOption, Reply } from "../replies";
import type { BotCtx } from "../ctx";

/** Kinds that advance one unit at a time, and so get a `+1 ep` affordance. A
 *  film has nothing to increment. */
const EPISODIC = new Set(["anime", "tv", "manga", "webtoon", "fiction"]);

const KIND_CHOICES = MediaKind.options as unknown as [string, ...string[]];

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
        card: {
          title: hit.title,
          ...(hit.subtitle ? { subtitle: hit.subtitle } : {}),
          fields: [
            { label: "Kind", value: hit.kind },
            ...(hit.year ? [{ label: "Year", value: String(hit.year) }] : []),
          ],
        },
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
    const options: BotChoiceOption[] = [];
    for (const hit of results.slice(0, capLimit(ctx.caps, "choiceOptions"))) {
      const nonce = await ctx.store.put(hit);
      options.push({
        label: hit.title,
        description: describeShort(hit),
        action: { kind: "media.track", nonce },
        textFallback: `/playlist add ${hit.title}`,
      });
    }
    return {
      text: `A few matches for "${args.query}":`,
      choices: { placeholder: copy.playlist.pickPlaceholder, options },
    };
  },
});

const listArgs = z.object({
  kind: arg
    .choice({ desc: "Only show one kind", choices: KIND_CHOICES })
    .optional(),
});

const list = defineSubcommand({
  name: "list",
  description: "See what's in your playlist",
  args: listArgs,
  async handler(ctx, args): Promise<Reply> {
    const all = await ctx.api.getTrackedMedia();
    const items = args.kind ? all.filter((m) => m.kind === args.kind) : all;
    if (items.length === 0) return { text: copy.playlist.listEmpty() };

    // Grouped by kind so a mixed playlist reads as sections rather than as one
    // undifferentiated column.
    const byKind = new Map<string, TrackedMedia[]>();
    for (const m of items) {
      const bucket = byKind.get(m.kind) ?? [];
      bucket.push(m);
      byKind.set(m.kind, bucket);
    }

    const lines: string[] = [copy.playlist.listHeader()];
    for (const [kind, group] of byKind) {
      lines.push(`\n${kind}`);
      for (const m of group) lines.push(`• ${m.title}${progressNote(m)}`);
    }

    const episodic = items.filter(
      (m) => EPISODIC.has(m.kind) && !m.completedAt,
    );
    const reply: Reply = { text: lines.join("\n") };
    if (episodic.length > 0 && episodic.length <= buttonBudget(ctx.caps)) {
      reply.actions = episodic.map(episodeButton);
    } else if (episodic.length > 0) {
      reply.choices = {
        placeholder: "Mark an episode",
        options: episodic.map((m) => episodeOption(m)),
      };
    }
    return reply;
  },
});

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
  description: "Mark the next episode of something you're watching",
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
          placeholder: "Mark an episode",
          options: hit.items.map((m) => episodeOption(m)),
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
    text: copy.playlist.episodeLogged(updated.title, next),
    ...(updated.completedAt ? {} : { actions: [episodeButton(updated)] }),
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

function progressNote(m: TrackedMedia): string {
  if (m.completedAt) return " ✓";
  if (!EPISODIC.has(m.kind) || m.watchedEpisodes.length === 0) return "";
  const total = m.meta?.episodes;
  return total
    ? ` — ${m.watchedEpisodes.length}/${total}`
    : ` — ${m.watchedEpisodes.length}`;
}

function episodeButton(m: TrackedMedia): BotButton {
  return {
    label: copy.playlist.episodeButton,
    style: "secondary",
    action: { kind: "playlist.ep", mediaId: m.id },
    textFallback: `/playlist ep ${m.title}`,
  };
}

function episodeOption(m: TrackedMedia): BotChoiceOption {
  return {
    label: m.title,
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
