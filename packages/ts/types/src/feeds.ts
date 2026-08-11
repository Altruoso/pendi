// Feeds and the in-app reader: subscriptions, fetched items, and the folders
// that file them.

import { z } from "zod";

// ── Feeds & in-app reader ────────────────────────────────────────────────────

export const Feed = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string().default(""),
  siteUrl: z.string().optional(),
  imageUrl: z.string().optional(),
  lastPolledAt: z.iso.datetime().optional(),
  lastError: z.string().optional(),
});
export type Feed = z.infer<typeof Feed>;

export const FeedSubscription = z.object({
  feed: Feed,
  addedAt: z.iso.datetime(),
  folderId: z.string().optional(),
  order: z.number().int().optional(),
});
export type FeedSubscription = z.infer<typeof FeedSubscription>;

/** A curated/recommended feed (from @pendi/presets or AI). */
export const FeedRecommendation = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  blurb: z.string().default(""),
  tags: z.array(z.string()).default([]),
});
export type FeedRecommendation = z.infer<typeof FeedRecommendation>;

/** One reader item; `summary`/`content` are sanitized server-side at ingest. */
export const FeedItem = z.object({
  feedId: z.string(),
  feedTitle: z.string().default(""),
  guid: z.string(),
  title: z.string().default("(untitled)"),
  link: z.string().optional(),
  summary: z.string().default(""),
  content: z.string().optional(),
  imageUrl: z.string().optional(),
  /** Direct media enclosure (podcast audio / video file), when present. */
  videoUrl: z.string().optional(),
  videoType: z.string().optional(),
  publishedAt: z.iso.datetime().optional(),
  read: z.boolean().default(false),
});
export type FeedItem = z.infer<typeof FeedItem>;

/** One proxied feed fetch: meta + sanitized items. State lives client-side. */
export const FetchedFeed = z.object({
  feed: z.object({
    url: z.string(),
    title: z.string(),
    siteUrl: z.string().optional(),
    imageUrl: z.string().optional(),
  }),
  items: z.array(FeedItem).default([]),
});
export type FetchedFeed = z.infer<typeof FetchedFeed>;

/** A reader folder (user-scoped, ordered). `name` is deliberately unbounded on
 *  the ENTITY so any stored row still parses; the length rule lives on the
 *  write shape ({@link CreateReaderFolderRequest}), which is where it can be
 *  enforced without retroactively rejecting somebody's existing folder. */
export const ReaderFolder = z.object({
  id: z.string(),
  name: z.string(),
  order: z.number().int().default(0),
});
export type ReaderFolder = z.infer<typeof ReaderFolder>;

/** The user's whole reader organization — one GET on open. */
export const ReaderState = z.object({
  folders: z.array(ReaderFolder).default([]),
  subs: z.array(FeedSubscription).default([]),
});
export type ReaderState = z.infer<typeof ReaderState>;

/**
 * Subscribe to a feed by URL — the reader's one create path.
 *
 * `url` is a URL and not a bare string because the SERVER dereferences it: an
 * unparseable address survives the form, crosses the network, and comes back as
 * an opaque failure the person has to guess at, when the field itself could
 * have said so. `folderId` absent means the top level.
 *
 * Written to be usable from a plain function, not only from a `<form>`: the
 * reader's native iOS rows submit with no DOM form anywhere in the path, so the
 * validation has to sit in the shared submit rather than in the markup.
 */
export const SubscribeFeedRequest = z.object({
  url: z.url(),
  folderId: z.string().optional(),
});
export type SubscribeFeedRequest = z.infer<typeof SubscribeFeedRequest>;

/**
 * Name a reader folder — and the same shape a RENAME sends. The reader's folder
 * dialog is one form serving both, so they share one schema and cannot drift
 * into disagreeing about what a folder may be called.
 *
 * `max(80)` is not invented here. It is the bound the API has enforced on this
 * exact field all along, and it is what every other user-typed name in this
 * file settles on ({@link Tracker.name}, {@link TrackerGroup.name}). Trimmed
 * before the length check, so a name of nothing but spaces is empty rather than
 * valid — and so the trimming the callers already do by hand happens once, in
 * the shape.
 */
export const CreateReaderFolderRequest = z.object({
  name: z.string().trim().min(1).max(80),
});
export type CreateReaderFolderRequest = z.infer<
  typeof CreateReaderFolderRequest
>;
