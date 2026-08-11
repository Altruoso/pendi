// `/playlist list` as a paged list of cards — and the properties that keep it
// honest on the way to a platform and back.
//
// The failures being guarded against are all ones that shipped: four buttons
// reading "+1 ep" with nothing saying which title each moved, a list of posters
// nobody could see, and a page button that would have answered "that button is
// from an older Pendi" because no spec was registered for it.

import { describe, expect, it } from "vitest";
import type { TrackedMedia } from "@pendi/types";
import { dispatchAction } from "../actions";
import { decodeAction, encodeAction, pageCursorBudget } from "../actions/codec";
import { DISCORD_LIMITS } from "../limits";
import { PAGE_CONTROL_SLOTS, degrade } from "../replies";
import type { Reply, ReplyCapabilities } from "../replies";
import { fakeClient, fakeCtx, RICH_CAPS, TEXT_CAPS } from "../testing/fakes";
import { dispatchCommand } from "./index";

/** A platform that draws cards: what every real rich adapter supplies, and what
 *  the page size is derived from. */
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

/** N tracked titles, distinct enough to tell apart in an assertion. */
function shelf(n: number, over: Partial<TrackedMedia> = {}): TrackedMedia[] {
  return Array.from({ length: n }, (_, i) =>
    media({
      id: `media:${i}`,
      // Zero-padded so alphabetical order and numeric order agree, which is
      // what lets a test say "page two starts at Show 10".
      title: `Show ${String(i).padStart(2, "0")}`,
      ...over,
    }),
  );
}

function listReply(
  items: TrackedMedia[],
  args: Record<string, unknown> = {},
  caps: ReplyCapabilities = CARD_CAPS,
): Promise<Reply> {
  return dispatchCommand(
    fakeCtx({
      api: fakeClient({ getTrackedMedia: async () => items } as never),
      caps,
    }),
    "playlist",
    "list",
    args,
  );
}

describe("/playlist list — one card per title", () => {
  it("gives every title its own card, with its poster and its link", async () => {
    const reply = await listReply([
      media({
        id: "media:1",
        title: "Frieren",
        imageUrl: "https://art.test/frieren.jpg",
        url: "https://anilist.test/frieren",
        meta: { episodes: 28 } as TrackedMedia["meta"],
      }),
    ]);

    expect(reply.card).toMatchObject({
      title: "Frieren",
      url: "https://anilist.test/frieren",
      // `inset` and never `hero`: ten posters at full width stop being a list.
      image: {
        url: "https://art.test/frieren.jpg",
        prominence: "inset",
        alt: "Frieren",
      },
    });
    expect(reply.card?.fields).toEqual([
      { label: "Kind", value: "Anime" },
      { label: "Progress", value: "3 of 28" },
    ]);
  });

  it("counts in the unit the KIND uses, not the one the field is named after", async () => {
    // `watchedEpisodes` stores chapters too, so the noun has to come from the
    // kind — otherwise a manga card reads "2 episodes" beside "Kind: Manga".
    const anime = await listReply([media({ watchedEpisodes: [1, 2] })]);
    expect(anime.card?.fields).toContainEqual({
      label: "Progress",
      value: "2 episodes so far",
    });
    const manga = await listReply([
      media({ kind: "manga", watchedEpisodes: [1, 2] }),
    ]);
    expect(manga.card?.fields).toContainEqual({
      label: "Progress",
      value: "2 chapters so far",
    });
  });

  it("puts the same unit on the button beside it", async () => {
    const manga = await listReply([media({ kind: "manga", title: "Berserk" })]);
    expect(manga.actions?.[0].label).toBe("+1 ch · Berserk");
    const anime = await listReply([media({ title: "Frieren" })]);
    expect(anime.actions?.[0].label).toBe("+1 ep · Frieren");
    // Webtoons are numbered in episodes by the platforms that publish them —
    // the reader's word, not the neighbouring manga row's.
    const webtoon = await listReply([
      media({ kind: "webtoon", title: "Tower of God" }),
    ]);
    expect(webtoon.actions?.[0].label).toBe("+1 ep · Tower of God");
  });

  it("calls an untouched title not started, rather than nothing", async () => {
    const reply = await listReply([media({ watchedEpisodes: [] })]);
    expect(reply.card?.fields).toContainEqual({
      label: "Progress",
      value: "Not started yet",
    });
  });

  it("reads the list without reordering the caller's array", async () => {
    // The sort is in place. Without a copy, reading the playlist silently
    // reorders whatever the client handed back — a side effect of a GET.
    const items = [
      media({ id: "media:1", kind: "manga", title: "Zed" }),
      media({ id: "media:2", kind: "anime", title: "Alpha" }),
    ];
    const order = items.map((m) => m.id);
    await listReply(items);
    expect(items.map((m) => m.id)).toEqual(order);
  });

  it("names serial fiction as a format, not as a genre", async () => {
    // "Kind: Fiction" beside "Kind: Book" reads as a genre — and most books
    // are fiction.
    const reply = await listReply([media({ kind: "fiction", title: "Worm" })]);
    expect(reply.card?.fields).toContainEqual({
      label: "Kind",
      value: "Serial fiction",
    });
  });

  it("leaves a film with no progress row rather than an empty one", async () => {
    const reply = await listReply([
      media({ kind: "movie", title: "Arrival", watchedEpisodes: [] }),
    ]);
    expect(reply.card?.fields).toEqual([{ label: "Kind", value: "Movie" }]);
  });

  it("reports a finished title as finished, whatever its kind", async () => {
    const reply = await listReply([
      media({ completedAt: "2026-08-01T00:00:00.000Z" }),
    ]);
    expect(reply.card?.fields).toContainEqual({
      label: "Progress",
      value: "Finished ✓",
    });
  });

  it("does not repeat the titles in the words above the cards", async () => {
    // The rows ARE the cards. Listing them again in `text` says everything
    // twice on any platform that draws both, which is what this command
    // shipped as.
    const reply = await listReply(shelf(3));
    expect(reply.text).not.toContain("Show 00");
    expect(reply.text).toContain("In your playlist");
  });
});

describe("/playlist list — the +1 ep button names its subject", () => {
  it("puts the title on the button, so four of them are four different things", async () => {
    const reply = await listReply([
      media({ id: "media:1", title: "Frieren" }),
      media({ id: "media:2", title: "Dandadan" }),
    ]);
    const labels = (reply.actions ?? []).map((b) => b.label);
    expect(labels).toHaveLength(2);
    expect(new Set(labels).size).toBe(2);
    for (const label of labels) expect(label).toContain("+1 ep");
    expect(labels.some((l) => l.includes("Frieren"))).toBe(true);
    expect(labels.some((l) => l.includes("Dandadan"))).toBe(true);
  });

  it("keeps two titles that differ only at the end apart in a tight label", async () => {
    // The real case: a long shared prefix and a season number at the end.
    // Trimming the tail — which is what `degrade`'s clamp does — would make
    // these two buttons read identically.
    const reply = await listReply(
      [
        media({ id: "media:1", title: "Attack on Titan Final Season Part 1" }),
        media({ id: "media:2", title: "Attack on Titan Final Season Part 2" }),
      ],
      {},
      { ...CARD_CAPS, limits: { ...DISCORD_LIMITS, labelChars: 24 } },
    );

    const labels = (reply.actions ?? []).map((b) => b.label);
    expect(labels).toHaveLength(2);
    expect(labels[0]).not.toBe(labels[1]);
    for (const label of labels) expect(label.length).toBeLessThanOrEqual(24);
  });

  it("never cuts a title in half a character, at any budget", async () => {
    // An emoji is two code units. Cutting between them yields a lone surrogate,
    // which renders as U+FFFD — not a shortened label, a broken one. There are
    // TWO cut points, the head and the tail, and whether either lands on a pair
    // boundary depends on the budget: at a single width one of the two nudges
    // can be deleted with every test still green. So sweep the widths.
    for (let labelChars = 10; labelChars <= 40; labelChars++) {
      const reply = await listReply(
        [media({ title: "🎬".repeat(50) })],
        {},
        { ...CARD_CAPS, limits: { ...DISCORD_LIMITS, labelChars } },
      );
      const label = reply.actions?.[0].label ?? "";
      expect(label, `${labelChars}`).not.toContain("�");
      // No unpaired surrogate anywhere in it.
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
    // Nothing left to name with, so the button says what it does and the
    // typed door still carries the title.
    expect(reply.actions?.[0].label).toBe("+1 ep");
    expect(reply.actions?.[0].textFallback).toBe("/playlist ep Frieren");
  });

  it("keeps the many→select fork, with distinct rows", async () => {
    const many = shelf(9);
    const reply = await listReply(many, {}, { ...CARD_CAPS, maxButtons: 5 });
    expect(reply.actions).toBeUndefined();
    const labels = (reply.choices?.options ?? []).map((o) => o.label);
    expect(labels).toHaveLength(9);
    expect(new Set(labels).size).toBe(9);
    // One select spans every kind at once, so its placeholder cannot name a
    // unit: "Mark an episode" over a row reading "+1 ch" contradicts itself.
    expect(reply.choices?.placeholder).not.toMatch(/episode|chapter/i);
  });
});

describe("/playlist list — paging", () => {
  it("pages at the platform's card limit rather than spilling into follow-ups", async () => {
    const reply = await listReply(shelf(24));
    // Ten cards is Discord's ceiling: one page is one message, so a row and
    // its button are never on different messages.
    expect([reply.card, ...(reply.cards ?? [])]).toHaveLength(10);
    expect(reply.paging).toMatchObject({ page: 1, pageCount: 3 });
    expect(reply.followUps).toBeUndefined();
  });

  it("draws no paging at all for a list that fits", async () => {
    const reply = await listReply(shelf(4));
    expect(reply.paging).toBeUndefined();
  });

  it("hands the next page the pages it says it has", async () => {
    const two = await listReply(shelf(24), { page: 2 });
    expect(two.paging).toMatchObject({ page: 2, pageCount: 3 });
    expect(two.card?.title).toBe("Show 10");
    const three = await listReply(shelf(24), { page: 3 });
    expect(three.card?.title).toBe("Show 20");
    expect([three.card, ...(three.cards ?? [])]).toHaveLength(4);
  });

  it("shows the last page rather than nothing when the list has shrunk", async () => {
    // A button drawn against a longer list, pressed after two titles were
    // finished and filtered away.
    const reply = await listReply(shelf(12), { page: 9 });
    expect(reply.paging).toMatchObject({ page: 2, pageCount: 2 });
  });

  it("says how much of the list this page is", async () => {
    const reply = await listReply(shelf(24));
    expect(reply.text).toBe("In your playlist — 10 of 24:");
  });

  it("names a page that exists in the typed fallback, at both ends", async () => {
    const first = await listReply(shelf(24));
    expect(first.paging?.textFallback).toBe("/playlist list page:2");
    // On the last page the only page to name is the one behind you.
    const last = await listReply(shelf(24), { page: 3 });
    expect(last.paging?.textFallback).toBe("/playlist list page:2");
  });

  it("carries the filter through the fallback and the cursor", async () => {
    const mixed = [...shelf(12), ...shelf(12, { kind: "manga" })].map(
      (m, i) => ({
        ...m,
        id: `media:${i}`,
      }),
    );
    const reply = await listReply(mixed, { kind: "anime" });
    expect(reply.paging?.cursor).toBe("pl:anime");
    expect(reply.paging?.textFallback).toBe("/playlist list kind:anime page:2");
  });

  it("leaves the page controls room out of the button budget", async () => {
    // `degrade` reserves PAGE_CONTROL_SLOTS before clamping `actions`, so a
    // handler that emitted a full budget of buttons would watch two of them
    // overflow onto a message of their own.
    const caps = { ...CARD_CAPS, maxButtons: 8 };
    const reply = await listReply(shelf(24), {}, caps);
    expect(reply.paging).toBeDefined();
    expect(reply.actions?.length ?? 0).toBeLessThanOrEqual(
      8 - PAGE_CONTROL_SLOTS,
    );
    // And what survives folding is not an overflow message.
    expect(degrade(reply, caps).followUps).toBeUndefined();
  });

  it("orders by kind, then unfinished first, then alphabetically", async () => {
    const reply = await listReply([
      media({ id: "media:1", kind: "manga", title: "Berserk" }),
      media({
        id: "media:2",
        kind: "anime",
        title: "Aardvark",
        completedAt: "2026-08-01T00:00:00.000Z",
      }),
      media({ id: "media:3", kind: "anime", title: "Zenith" }),
    ]);
    const titles = [reply.card, ...(reply.cards ?? [])].map((c) => c?.title);
    // anime before manga (the enum's order); within anime, the unfinished
    // "Zenith" ahead of the finished "Aardvark".
    expect(titles).toEqual(["Zenith", "Aardvark", "Berserk"]);
  });
});

describe("/playlist list — the cursor", () => {
  it("fits inside the page-turn budget on every platform we know", async () => {
    const reply = await listReply(shelf(24));
    const cursor = reply.paging?.cursor ?? "";
    expect(cursor.length).toBeLessThanOrEqual(
      pageCursorBudget(DISCORD_LIMITS.actionIdChars),
    );
    // And the conservative budget a caller with no platform in hand gets, so
    // the button encodes inline rather than living on the store's TTL.
    expect(cursor.length).toBeLessThanOrEqual(pageCursorBudget());
  });

  it("round-trips through a button id unchanged", async () => {
    const reply = await listReply(shelf(24), { kind: "anime" });
    const paging = reply.paging;
    if (!paging) throw new Error("expected a paged reply");

    const id = encodeAction(
      { kind: "page.turn", cursor: paging.cursor, page: paging.page + 1 },
      DISCORD_LIMITS.actionIdChars,
    );
    expect(decodeAction(id)).toEqual({
      kind: "page.turn",
      cursor: "pl:anime",
      page: 2,
    });
  });
});

describe("the page.turn action", () => {
  const items = shelf(24);
  const ctx = () =>
    fakeCtx({
      api: fakeClient({ getTrackedMedia: async () => items } as never),
      caps: CARD_CAPS,
    });

  it("is registered — a page button is not a button from an older Pendi", async () => {
    const reply = await dispatchAction(ctx(), {
      kind: "page.turn",
      cursor: "pl:*",
      page: 2,
    });
    expect(reply.text).not.toContain("older Pendi");
    expect(reply.card?.title).toBe("Show 10");
    expect(reply.paging).toMatchObject({ page: 2, pageCount: 3 });
  });

  it("re-reads rather than remembering, so a turned page is current", async () => {
    // The same cursor against a shorter list: the answer is today's list, not
    // the one the button was drawn over.
    const shrunk = fakeCtx({
      api: fakeClient({ getTrackedMedia: async () => shelf(11) } as never),
      caps: CARD_CAPS,
    });
    const reply = await dispatchAction(shrunk, {
      kind: "page.turn",
      cursor: "pl:*",
      page: 2,
    });
    expect(reply.paging).toMatchObject({ page: 2, pageCount: 2 });
    expect([reply.card, ...(reply.cards ?? [])]).toHaveLength(1);
  });

  it("carries the filter the page was drawn under", async () => {
    const mixed = [
      ...shelf(12),
      ...shelf(12, { kind: "manga" }).map((m) => ({
        ...m,
        id: `manga:${m.id}`,
      })),
    ];
    const filtered = fakeCtx({
      api: fakeClient({ getTrackedMedia: async () => mixed } as never),
      caps: CARD_CAPS,
    });
    const reply = await dispatchAction(filtered, {
      kind: "page.turn",
      cursor: "pl:manga",
      page: 2,
    });
    expect(reply.paging).toMatchObject({ page: 2, pageCount: 2 });
    for (const card of [reply.card, ...(reply.cards ?? [])]) {
      expect(card?.fields).toContainEqual({ label: "Kind", value: "Manga" });
    }
  });

  it("answers warmly for a cursor this build cannot read", async () => {
    for (const cursor of ["pl:nonsense", "nosuchlist:1", "pl", ""]) {
      const reply = await dispatchAction(ctx(), {
        kind: "page.turn",
        cursor,
        page: 2,
      });
      expect(reply.text, cursor).toContain("older Pendi");
    }
  });

  it("finds no list in a name JavaScript put on every object", async () => {
    // The cursor arrives from a platform. Looked up in a plain object,
    // `constructor` resolves to `Object`, which is callable and returns
    // something truthy — a non-Reply handed back as though a list had drawn it.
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
  it("loses the pictures and the layout, never a title or a door", async () => {
    const reply = await listReply(shelf(24), {}, TEXT_CAPS);
    const folded = degrade(reply, TEXT_CAPS);

    expect(folded.card).toBeUndefined();
    expect(folded.cards).toBeUndefined();
    expect(folded.actions).toBeUndefined();
    expect(folded.paging).toBeUndefined();

    // Every title on the page is in the words.
    for (let i = 0; i < 5; i++) {
      expect(folded.text).toContain(`Show ${String(i).padStart(2, "0")}`);
    }
    // Every `+1 ep` is still reachable by typing.
    expect(folded.text).toContain("/playlist ep Show 00");
    // And so is the next page.
    expect(folded.text).toContain("Page 1 of 5 — /playlist list page:2");
  });

  it("pages by a readable number where cards are folded into words", async () => {
    // A text platform draws no cards, so its `cards` limit — 1, conservatively
    // — describes nothing. Paging by it would hand somebody a playlist one
    // title at a time; paging by ten would hand them a fifty-line message,
    // since a folded card is up to five lines.
    const reply = await listReply(shelf(24), {}, TEXT_CAPS);
    expect(reply.paging).toMatchObject({ page: 1, pageCount: 5 });
    expect([reply.card, ...(reply.cards ?? [])]).toHaveLength(5);
  });

  it("pages a text platform by the readable number even when it declares cards", async () => {
    // A declared `cards` is a count of cards DRAWN, and the text tier draws
    // none — it folds each into five lines of words. Without this clause a text
    // bridge that supplied Discord's limits would page by ten, which is a
    // fifty-line message. Both default fixtures omit `limits`, so only a
    // declaring text platform can tell the two clauses apart.
    const reply = await listReply(shelf(24), {}, {
      ...TEXT_CAPS,
      limits: DISCORD_LIMITS,
    } as ReplyCapabilities);
    expect(reply.paging?.pageCount).toBe(5);
  });

  it("does not page a rich platform one card at a time because it declared nothing", async () => {
    // RICH_CAPS supplies no `limits`, so `capLimit` answers 1 out of the
    // conservative floor — which as a page size turns a 24-title playlist into
    // 24 pages. An adapter that declares nothing gets a readable page instead.
    const reply = await listReply(shelf(24), {}, RICH_CAPS);
    expect(reply.paging?.pageCount).toBe(5);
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

describe("/playlist list — an empty answer tells the truth", () => {
  it("says the playlist is empty only when it is", async () => {
    const reply = await listReply([]);
    expect(reply.text).toContain("Your playlist is empty");
  });

  it("blames the filter, not the playlist, when the filter is what emptied it", async () => {
    const reply = await listReply(shelf(3), { kind: "manga" });
    expect(reply.text).toContain("Nothing under Manga");
    expect(reply.text).not.toContain("playlist is empty");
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
      // One thing, shown properly.
      image: { url: "https://art.test/frieren.jpg", prominence: "hero" },
    });
  });

  it("gives several hits a poster each, inset so they still read as a list", async () => {
    const reply = await search([
      hit({ externalId: "1", title: "Frieren" }),
      hit({ externalId: "2", title: "Frieren OVA" }),
    ]);
    const cards = [reply.card, ...(reply.cards ?? [])];
    expect(cards).toHaveLength(2);
    for (const card of cards) expect(card?.image?.prominence).toBe("inset");
    expect(reply.choices?.options).toHaveLength(2);
  });

  it("never trades a way to pick for a picture it cannot draw", async () => {
    // Twelve hits on a platform that draws ten cards: ten posters, and still
    // twelve ways to choose.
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
