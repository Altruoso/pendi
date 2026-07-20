import { describe, expect, it, vi } from "vitest";
import { AnilistClient } from "./anilist.js";
import { OpenLibraryClient } from "./openlibrary.js";
import { TmdbClient } from "./tmdb.js";
import { TvmazeClient } from "./tvmaze.js";
import { COVER_OPTIONS_MAX, coverOptions } from "./service.js";
import type { MediaProviders } from "./ports.js";

// The injectable-fetch seam is the package's designed test surface: hand each
// client a fake fetch and assert on the normalized https urls that come out.

const jsonFetch = (payload: unknown) =>
  vi.fn(
    async (..._args: Parameters<typeof globalThis.fetch>) =>
      new Response(JSON.stringify(payload), { status: 200 }),
  );

const stubProviders = (over: Partial<MediaProviders> = {}): MediaProviders => ({
  anilist: {
    id: "anilist",
    available: true,
    search: async () => [],
    detail: async () => null,
    upcomingEpisodes: async () => [],
    coverOptions: async () => [],
  },
  tmdb: {
    id: "tmdb",
    available: true,
    search: async () => [],
    detail: async () => null,
    upcomingFor: async () => [],
    coverOptions: async () => [],
  },
  openLibrary: {
    id: "openlibrary",
    available: true,
    search: async () => [],
    coverOptions: async () => [],
  },
  igdb: {
    id: "igdb",
    available: true,
    searchGames: async () => [],
    upcomingFor: async () => [],
    coverOptions: async () => [],
  },
  tvmaze: {
    id: "tvmaze",
    available: true,
    search: async () => [],
    upcomingFor: async () => [],
    coverOptions: async () => [],
  },
  hltb: { stats: async () => null },
  ...over,
});

describe("coverOptions fan-out", () => {
  it("routes by provider + kind and normalizes the answer", async () => {
    const tmdb = vi.fn(async () => [
      "https://img.example/a.jpg",
      "https://img.example/a.jpg", // dupe → dropped
      "http://img.example/plain.jpg", // non-https → dropped
      "https://img.example/b.jpg",
    ]);
    const providers = stubProviders({
      tmdb: { ...stubProviders().tmdb, coverOptions: tmdb },
    });

    const urls = await coverOptions(providers, "tmdb", "42", "tv");

    expect(tmdb).toHaveBeenCalledWith("42", "tv");
    expect(urls).toEqual([
      "https://img.example/a.jpg",
      "https://img.example/b.jpg",
    ]);
  });

  it("leads with the source's current default art, deduped by image not size", async () => {
    // The default (via detail) is the guaranteed way back once an
    // alternative occupies imageUrl; the same poster at another CDN size is
    // one choice, not two.
    const base = stubProviders();
    const providers = stubProviders({
      tmdb: {
        ...base.tmdb,
        detail: async () => ({
          provider: "tmdb",
          externalId: "42",
          kind: "tv" as const,
          title: "X",
          imageUrl: "https://image.tmdb.org/t/p/w342/one.jpg",
          genres: [],
        }),
        coverOptions: async () => [
          "https://image.tmdb.org/t/p/w500/one.jpg",
          "https://image.tmdb.org/t/p/w500/two.jpg",
        ],
      },
    });
    expect(await coverOptions(providers, "tmdb", "42", "tv")).toEqual([
      "https://image.tmdb.org/t/p/w342/one.jpg",
      "https://image.tmdb.org/t/p/w500/two.jpg",
    ]);
  });

  it("answers [] for unknown providers and kind mismatches", async () => {
    const providers = stubProviders();
    expect(await coverOptions(providers, "rss", "x", "webtoon")).toEqual([]);
    expect(await coverOptions(providers, "tmdb", "42", "game")).toEqual([]);
    expect(await coverOptions(providers, "igdb", "42", "tv")).toEqual([]);
  });

  it("caps the sheet and survives a throwing port", async () => {
    const many = Array.from(
      { length: 30 },
      (_, i) => `https://img.example/${i}.jpg`,
    );
    const providers = stubProviders({
      anilist: {
        ...stubProviders().anilist,
        coverOptions: async () => many,
      },
      tvmaze: {
        ...stubProviders().tvmaze,
        coverOptions: async () => {
          throw new Error("boom");
        },
      },
    });
    expect(
      (await coverOptions(providers, "anilist", "1", "anime")).length,
    ).toBe(COVER_OPTIONS_MAX);
    expect(await coverOptions(providers, "tvmaze", "1", "tv")).toEqual([]);
  });
});

describe("client adapters", () => {
  it("AniList: both cover sizes + banner, in that order", async () => {
    const fetch = jsonFetch({
      data: {
        Media: {
          coverImage: {
            large: "https://cdn.anilist/l.jpg",
            extraLarge: "https://cdn.anilist/xl.jpg",
          },
          bannerImage: "https://cdn.anilist/banner.jpg",
        },
      },
    });
    const client = new AnilistClient({ fetch });
    expect(await client.coverOptions("123")).toEqual([
      "https://cdn.anilist/xl.jpg",
      "https://cdn.anilist/l.jpg",
      "https://cdn.anilist/banner.jpg",
    ]);
  });

  it("TMDB: /images posters at w500", async () => {
    const fetch = jsonFetch({
      posters: [{ file_path: "/one.jpg" }, {}, { file_path: "/two.jpg" }],
    });
    const client = new TmdbClient({ apiKey: "k", fetch });
    expect(await client.coverOptions("42", "movie")).toEqual([
      "https://image.tmdb.org/t/p/w500/one.jpg",
      "https://image.tmdb.org/t/p/w500/two.jpg",
    ]);
    const url = String(fetch.mock.calls[0]?.[0]);
    expect(url).toContain("/movie/42/images");
  });

  it("Open Library: covers list at -L, junk ids dropped", async () => {
    const fetch = jsonFetch({ covers: [111, -1, 222] });
    const client = new OpenLibraryClient({ fetch });
    expect(await client.coverOptions("OL45804W")).toEqual([
      "https://covers.openlibrary.org/b/id/111-L.jpg",
      "https://covers.openlibrary.org/b/id/222-L.jpg",
    ]);
  });

  it("TVmaze: original before medium; a failed lookup answers []", async () => {
    const ok = jsonFetch({
      image: {
        medium: "https://tvmaze.example/m.jpg",
        original: "https://tvmaze.example/o.jpg",
      },
    });
    expect(await new TvmazeClient({ fetch: ok }).coverOptions("7")).toEqual([
      "https://tvmaze.example/o.jpg",
      "https://tvmaze.example/m.jpg",
    ]);
    const down = vi.fn(async () => new Response("nope", { status: 500 }));
    expect(await new TvmazeClient({ fetch: down }).coverOptions("7")).toEqual(
      [],
    );
  });
});
