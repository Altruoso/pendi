import { describe, expect, it } from "vitest";
import {
  ChatLookupResult,
  type MediaSearchResult,
  toChatLookupResults,
} from "./index";

const HIT: MediaSearchResult = {
  provider: "tvmaze",
  externalId: "82",
  kind: "tv",
  title: "Bridgerton",
  imageUrl: "https://static.tvmaze.com/b.jpg",
  year: 2020,
  url: "https://www.tvmaze.com/shows/82",
  subtitle: "Drama · Romance",
  meta: { episodes: 32, runtimeMin: 60 },
};

const wrap = (results: unknown[]) => ({
  id: "0f2a7c1e-2b7d-4b1e-9a51-3c1d2e3f4a5b",
  results,
  providers: ["tvmaze"],
});

describe("ChatLookupResult — the browser trust boundary", () => {
  it("accepts a well-formed provider hit", () => {
    const parsed = ChatLookupResult.parse(wrap([HIT]));
    expect(parsed.results[0].title).toBe("Bridgerton");
  });

  it("rejects non-https and javascript: art/links outright", () => {
    for (const bad of [
      { ...HIT, url: "javascript:alert(1)" },
      { ...HIT, url: "http://tvmaze.com/82" },
      { ...HIT, imageUrl: "data:image/png;base64,AAAA" },
    ]) {
      expect(ChatLookupResult.safeParse(wrap([bad])).success).toBe(false);
    }
  });

  it("rejects oversize strings, absurd numbers, and oversized batches", () => {
    for (const bad of [
      { ...HIT, title: "x".repeat(201) },
      { ...HIT, externalId: "x".repeat(65) },
      { ...HIT, year: 99999 },
      { ...HIT, meta: { episodes: Number.POSITIVE_INFINITY } },
      { ...HIT, meta: { runtimeMin: -5 } },
    ]) {
      expect(ChatLookupResult.safeParse(wrap([bad])).success).toBe(false);
    }
    expect(ChatLookupResult.safeParse(wrap(Array(41).fill(HIT))).success).toBe(
      false,
    );
  });

  it("sanitizer output always passes the strict parse", () => {
    const messy: MediaSearchResult[] = [
      HIT,
      // Real-world provider mess: nulls, http art, long subtitle, silly meta.
      {
        provider: "openlibrary",
        externalId: "OL123",
        kind: "book",
        title: `  ${"t".repeat(300)}  `,
        imageUrl: "http://covers.openlibrary.org/x.jpg",
        subtitle: "g".repeat(400),
        meta: { runtimeMin: Number.NaN },
      },
      // Hopeless rows drop instead of failing the batch.
      { provider: "", externalId: "1", kind: "tv", title: "No provider" },
      { provider: "anilist", externalId: "9", kind: "anime", title: "   " },
    ];
    const shaped = toChatLookupResults(messy);
    expect(shaped).toHaveLength(2);
    expect(shaped[1].title).toHaveLength(200);
    expect(shaped[1].imageUrl).toBeUndefined();
    expect(shaped[1].meta).toBeUndefined();
    expect(ChatLookupResult.safeParse(wrap(shaped)).success).toBe(true);
  });
});
