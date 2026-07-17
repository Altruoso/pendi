/**
 * @pendi/media-providers — the free-first media metadata + release provider
 * lineup (AniList, TMDB, IGDB, Open Library, plus the keyless TVmaze TV
 * backstop) with HowLongToBeat enrichment and the search / detail / release
 * fan-out. Every client takes an injectable `fetch` (defaulting to
 * `globalThis.fetch`) and an optional `onWarn` callback, so the hosted server
 * and the on-device local mode run the SAME provider code: the server wraps
 * these in thin `@Injectable`s that delegate here, and native constructs them
 * directly over the Tauri host fetch.
 */
export * from "./ports.js";
export * from "./anilist.js";
export * from "./openlibrary.js";
export * from "./tmdb.js";
export * from "./igdb.js";
export * from "./tvmaze.js";
export * from "./lineups.js";
export * from "./service.js";

// Re-export the shared HLTB client so consumers get the whole lineup from one
// package (it satisfies the `HltbPort` the fan-out reads).
export { HltbClient } from "@pendi/hltb";
export type { HltbStats, HltbClientOptions } from "@pendi/hltb";
