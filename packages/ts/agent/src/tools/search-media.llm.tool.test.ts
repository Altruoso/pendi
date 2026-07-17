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
      { ...MATCH, externalId: "102", title: "Frieren Vol. 2", imageUrl: null },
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
