/**
 * @pendi/presets — curated catalogs behind the "Suggestions" tabs.
 *
 * Pure data + filter helpers (no I/O), so it works identically hosted,
 * self-hosted, and on-device. Catalogs are filterable by the user's profile
 * (age, region, existing entries); the optional AI "more ideas" layer in the
 * API *supplements* these, it never replaces them.
 */
export * from "./goals.js";
export * from "./amenities.js";
export * from "./seeding.js";
export * from "./feeds.js";
