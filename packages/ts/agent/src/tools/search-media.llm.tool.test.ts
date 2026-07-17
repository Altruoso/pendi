import { describe, expect, it, vi } from "vitest";
import { ChatCard } from "@pendi/types";
import type { MediaSearchResult } from "@pendi/types";
import type { ToolCtx } from "./types";
import { searchMediaTool } from "./search-media.llm.tool";

function fakeCtx(results: MediaSearchResult[], providers = ["anilist"]) {
  const search = vi.fn(async () => ({ providers, results }));
  return {
    userId: "u1",
    profile: {},
    mediaSearch: { search },
  } as unknown as ToolCtx;
}

const MATCH: MediaSearchResult = {
  provider: "anilist",
  externalId: "101",
  kind: "manga",
  title: "Frieren: Beyond Journey's End",
  year: 2020,
  imageUrl: "https://cdn.anilist.co/frieren.jpg",
  url: "https://anilist.co/manga/101",
  subtitle: "Fantasy",
};

describe("search_media — media picker card", () => {
  it("attaches a picker card whose tiles carry the exact committing track_media call", async () => {
    const ctx = fakeCtx([
      MATCH,
      {
        ...MATCH,
        externalId: "102",
        title: "Frieren Vol. 2",
        imageUrl: undefined,
      },
    ]);
    const outcome = await searchMediaTool.run(ctx, { query: "frieren" });

    // The card validates as a ChatCard and is UI-only — the model-facing
    // result stays the plain matches JSON.
    const card = ChatCard.parse(outcome.card);
    if (card.kind !== "media_picker") throw new Error("expected media_picker");
    expect(card.items).toHaveLength(2);

    const tile = card.items[0];
    expect(tile.title).toBe(MATCH.title);
    expect(tile.mediaKind).toBe("manga");
    expect(tile.subtitle).toBe("2020 · Manga · Fantasy");
    expect(tile.imageUrl).toBe(MATCH.imageUrl);
    // The tap payload is the committing call: same shape a preview's Confirm
    // re-issues, write flag already on, gated by COMMITTABLE_TOOLS server-side.
    expect(tile.commit).toEqual({
      tool: "track_media",
      input: {
        provider: "anilist",
        externalId: "101",
        kind: "manga",
        title: MATCH.title,
        imageUrl: MATCH.imageUrl,
        url: MATCH.url,
        confirm: true,
      },
    });

    // No art → tile renders the kind icon (no imageUrl on tile OR commit).
    expect(card.items[1].imageUrl).toBeUndefined();
    expect(
      (card.items[1].commit.input as { imageUrl?: string }).imageUrl,
    ).toBeUndefined();

    const result = outcome.result as { ok: boolean; matches: unknown[] };
    expect(result.ok).toBe(true);
    expect(result.matches).toHaveLength(2);
  });

  it("batch-resolves recommendation titles into ONE picker (exact match wins, misses reported, dupes collapsed)", async () => {
    const frieren = MATCH;
    const clone = { ...MATCH, externalId: "999", title: "Frieren (2020)" };
    const search = vi.fn(async (q: string) => {
      if (q === "Frieren: Beyond Journey's End")
        return { providers: ["anilist"], results: [clone, frieren] }; // exact 2nd
      if (q === "Berserk")
        return {
          providers: ["anilist"],
          results: [{ ...MATCH, externalId: "202", title: "Berserk" }],
        };
      if (q === "Dupe of Berserk")
        return {
          providers: ["anilist"],
          results: [{ ...MATCH, externalId: "202", title: "Berserk" }],
        };
      return { providers: ["anilist"], results: [] };
    });
    const ctx = {
      userId: "u1",
      profile: {},
      mediaSearch: { search },
    } as unknown as ToolCtx;

    const outcome = await searchMediaTool.run(ctx, {
      titles: [
        "Frieren: Beyond Journey's End",
        "Berserk",
        "Dupe of Berserk",
        "No Such Manga",
      ],
      kind: "manga",
    });

    // Every title resolved with the caller's kind narrowing applied.
    expect(search).toHaveBeenCalledTimes(4);
    expect(search).toHaveBeenCalledWith("Berserk", "manga");

    const card = ChatCard.parse(outcome.card);
    if (card.kind !== "media_picker") throw new Error("expected media_picker");
    // Exact-title hit beat the provider's first result; dupe collapsed; miss dropped.
    expect(card.items.map((i) => i.title)).toEqual([
      "Frieren: Beyond Journey's End",
      "Berserk",
    ]);
    const result = outcome.result as { ok: boolean; missed: string[] };
    expect(result.ok).toBe(true);
    expect(result.missed).toEqual(["No Such Manga"]);
    expect(outcome.summary).toContain("2 of 4");
  });

  it("drops non-https art and omits the card when nothing matched", async () => {
    const insecure = await searchMediaTool.run(
      fakeCtx([{ ...MATCH, imageUrl: "http://cdn.anilist.co/frieren.jpg" }]),
      { query: "frieren" },
    );
    const card = ChatCard.parse(insecure.card);
    if (card.kind !== "media_picker") throw new Error("expected media_picker");
    expect(card.items[0].imageUrl).toBeUndefined();

    const empty = await searchMediaTool.run(fakeCtx([]), { query: "frieren" });
    expect(empty.card).toBeUndefined();
  });
});
