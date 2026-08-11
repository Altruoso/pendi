// `/playlist list` as a carousel — one title a page, with the verb that fits
// it — and the properties that keep it honest on the way to a platform and
// back.
//
// The failures being guarded against are all ones that shipped: eight embeds in
// one message mixing every state at once, a shared row of four `+1 ep` buttons
// covering half of them, a game with no affordance at all because a shared row
// can only offer the verb most rows happen to share, and a page button that
// would have answered "that button is from an older Pendi" because no spec was
// registered for it.

import { describe, expect, it } from "vitest";
import { MediaKind, type Pursuit, type TrackedMedia } from "@pendi/types";
import { dispatchAction } from "../actions";
import { decodeAction, encodeAction, pageCursorBudget } from "../actions/codec";
import { DISCORD_LIMITS } from "../limits";
import { degrade } from "../replies";
import type { Reply, ReplyCapabilities } from "../replies";
import { fakeClient, fakeCtx, RICH_CAPS, TEXT_CAPS } from "../testing/fakes";
import { dispatchCommand } from "./index";
import { MEDIA_STATUSES, classifyMedia, pursuitsByMedia } from "./media-status";
import { cursorFor } from "./playlist.command";

/** A platform that draws cards: what every real rich adapter supplies. */
const CARD_CAPS: ReplyCapabilities = {
  ...RICH_CAPS,
  maxButtons: DISCORD_LIMITS.buttons,
  limits: DISCORD_LIMITS,
};

function media(over: Partial<TrackedMedia> = {}): TrackedMedia {
  return {
    id: "media:1",
    kind: "anime",
    provider: "p",
    externalId: "e",
    title: "Frieren",
    watchedEpisodes: [1, 2, 3],
    addedAt: "2026-08-01T00:00:00.000Z",
    ...over,
  } as TrackedMedia;
}

function pursuit(over: Partial<Pursuit> = {}): Pursuit {
  return {
    id: "pursuit:1",
    title: "Baldur's Gate III",
    kind: "finish-game",
    status: "active",
    progress: { unit: "hours", current: 12 },
    nature: ["personal"],
    log: [],
    createdAt: "2026-08-01T00:00:00.000Z",
    ...over,
  } as Pursuit;
}

/** N tracked titles, distinct enough to tell apart in an assertion. */
function shelf(n: number, over: Partial<TrackedMedia> = {}): TrackedMedia[] {
  return Array.from({ length: n }, (_, i) =>
    media({
      id: `media:${i}`,
      // Zero-padded so alphabetical order and numeric order agree, which is
      // what lets a test say "page eleven holds Show 10".
      title: `Show ${String(i).padStart(2, "0")}`,
      ...over,
    }),
  );
}

function listReply(
  items: TrackedMedia[],
  args: Record<string, unknown> = {},
  caps: ReplyCapabilities = CARD_CAPS,
  pursuits: Pursuit[] = [],
): Promise<Reply> {
  return dispatchCommand(
    fakeCtx({
      api: fakeClient({
        getTrackedMedia: async () => items,
        getPursuits: async () => pursuits,
      } as never),
      caps,
    }),
    "playlist",
    "list",
    args,
  );
}

describe("the status taxonomy", () => {
  it("separates the four states the developer named", () => {
    // Started, with more to come.
    expect(
      classifyMedia(media({ watchedEpisodes: [1, 2], meta: { episodes: 12 } })),
    ).toBe("watching");
    // Every episode this row knows about, and not marked finished.
    expect(
      classifyMedia(media({ watchedEpisodes: [1, 2], meta: { episodes: 2 } })),
    ).toBe("caught-up");
    expect(classifyMedia(media({ watchedEpisodes: [] }))).toBe("not-started");
    expect(
      classifyMedia(media({ completedAt: "2026-08-01T00:00:00.000Z" })),
    ).toBe("completed");
  });

  it("keeps a title with no known total watching rather than claiming it is caught up", () => {
    // The honest under-claim: `meta.episodes` is the total captured at track
    // time, never an aired count, so absent means there is nothing to be caught
    // up AGAINST. Guessing the other way tells somebody they are caught up
    // while an episode sits unwatched.
    expect(classifyMedia(media({ watchedEpisodes: [1, 2, 3] }))).toBe(
      "watching",
    );
  });

  it("reads a game's progress off the pursuit that counts it, not off episodes", () => {
    const bg3 = media({ id: "media:9", kind: "game", watchedEpisodes: [] });
    // Nothing counting it yet.
    expect(classifyMedia(bg3)).toBe("not-started");
    // Twelve hours in.
    expect(classifyMedia(bg3, pursuit({ mediaId: "media:9" }))).toBe(
      "watching",
    );
    // Past the finish line the pursuit knows about, but nobody marked it done.
    expect(
      classifyMedia(
        bg3,
        pursuit({
          mediaId: "media:9",
          progress: { unit: "hours", current: 40, total: 40 },
        }),
      ),
    ).toBe("caught-up");
  });

  it("asks whether there is a NEXT one, not how many marks there are", () => {
    // A count answers a different question. Both of these have three marks
    // against a known three and episodes still unwatched, and `length >= known`
    // calls them caught up — over-claiming in exactly the direction the file
    // header promises never to.
    const gap = media({
      watchedEpisodes: [5, 6, 7],
      meta: { episodes: 3 } as TrackedMedia["meta"],
    });
    expect(classifyMedia(gap)).toBe("watching");
    const dupes = media({
      watchedEpisodes: [1, 1, 2],
      meta: { episodes: 3 } as TrackedMedia["meta"],
    });
    expect(classifyMedia(dupes)).toBe("watching");
    // And the badge agrees with the button: episode 3 is what `+1` would mark.
    expect(
      classifyMedia(
        media({
          watchedEpisodes: [1, 2, 3],
          meta: { episodes: 3 } as TrackedMedia["meta"],
        }),
      ),
    ).toBe("caught-up");
  });

  it("keeps the fullest of two pursuits pointing at one title", () => {
    // Promote dedupes by media id, but it is a read-then-write with no unique
    // index and `createPursuit` accepts a `mediaId` unchecked — so two rows are
    // reachable, and arrival order must not decide somebody's progress.
    const empty = pursuit({ id: "p:new", mediaId: "media:9" });
    const full = pursuit({
      id: "p:old",
      mediaId: "media:9",
      progress: { unit: "hours", current: 20 },
    });
    for (const order of [
      [empty, full],
      [full, empty],
    ]) {
      expect(pursuitsByMedia(order).get("media:9")?.id).toBe("p:old");
    }
  });

  it("lets the media row alone decide finished, even against a done pursuit", () => {
    // One fact, one record. A title that disagrees with itself across two rows
    // is worse than one that is a little behind.
    const done = pursuit({ mediaId: "media:9", status: "done" });
    expect(classifyMedia(media({ id: "media:9", kind: "game" }), done)).toBe(
      "watching",
    );
  });
});

describe("/playlist list — a carousel of one", () => {
  it("draws exactly one card a page, however many titles there are", async () => {
    const reply = await listReply(shelf(19));
    expect([reply.card, ...(reply.cards ?? [])]).toHaveLength(1);
    expect(reply.cards).toBeUndefined();
    expect(reply.paging).toMatchObject({ page: 1, pageCount: 19 });
    expect(reply.followUps).toBeUndefined();
  });

  it("says which shelf you are on and how long it is", async () => {
    const reply = await listReply(shelf(19));
    expect(reply.text).toContain("In your playlist — in progress · 19 titles");
    // The card is the title; the lead line never repeats it.
    expect(reply.text).not.toContain("Show 00");
  });

  it("marks the card as a row, so the heading is never folded into it", async () => {
    // A page holding ONE imageless card is exactly where the old
    // `image.prominence === "inset"` guess broke, captioning the title with
    // "In your playlist".
    const reply = await listReply([media({ imageUrl: undefined })]);
    expect(reply.card?.role).toBe("entry");
  });

  it("gives the page's one title a full-width poster", async () => {
    // A carousel page holds a single title, so there is no column of rows for
    // a small picture to keep aligned — and cover art is how somebody
    // recognises what they are looking at before reading a word of it. A
    // STACKED list still wants `inset`; see the search-hits case below.
    const reply = await listReply([
      media({ imageUrl: "https://art.test/f.jpg" }),
    ]);
    expect(reply.card?.image).toMatchObject({
      url: "https://art.test/f.jpg",
      prominence: "hero",
    });
  });

  it("draws no paging for a shelf of one", async () => {
    const reply = await listReply([media()]);
    expect(reply.paging).toBeUndefined();
  });

  it("shows the last page rather than nothing when the shelf has shrunk", async () => {
    const reply = await listReply(shelf(3), { page: 99 });
    expect(reply.paging).toMatchObject({ page: 3, pageCount: 3 });
  });

  it("reads the list without reordering the caller's array", async () => {
    const items = [
      media({ id: "media:1", kind: "manga", title: "Zed" }),
      media({ id: "media:2", kind: "anime", title: "Alpha" }),
    ];
    const order = items.map((m) => m.id);
    await listReply(items);
    expect(items.map((m) => m.id)).toEqual(order);
  });
});

describe("/playlist list — it defaults to what you can act on", () => {
  /** One of each state, so a default render has something to leave out. */
  const mixed = (): TrackedMedia[] => [
    media({ id: "m:w", title: "Watching", watchedEpisodes: [1] }),
    media({
      id: "m:c",
      title: "Caught",
      watchedEpisodes: [1, 2],
      meta: { episodes: 2 } as TrackedMedia["meta"],
    }),
    media({ id: "m:n", title: "Untouched", watchedEpisodes: [] }),
    media({
      id: "m:f",
      title: "Finished",
      completedAt: "2026-08-01T00:00:00.000Z",
    }),
  ];

  it("shows only what is in progress when nobody asked for more", async () => {
    const reply = await listReply(mixed());
    expect(reply.card?.title).toBe("Watching");
    expect(reply.paging).toBeUndefined();
  });

  it("reaches each of the other buckets by a typed argument", async () => {
    for (const [status, title] of [
      ["caught-up", "Caught"],
      ["not-started", "Untouched"],
      ["completed", "Finished"],
    ] as const) {
      const reply = await listReply(mixed(), { status });
      expect(reply.card?.title, status).toBe(title);
    }
  });

  it("shows every bucket at once for status:all, in a useful order", async () => {
    const pages: string[] = [];
    for (let p = 1; p <= 4; p++) {
      const reply = await listReply(mixed(), { status: "all", page: p });
      pages.push(reply.card?.title ?? "");
    }
    // What you're doing first, what you've done last.
    expect(pages).toEqual(["Watching", "Caught", "Untouched", "Finished"]);
  });

  it("has a word for the everything shelf, like every other choice", async () => {
    // `all` is a first-class documented value somebody can type, so it needs a
    // word — otherwise the lead line renders it through the unknown-value
    // fallback and reads "In your playlist — all · 4 titles".
    const reply = await listReply(mixed(), { status: "all" });
    expect(reply.text).toContain("In your playlist — everything · 4 titles");
  });

  it("names which bucket a card is in only where the view is mixed", async () => {
    const all = await listReply(mixed(), { status: "all" });
    expect(all.card?.fields).toContainEqual({
      label: "Where it's at",
      value: "in progress",
    });
    // On a filtered page every card would carry the same word as the line
    // above it, which is a row that says nothing.
    const filtered = await listReply(mixed());
    expect(filtered.card?.fields?.map((f) => f.label)).not.toContain(
      "Where it's at",
    );
  });

  it("keeps the kind filter working alongside the status one", async () => {
    const items = [
      media({
        id: "m:1",
        kind: "anime",
        title: "Anime One",
        watchedEpisodes: [1],
      }),
      media({
        id: "m:2",
        kind: "manga",
        title: "Manga One",
        watchedEpisodes: [1],
      }),
    ];
    const reply = await listReply(items, { kind: "manga" });
    expect(reply.card?.title).toBe("Manga One");
    expect(reply.text).toContain("in progress, Manga");
  });
});

describe("/playlist list — an empty shelf names the others", () => {
  it("says the playlist is empty only when it is", async () => {
    const reply = await listReply([]);
    expect(reply.text).toContain("Your playlist is empty");
  });

  it("blames the filter, not the playlist, when the KIND is what emptied it", async () => {
    const reply = await listReply(shelf(3), { kind: "manga" });
    expect(reply.text).toContain("Nothing under Manga");
    expect(reply.text).not.toContain("playlist is empty");
  });

  it("names the other buckets with counts, and a command that opens one", async () => {
    // This is the whole reason the argument is discoverable: a person whose
    // "in progress" shelf is empty is one filter away from titles they own.
    const items = [
      ...shelf(3, { watchedEpisodes: [] }).map((m, i) => ({
        ...m,
        id: `n:${i}`,
      })),
      ...shelf(12, { completedAt: "2026-08-01T00:00:00.000Z" }).map((m, i) => ({
        ...m,
        id: `f:${i}`,
      })),
    ];
    const reply = await listReply(items);

    // Asserted WHOLE, not by suffix. `toContain` on the tail of this sentence
    // is exactly what let it ship reading "… — /playlist list status:/playlist
    // list status:completed opens those.": the command was composed once by the
    // caller and again by the copy, and the broken prefix sat in front of a
    // substring that still matched. The door points at the FULLEST other
    // bucket, not the first.
    expect(reply.text).toBe(
      "Nothing on the go right now. 3 not started · 12 finished — " +
        "/playlist list status:completed opens those.",
    );
  });

  it("keeps the kind filter on the door it offers", async () => {
    const items = shelf(4, { kind: "manga", watchedEpisodes: [] }).map(
      (m, i) => ({ ...m, id: `n:${i}` }),
    );
    const reply = await listReply(items, { kind: "manga" });
    expect(reply.text).toBe(
      "Nothing on the go right now. 4 not started — " +
        "/playlist list status:not-started kind:manga opens those.",
    );
  });

  it("never spells the command twice, on either line that draws one", async () => {
    // The regression in one property: `/playlist list status:` appearing more
    // than once means the copy re-spelled syntax the caller had already
    // written. Covers the empty state AND the near-empty lead, which compose
    // the same line from two different places.
    const items = [
      ...shelf(2).map((m, i) => ({ ...m, id: `w:${i}` })),
      ...shelf(5, { completedAt: "2026-08-01T00:00:00.000Z" }).map((m, i) => ({
        ...m,
        id: `f:${i}`,
      })),
    ];
    for (const args of [{}, { status: "caught-up" }]) {
      const reply = await listReply(items, args);
      expect(
        reply.text.match(/\/playlist list status:/g) ?? [],
        reply.text,
      ).toHaveLength(1);
    }
  });

  it("says nothing about elsewhere when there is nowhere else to go", async () => {
    // A short shelf that is the WHOLE playlist has no other bucket to point
    // at, and inventing "0 finished" would be a door onto nothing.
    const reply = await listReply(shelf(2));
    expect(reply.text).toBe("In your playlist — in progress · 2 titles");
  });

  it("introduces the other buckets while the shelf is still short", async () => {
    // Near-empty, not just empty: three titles left is when somebody needs to
    // know the rest of their playlist is an argument away.
    const items = [
      ...shelf(2).map((m, i) => ({ ...m, id: `w:${i}` })),
      ...shelf(9, { completedAt: "2026-08-01T00:00:00.000Z" }).map((m, i) => ({
        ...m,
        id: `f:${i}`,
      })),
    ];
    const reply = await listReply(items);
    expect(reply.text).toContain("9 finished");
    // A long shelf does not repeat that on every one of its pages.
    const long = await listReply(shelf(19));
    expect(long.text).not.toContain("finished");
  });
});

describe("/playlist list — the verb fits the thing", () => {
  it("gives a series the episode it counts in", async () => {
    const anime = await listReply([media({ title: "Frieren" })]);
    expect(anime.actions?.[0].label).toBe("+1 ep · Frieren");
    const manga = await listReply([media({ kind: "manga", title: "Berserk" })]);
    expect(manga.actions?.[0].label).toBe("+1 ch · Berserk");
    // Webtoons are numbered in episodes by the platforms that publish them.
    const webtoon = await listReply([
      media({ kind: "webtoon", title: "Tower of God" }),
    ]);
    expect(webtoon.actions?.[0].label).toBe("+1 ep · Tower of God");
  });

  it("gives a game its hours — the button a shared row could never draw", async () => {
    // The developer's own case: "for now i cant log an hour into bg3".
    const bg3 = media({
      id: "media:9",
      kind: "game",
      title: "Baldur's Gate III",
      watchedEpisodes: [],
    });
    const reply = await listReply([bg3], {}, CARD_CAPS, [
      pursuit({ id: "pursuit:7", mediaId: "media:9" }),
    ]);

    expect(reply.actions?.[0].label).toBe("Log hours · Baldur's Gate III");
    expect(reply.actions?.[0].action).toEqual({
      kind: "progress.pick",
      subject: "pursuit",
      id: "pursuit:7",
    });
    expect(reply.actions?.[0].textFallback).toBe(
      "/progress target:Baldur's Gate III",
    );
    expect(reply.card?.fields).toContainEqual({
      label: "Progress",
      value: "12 hours so far",
    });
  });

  it("logs a game in the pursuit's own unit, not the media field's", async () => {
    const reply = await listReply(
      [media({ id: "media:9", kind: "game", title: "Hades" })],
      {},
      CARD_CAPS,
      [
        pursuit({
          mediaId: "media:9",
          progress: { unit: "sessions", current: 4, total: 20 },
        }),
      ],
    );
    expect(reply.actions?.[0].label).toContain("Log sessions");
    expect(reply.card?.fields).toContainEqual({
      label: "Progress",
      value: "4 of 20 sessions",
    });
  });

  it("offers to start counting, in one tap, when nothing does yet", async () => {
    // The developer's case end to end: a game nothing tracks is the COMMON
    // state for a game somebody just added, so requiring a typed command first
    // would leave the original complaint standing.
    const reply = await listReply(
      [
        media({
          id: "media:9",
          kind: "game",
          title: "Baldur's Gate III",
          watchedEpisodes: [],
        }),
      ],
      { status: "not-started" },
    );

    expect(reply.actions?.[0].label).toBe("Start counting · Baldur's Gate III");
    expect(reply.actions?.[0].action).toEqual({
      kind: "playlist.pursue",
      mediaId: "media:9",
    });
    expect(reply.actions?.[0].textFallback).toBe(
      "/playlist pursue Baldur's Gate III",
    );
  });

  it("names no unit on that button, because the endpoint picks it", async () => {
    // Promote derives kind/unit/total from the row's provider metadata, so a
    // unit printed here would be a guess shown on a button that then produces
    // a different one.
    const reply = await listReply(
      [media({ id: "media:9", kind: "book", title: "Dune" })],
      { status: "not-started" },
    );
    expect(reply.actions?.[0].label).not.toMatch(/hour|page|session|percent/i);
  });

  it("draws no button for a pursuit that cannot take a log", async () => {
    // `/progress` collects ACTIVE pursuits alone, so a button pointing at a
    // shelved one would be a button its own handler cannot resolve.
    const reply = await listReply(
      [media({ id: "media:9", kind: "game", title: "Hades" })],
      { status: "all" },
      CARD_CAPS,
      [pursuit({ mediaId: "media:9", status: "shelved" })],
    );
    expect(reply.actions).toBeUndefined();
    // And it does not claim nothing is counting it, because something is.
    expect(reply.text).not.toContain("/playlist pursue");
  });

  it("offers no verb on something already finished", async () => {
    const reply = await listReply(
      [media({ completedAt: "2026-08-01T00:00:00.000Z" })],
      { status: "completed" },
    );
    expect(reply.actions).toBeUndefined();
    expect(reply.card?.fields).toContainEqual({
      label: "Progress",
      value: "Finished ✓",
    });
  });

  it("still offers the next episode on a caught-up series", async () => {
    // "Caught up" is measured against the total this row was TOLD about, so a
    // weekly show may well have aired past it. If it hasn't, marking answers
    // "you're caught up on X" by name — a better answer than a missing button.
    const reply = await listReply(
      [
        media({
          title: "Frieren",
          watchedEpisodes: [1, 2],
          meta: { episodes: 2 } as TrackedMedia["meta"],
        }),
      ],
      { status: "caught-up" },
    );
    expect(reply.actions?.[0].label).toBe("+1 ep · Frieren");
    expect(reply.card?.fields).toContainEqual({
      label: "Progress",
      value: "Caught up on what's out so far",
    });
  });

  it("keeps a film with no progress row rather than an empty one", async () => {
    const reply = await listReply(
      [media({ kind: "movie", title: "Arrival", watchedEpisodes: [] })],
      { status: "not-started" },
    );
    expect(reply.card?.fields?.map((f) => f.label)).toEqual([
      "Kind",
      "Progress",
    ]);
    expect(reply.card?.fields).toContainEqual({
      label: "Progress",
      value: "Nothing marked yet",
    });
  });

  it("never cuts a title in half a character, at any budget", async () => {
    // An emoji is two code units. Cutting between them yields a lone surrogate,
    // which renders as U+FFFD — not a shortened label, a broken one.
    for (let labelChars = 10; labelChars <= 40; labelChars++) {
      const reply = await listReply(
        [media({ title: "🎬".repeat(50) })],
        {},
        { ...CARD_CAPS, limits: { ...DISCORD_LIMITS, labelChars } },
      );
      const label = reply.actions?.[0].label ?? "";
      expect(label, `${labelChars}`).not.toContain("�");
      for (let i = 0; i < label.length; i++) {
        const code = label.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = label.charCodeAt(i + 1);
          expect(
            next >= 0xdc00 && next <= 0xdfff,
            `high at ${i} of ${labelChars}`,
          ).toBe(true);
          i++;
        } else {
          expect(
            code >= 0xdc00 && code <= 0xdfff,
            `lone low at ${i} of ${labelChars}`,
          ).toBe(false);
        }
      }
      expect(label.length, `${labelChars}`).toBeLessThanOrEqual(labelChars);
    }
  });

  it("survives a label budget with no room for a title at all", async () => {
    const reply = await listReply([media()], {}, {
      ...CARD_CAPS,
      limits: { ...DISCORD_LIMITS, labelChars: 8 },
    } as ReplyCapabilities);
    expect(reply.actions?.[0].label).toBe("+1 ep");
    expect(reply.actions?.[0].textFallback).toBe("/playlist ep Frieren");
  });
});

describe("/playlist list — the cursor", () => {
  it("fits inside the page-turn budget for every view the grammar can express", async () => {
    // Enumerated rather than eyeballed: a fifth bucket or a longer kind cannot
    // quietly push the longest cursor past the budget without failing here.
    const every = [...MEDIA_STATUSES, "all" as const].flatMap((status) =>
      [undefined, ...MediaKind.options].map((kind) =>
        cursorFor({ status, kind }),
      ),
    );
    const longest = every.reduce((a, b) => (b.length > a.length ? b : a));
    expect(longest).toBe("pl:not-started:webtoon");
    expect(longest.length).toBe(22);
    for (const cursor of every) {
      expect(cursor.length, cursor).toBeLessThanOrEqual(
        pageCursorBudget(DISCORD_LIMITS.actionIdChars),
      );
      // And the conservative budget a caller with no platform in hand gets, so
      // the button encodes inline rather than living on the store's TTL.
      expect(cursor.length, cursor).toBeLessThanOrEqual(pageCursorBudget());
    }
  });

  it("carries the status and the kind through a button id unchanged", async () => {
    const mixed = [
      ...shelf(3, { kind: "manga" }).map((m, i) => ({ ...m, id: `g:${i}` })),
    ];
    const reply = await listReply(mixed, { kind: "manga" });
    const paging = reply.paging;
    if (!paging) throw new Error("expected a paged reply");
    expect(paging.cursor).toBe("pl:watching:manga");

    const id = encodeAction(
      { kind: "page.turn", cursor: paging.cursor, page: paging.page + 1 },
      DISCORD_LIMITS.actionIdChars,
    );
    expect(decodeAction(id)).toEqual({
      kind: "page.turn",
      cursor: "pl:watching:manga",
      page: 2,
    });
  });

  it("names a page that exists in the typed fallback, at both ends", async () => {
    const first = await listReply(shelf(3));
    expect(first.paging?.textFallback).toBe(
      "/playlist list status:watching page:2",
    );
    // On the last page the only page to name is the one behind you.
    const last = await listReply(shelf(3), { page: 3 });
    expect(last.paging?.textFallback).toBe(
      "/playlist list status:watching page:2",
    );
  });
});

describe("the page.turn action", () => {
  const items = shelf(19);
  const ctx = (rows: TrackedMedia[] = items) =>
    fakeCtx({
      api: fakeClient({
        getTrackedMedia: async () => rows,
        getPursuits: async () => [],
      } as never),
      caps: CARD_CAPS,
    });

  it("is registered — a page button is not a button from an older Pendi", async () => {
    const reply = await dispatchAction(ctx(), {
      kind: "page.turn",
      cursor: "pl:watching:*",
      page: 11,
    });
    expect(reply.text).not.toContain("older Pendi");
    expect(reply.card?.title).toBe("Show 10");
    expect(reply.paging).toMatchObject({ page: 11, pageCount: 19 });
  });

  it("re-reads rather than remembering, so a turned page is current", async () => {
    const reply = await dispatchAction(ctx(shelf(3)), {
      kind: "page.turn",
      cursor: "pl:watching:*",
      page: 2,
    });
    expect(reply.paging).toMatchObject({ page: 2, pageCount: 3 });
  });

  it("carries the bucket the page was drawn under", async () => {
    const rows = [
      media({ id: "m:w", title: "Watching", watchedEpisodes: [1] }),
      media({
        id: "m:f",
        title: "Finished",
        completedAt: "2026-08-01T00:00:00.000Z",
      }),
    ];
    const reply = await dispatchAction(ctx(rows), {
      kind: "page.turn",
      cursor: "pl:completed:*",
      page: 1,
    });
    expect(reply.card?.title).toBe("Finished");
  });

  it("reads a cursor drawn before the list had buckets as the whole list", async () => {
    // A one-segment `pl:<kind>` meant an unfiltered list. Reading it as
    // `watching` would hand somebody a shorter list than the one they were
    // looking at when they pressed the button.
    const rows = [
      media({ id: "m:w", title: "Watching", watchedEpisodes: [1] }),
      media({
        id: "m:f",
        title: "Finished",
        completedAt: "2026-08-01T00:00:00.000Z",
      }),
    ];
    const reply = await dispatchAction(ctx(rows), {
      kind: "page.turn",
      cursor: "pl:*",
      page: 2,
    });
    expect(reply.text).not.toContain("older Pendi");
    expect(reply.paging).toMatchObject({ page: 2, pageCount: 2 });
    expect(reply.card?.title).toBe("Finished");
  });

  it("answers warmly for a cursor this build cannot read", async () => {
    for (const cursor of [
      "pl:nonsense:*",
      "pl:watching:nonsense",
      "pl:nonsense",
      "nosuchlist:1",
      "pl",
      "",
    ]) {
      const reply = await dispatchAction(ctx(), {
        kind: "page.turn",
        cursor,
        page: 2,
      });
      expect(reply.text, cursor).toContain("older Pendi");
    }
  });

  it("finds no list in a name JavaScript put on every object", async () => {
    for (const cursor of ["constructor:x", "__proto__:x", "toString:x"]) {
      const reply = await dispatchAction(ctx(), {
        kind: "page.turn",
        cursor,
        page: 2,
      });
      expect(reply.text, cursor).toContain("older Pendi");
    }
  });
});

describe("/playlist list — what the poorest surface gets", () => {
  it("walks every page with every title and every verb still reachable", async () => {
    // The floor, asserted rather than assumed: a text-tier user loses layout,
    // never information or a door. So walk the WHOLE carousel and check that
    // each title and each of its verbs arrives in words.
    const rows = [
      media({ id: "m:1", title: "Frieren", watchedEpisodes: [1] }),
      media({
        id: "m:2",
        kind: "manga",
        title: "Berserk",
        watchedEpisodes: [1],
      }),
      media({ id: "m:3", kind: "game", title: "Hades", watchedEpisodes: [] }),
      media({ id: "m:4", kind: "game", title: "Celeste", watchedEpisodes: [] }),
    ];
    const pursuits = [pursuit({ id: "pursuit:3", mediaId: "m:3" })];

    const seen: string[] = [];
    for (let page = 1; page <= rows.length; page++) {
      const reply = await listReply(
        rows,
        { status: "all", page },
        TEXT_CAPS,
        pursuits,
      );
      seen.push(degrade(reply, TEXT_CAPS).text);
    }
    const all = seen.join("\n");

    // Every title arrived.
    for (const r of rows) expect(all, r.title).toContain(r.title);
    // And every verb, as something somebody can type.
    expect(all).toContain("/playlist ep Frieren");
    expect(all).toContain("/playlist ep Berserk");
    // The game that IS counted logs against its pursuit…
    expect(all).toContain("/progress target:Hades");
    // …and the one that isn't says how to start.
    expect(all).toContain("/playlist pursue Celeste");
    // Turning the page never needs a button either.
    expect(all).toContain("/playlist list status:all page:2");
  });

  it("loses the pictures and the layout, never a title or a door", async () => {
    const reply = await listReply(shelf(19), {}, TEXT_CAPS);
    const folded = degrade(reply, TEXT_CAPS);

    expect(folded.card).toBeUndefined();
    expect(folded.cards).toBeUndefined();
    expect(folded.actions).toBeUndefined();
    expect(folded.paging).toBeUndefined();

    expect(folded.text).toContain("Show 00");
    expect(folded.text).toContain("/playlist ep Show 00");
    expect(folded.text).toContain(
      "Page 1 of 19 — /playlist list status:watching page:2",
    );
  });

  it("hands /progress a target it can actually resolve", async () => {
    // The composition, not the halves. The carousel emits a fallback; this
    // takes THAT string, parses the argument back out of it, and runs the
    // command it names — which is the whole of what a text-tier user does. It
    // used to land on a picker whose every row printed this same command back.
    const bg3 = media({
      id: "media:9",
      kind: "game",
      title: "Baldur's Gate III",
      watchedEpisodes: [],
    });
    const linked = pursuit({
      id: "pursuit:9",
      title: "Baldur's Gate III",
      mediaId: "media:9",
    });

    const page = await listReply([bg3], { status: "all" }, TEXT_CAPS, [linked]);
    const line = degrade(page, TEXT_CAPS)
      .text.split("\n")
      .find((l) => l.includes("/progress "));
    if (!line) throw new Error("the carousel drew no /progress door");

    const target = line
      .slice(line.indexOf("target:") + "target:".length)
      .trim();
    const reply = await dispatchCommand(
      fakeCtx({
        api: fakeClient({
          getPursuits: async () => [linked],
          getProjects: async () => [],
          getTrackedMedia: async () => [bg3],
        } as never),
        caps: TEXT_CAPS,
      }),
      "progress",
      undefined,
      { target },
    );

    // It lands on the amount ask, in hours. Not on a picker, and not on itself.
    expect(reply.choices).toBeUndefined();
    expect(reply.form?.fields[0].label).toContain("hours");
  });

  it("keeps the poster's address once there is nowhere to draw it", async () => {
    const reply = await listReply(
      [media({ imageUrl: "https://art.test/frieren.jpg" })],
      {},
      TEXT_CAPS,
    );
    expect(degrade(reply, TEXT_CAPS).text).toContain(
      "https://art.test/frieren.jpg",
    );
  });
});

describe("the carousel's heading stays inside what one message holds", () => {
  it("cannot approach the 2000 characters an entry card's text may spend", async () => {
    // Track 4, measured: marking a card `role:"entry"` keeps the reply's words
    // as message CONTENT rather than folding them into a description, which
    // drops the spill threshold from 4096 to 2000. Past it the heading chunks
    // into a follow-up — and a follow-up on a carousel is a new message under
    // the card after EVERY turn, which is the wall this redesign exists to
    // remove. So the worst heading the grammar can build is measured, not
    // assumed: longest status word, longest kind word, a five-digit count, and
    // the near-empty branch that appends every other bucket AND a door.
    const items = [
      ...shelf(2, { kind: "webtoon" }).map((m, i) => ({ ...m, id: `w:${i}` })),
      ...shelf(9, {
        kind: "webtoon",
        watchedEpisodes: [],
      }).map((m, i) => ({ ...m, id: `n:${i}` })),
      ...shelf(9, {
        kind: "webtoon",
        completedAt: "2026-08-01T00:00:00.000Z",
      }).map((m, i) => ({ ...m, id: `f:${i}` })),
      ...shelf(9, {
        kind: "webtoon",
        watchedEpisodes: [1, 2],
        meta: { episodes: 2 } as TrackedMedia["meta"],
      }).map((m, i) => ({ ...m, id: `c:${i}` })),
    ];
    const reply = await listReply(items, { kind: "webtoon" });
    // Every bucket named, a door drawn — the fullest this line ever gets.
    expect(reply.text).toContain("not started");
    expect(reply.text).toContain("caught up");
    expect(reply.text).toContain("finished");
    expect(reply.text).toContain("/playlist list status:");
    // Bounded by CONSTRUCTION, not by this fixture: the heading is a fixed
    // template over a bounded vocabulary, so its ceiling is a couple of hundred
    // characters however long the playlist grows. A generous assertion is the
    // honest one — it fails on a heading that started interpolating titles,
    // which is the only way this line could ever run away.
    expect(reply.text.length).toBeLessThan(400);
  });

  it("never lets a title into the heading, however long the title is", async () => {
    // The one thing that could breach 2000 is unbounded user text. The card
    // carries the title; the lead line must not.
    const monstrous = "A".repeat(4000);
    const reply = await listReply([media({ title: monstrous })]);
    expect(reply.text).not.toContain("AAAA");
    expect(reply.text.length).toBeLessThan(2000);
  });
});

describe("/playlist pursue — the door onto counting time", () => {
  const pursueCtx = (
    items: TrackedMedia[],
    pursuits: Pursuit[] = [],
    promoted: Pursuit = pursuit(),
  ) => {
    const calls: unknown[] = [];
    const ctx = fakeCtx({
      api: fakeClient({
        getTrackedMedia: async () => items,
        getPursuits: async () => pursuits,
        promoteMediaToPursuit: async (input: unknown) => {
          calls.push(input);
          return promoted;
        },
      } as never),
      caps: CARD_CAPS,
    });
    return { ctx, calls };
  };

  it("promotes a title and hands back the button that logs against it", async () => {
    const bg3 = media({
      id: "media:9",
      kind: "game",
      title: "Baldur's Gate III",
    });
    const { ctx, calls } = pursueCtx(
      [bg3],
      [],
      pursuit({ id: "pursuit:7", mediaId: "media:9" }),
    );
    const reply = await dispatchCommand(ctx, "playlist", "pursue", {
      title: "baldur",
    });

    expect(calls).toEqual([{ mediaId: "media:9" }]);
    expect(reply.text).toContain("in hours");
    expect(reply.actions?.[0].action).toEqual({
      kind: "progress.pick",
      subject: "pursuit",
      id: "pursuit:7",
    });
  });

  it("says so rather than promoting twice", async () => {
    const bg3 = media({ id: "media:9", kind: "game", title: "BG3" });
    const { ctx, calls } = pursueCtx(
      [bg3],
      [pursuit({ id: "pursuit:7", mediaId: "media:9" })],
    );
    const reply = await dispatchCommand(ctx, "playlist", "pursue", {
      title: "bg3",
    });

    expect(calls).toEqual([]);
    expect(reply.text).toContain("already being counted");
    // Still offers the log, because that is what they were reaching for.
    expect(reply.actions?.[0].label).toContain("Log hours");
  });

  it("never announces counting with the product's word for setting aside", async () => {
    // `shelved` is the pursuit status this same reply branches on to mean "not
    // taking logs today". Announcing that counting STARTED with "on your shelf"
    // used one word for two opposite things on one surface.
    const bg3 = media({ id: "media:9", kind: "game", title: "BG3" });
    const fresh = await dispatchCommand(
      pursueCtx([bg3]).ctx,
      "playlist",
      "pursue",
      {
        title: "bg3",
      },
    );
    const again = await dispatchCommand(
      pursueCtx([bg3], [pursuit({ mediaId: "media:9" })]).ctx,
      "playlist",
      "pursue",
      { title: "bg3" },
    );
    for (const reply of [fresh, again]) {
      expect(reply.text.toLowerCase(), reply.text).not.toContain("shelf");
    }
  });

  it("offers every candidate as a row that promotes it in one tap", async () => {
    const { ctx } = pursueCtx([
      media({ id: "m:1", title: "Read Rust Book" }),
      media({ id: "m:2", title: "Reading Rainbow" }),
    ]);
    const reply = await dispatchCommand(ctx, "playlist", "pursue", {
      title: "read",
    });
    // A picker, because promoting HAS an action of its own — the same
    // `playlist.pursue` that `itemVerb` has always drawn as "Start counting".
    // This branch used to claim the opposite and print lines to retype.
    expect(reply.choices?.options.map((o) => o.action)).toEqual([
      { kind: "playlist.pursue", mediaId: "m:1" },
      { kind: "playlist.pursue", mediaId: "m:2" },
    ]);
    // The placeholder names what the tap writes, and every row keeps the typed
    // door a surface with no menus needs.
    expect(reply.choices?.placeholder).toBe("Pick one to start counting");
    expect(reply.choices?.options.map((o) => o.textFallback)).toEqual([
      "/playlist pursue Read Rust Book",
      "/playlist pursue Reading Rainbow",
    ]);
  });

  it("taps through to the same promotion the button does", async () => {
    // The point of the picker: its row and the "Start counting" button are one
    // write, not two paths that could drift.
    const { ctx } = pursueCtx([media({ id: "m:1", title: "Read Rust Book" })]);
    const reply = await dispatchAction(ctx, {
      kind: "playlist.pursue",
      mediaId: "m:1",
    });
    expect(reply.text).toContain("Read Rust Book");
  });

  it("points at the playlist when the title is not in it", async () => {
    const { ctx } = pursueCtx([media({ title: "Frieren" })]);
    const reply = await dispatchCommand(ctx, "playlist", "pursue", {
      title: "elden ring",
    });
    expect(reply.text).toContain("/playlist list");
    expect(reply.actions).toBeUndefined();
  });

  it("offers no episode button on a title already finished", async () => {
    // The button and the carousel and `/playlist ep` all have to agree. With a
    // hardcoded "watching" this handed a FINISHED manga a `+1 ch` that wrote a
    // fresh chapter onto a row with `completedAt` set — while the carousel drew
    // nothing for it and `/playlist ep` refused it by name.
    const done = media({
      id: "media:5",
      kind: "manga",
      title: "Berserk",
      completedAt: "2026-08-01T00:00:00.000Z",
    });
    const { ctx } = pursueCtx(
      [done],
      [pursuit({ id: "pursuit:5", mediaId: "media:5" })],
    );
    const reply = await dispatchCommand(ctx, "playlist", "pursue", {
      title: "berserk",
    });
    expect(reply.text).toContain("already being counted");
    expect(reply.actions).toBeUndefined();
  });

  it("counts the first log in the singular", async () => {
    const bg3 = media({ id: "media:9", kind: "game", title: "BG3" });
    const { ctx } = pursueCtx(
      [bg3],
      [
        pursuit({
          mediaId: "media:9",
          progress: { unit: "hours", current: 1 },
        }),
      ],
    );
    const reply = await dispatchCommand(ctx, "playlist", "pursue", {
      title: "bg3",
    });
    expect(reply.text).toContain("in hours");
    const card = await listReply([bg3], { status: "all" }, CARD_CAPS, [
      pursuit({ mediaId: "media:9", progress: { unit: "hours", current: 1 } }),
    ]);
    // "1 hours so far" is the schema counting, not a person.
    expect(card.card?.fields).toContainEqual({
      label: "Progress",
      value: "1 hour so far",
    });
  });

  it("keeps a short session visible rather than rounding it to nothing", async () => {
    // Twenty minutes against an hours pursuit is 0.33. At one decimal a
    // two-minute one renders "0 hours so far", which tells somebody the log
    // they just made did not happen.
    const bg3 = media({ id: "media:9", kind: "game", title: "BG3" });
    const reply = await listReply([bg3], { status: "all" }, CARD_CAPS, [
      pursuit({
        mediaId: "media:9",
        progress: { unit: "hours", current: 0.03 },
      }),
    ]);
    expect(reply.card?.fields).toContainEqual({
      label: "Progress",
      value: "0.03 hours so far",
    });
  });
});

describe("the Start counting button", () => {
  const pursueActionCtx = (
    items: TrackedMedia[],
    pursuits: Pursuit[] = [],
    promoted: Pursuit = pursuit({ id: "pursuit:7", mediaId: "media:9" }),
  ) => {
    const calls: unknown[] = [];
    const ctx = fakeCtx({
      api: fakeClient({
        getTrackedMedia: async () => items,
        getPursuits: async () => pursuits,
        promoteMediaToPursuit: async (input: unknown) => {
          calls.push(input);
          return promoted;
        },
      } as never),
      caps: CARD_CAPS,
    });
    return { ctx, calls };
  };

  const bg3 = () =>
    media({ id: "media:9", kind: "game", title: "Baldur's Gate III" });

  it("is registered — it is not a button from an older Pendi", async () => {
    const { ctx, calls } = pursueActionCtx([bg3()]);
    const reply = await dispatchAction(ctx, {
      kind: "playlist.pursue",
      mediaId: "media:9",
    });
    expect(reply.text).not.toContain("older Pendi");
    expect(calls).toEqual([{ mediaId: "media:9" }]);
    // And it lands on the log, so BG3 goes from nothing to an hour in two taps.
    expect(reply.actions?.[0].action).toEqual({
      kind: "progress.pick",
      subject: "pursuit",
      id: "pursuit:7",
    });
  });

  it("re-reads rather than remembering, so a title promoted elsewhere is not promoted twice", async () => {
    const { ctx, calls } = pursueActionCtx(
      [bg3()],
      [pursuit({ id: "pursuit:7", mediaId: "media:9" })],
    );
    const reply = await dispatchAction(ctx, {
      kind: "playlist.pursue",
      mediaId: "media:9",
    });
    expect(calls).toEqual([]);
    expect(reply.text).toContain("already being counted");
  });

  it("answers warmly for a row that has since gone", async () => {
    const { ctx } = pursueActionCtx([]);
    const reply = await dispatchAction(ctx, {
      kind: "playlist.pursue",
      mediaId: "media:9",
    });
    expect(reply.text).toContain("expired");
  });

  it("survives the round trip through a button id", async () => {
    const id = encodeAction(
      { kind: "playlist.pursue", mediaId: "media:9" },
      DISCORD_LIMITS.actionIdChars,
    );
    expect(decodeAction(id)).toEqual({
      kind: "playlist.pursue",
      mediaId: "media:9",
    });
    // A truncated payload is not a button we can act on.
    expect(decodeAction("1|playlist.pursue|")).toBeNull();
  });
});

describe("/playlist add — the hits are worth looking at", () => {
  const hit = (over: Record<string, unknown> = {}) => ({
    provider: "p",
    externalId: "e1",
    kind: "anime",
    title: "Frieren",
    imageUrl: "https://art.test/frieren.jpg",
    url: "https://anilist.test/frieren",
    year: 2023,
    ...over,
  });

  const search = (results: unknown[]) =>
    dispatchCommand(
      fakeCtx({
        api: fakeClient({
          searchMedia: async () => ({ results, providers: [] }),
        } as never),
        caps: CARD_CAPS,
      }),
      "playlist",
      "add",
      { query: "frieren" },
    );

  it("shows one hit properly, poster and link and all", async () => {
    const reply = await search([hit()]);
    expect(reply.card).toMatchObject({
      title: "Frieren",
      url: "https://anilist.test/frieren",
      image: { url: "https://art.test/frieren.jpg", prominence: "hero" },
    });
    // The single hit IS the answer, so it keeps the default role and a rich
    // adapter may fold the reply's words inside it.
    expect(reply.card?.role).toBeUndefined();
  });

  it("gives several hits a poster each, marked as the rows they are", async () => {
    const reply = await search([
      hit({ externalId: "1", title: "Frieren" }),
      hit({ externalId: "2", title: "Frieren OVA" }),
    ]);
    const cards = [reply.card, ...(reply.cards ?? [])];
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      expect(card?.image?.prominence).toBe("inset");
      // "A few matches for…" is the heading over the hits, never one hit's
      // own words.
      expect(card?.role).toBe("entry");
    }
    expect(reply.choices?.options).toHaveLength(2);
  });

  it("never trades a way to pick for a picture it cannot draw", async () => {
    const results = Array.from({ length: 12 }, (_, i) =>
      hit({ externalId: `e${i}`, title: `Match ${i}` }),
    );
    const reply = await search(results);
    expect([reply.card, ...(reply.cards ?? [])]).toHaveLength(10);
    expect(reply.choices?.options).toHaveLength(12);
  });

  it("admits when it is showing fewer hits than it found", async () => {
    const results = Array.from({ length: 40 }, (_, i) =>
      hit({ externalId: `e${i}`, title: `Match ${i}` }),
    );
    const reply = await search(results);
    expect(reply.text).toContain("the closest 25 of 40");
  });
});
