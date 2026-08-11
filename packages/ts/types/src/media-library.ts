// The user's own media: the saved library and its tree, the clip picker it
// saves from, and the presigned uploads that fill it.

import { z } from "zod";
import { KlipyAttachmentInput } from "./message-media.js";

// ── Media library (custom emoji / sticker / saved gif / widget media) ────────
// A personal (and optionally instance-`global`) library. An emoji and a sticker
// are the SAME asset — `kind` is only the picker's default size hint; render
// size is driven by `:code:` (inline) vs `::code::` (block) in message text.
// emoji/sticker/gif uploads are transcoded to WebP server-side; a saved Klipy
// gif keeps its CDN url. `keywords` power the `:`-autocomplete (so `:amazed:`
// and `:surprised:` can resolve the same art).
//
// `media` is the odd one out: a full-fidelity image OR video the user picks for
// the home "Showcase" widget. It is stored AS-IS (no WebP transcode, so APNG /
// animated WebP / alpha GIF / video survive intact), allows a larger 25 MB cap,
// carries no shortcode, and is served with a long-lived, cacheable presigned GET
// (a heavy video must not re-download on every render — see the library service).

export const LibraryItemKind = z.enum([
  "emoji",
  "sticker",
  "gif",
  "media",
  "tree",
]);
export type LibraryItemKind = z.infer<typeof LibraryItemKind>;

/** A 3D tree recipe (FloraSynth). Deterministic: re-baking a spec yields the
 *  same geometry, so the recipe is the source of truth. Stored as `tree` library
 *  item metadata; @pendi/florasynth re-exports this inferred type. */
export const TreeSpec = z.object({
  presetId: z.string().max(64),
  seed: z.number().int().nonnegative(),
  lightAngleDeg: z.number(),
  foliageDensity: z.number(),
  foliageSize: z.number(),
  growthPerTapYears: z.number(),
  growthCapYears: z.number(),
  startYears: z.number(),
  paramOverrides: z
    .record(z.string(), z.union([z.number(), z.boolean()]))
    .optional(),
});
export type TreeSpec = z.infer<typeof TreeSpec>;

/** Mode-agnostic input for persisting a baked tree to the library. The raw bytes
 *  are uploaded to S3 (hosted) or stored inline (on-device); both paths end with
 *  a `tree` LibraryItem. Carries binary, so it's a plain interface, not a schema. */
export interface SaveTreeInput {
  /** The encoded BakedTree bundle (all growth stages). */
  blob: ArrayBuffer;
  /** The PNG thumbnail bytes. */
  thumbnail: ArrayBuffer;
  spec: TreeSpec;
  keywords?: string[];
}

/** Mode-agnostic input for persisting a Showcase `media` item to the library. The
 *  raw bytes are uploaded to S3 (hosted) or stored inline (on-device); both paths
 *  end with a `media` LibraryItem. Stored as-is (no transcode), so animated/alpha
 *  formats and video survive. Carries binary, so it's a plain interface. */
export interface SaveMediaInput {
  /** The original media bytes (image or video). */
  bytes: ArrayBuffer;
  mimeType: string;
  keywords?: string[];
  width?: number;
  height?: number;
  durationMs?: number;
}

export const LibraryItemScope = z.enum(["user", "global"]);
export type LibraryItemScope = z.infer<typeof LibraryItemScope>;

/** Shortcodes are lowercased; matched as `:code:` / `::code::` in message text. */
export const SHORTCODE_RE = /^[a-z0-9_+-]{2,32}$/;
export const MAX_KEYWORDS = 16;
export const MAX_KEYWORD_LEN = 32;
/** Upload source allowlist for emoji/sticker/gif library assets (pre-transcode). */
export const LIBRARY_UPLOAD_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);
export const LIBRARY_MAX_BYTES = 8 * 1024 * 1024; // 8 MB pre-transcode

/** Upload allowlist for `media` (Showcase widget) assets — stored as-is, NOT
 *  transcoded, so animated/alpha formats and video survive. APNG arrives from
 *  browsers as `image/png`; `image/apng` is listed for callers that label it. */
export const LIBRARY_MEDIA_UPLOAD_MIME = new Set([
  "image/png",
  "image/apng",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "video/mp4",
  "video/webm",
]);
/** `media` is full-fidelity (incl. video), so it gets the larger message cap. */
export const LIBRARY_MEDIA_MAX_BYTES = 25 * 1024 * 1024; // 25 MB, stored as-is

/** Cover art (pursuits + tracked media) uploads ride the library `media`
 *  flow — same storage, same size cap — restricted to its image types (a
 *  cover is a poster, never a video). The upload lands in the user's library
 *  and is LINKED to the item (`coverItemId`); unlinking keeps the asset. */
export const COVER_IMAGE_MIME = [
  "image/png",
  "image/apng",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;
export const COVER_IMAGE_MAX_BYTES = LIBRARY_MEDIA_MAX_BYTES;

/** A `tree` library item is a baked-geometry blob (all growth stages) + a PNG
 *  thumbnail, both stored as-is under `library/{userId}/tree/`. */
export const LIBRARY_TREE_MAX_BYTES = 25 * 1024 * 1024; // 25 MB baked bundle
export const LIBRARY_TREE_BLOB_MIME = "application/octet-stream";
export function libraryTreeExt(contentType: string): string {
  return contentType === "image/png" ? "png" : "tree";
}

/** File extension for a stored `media` object, by content type (key suffix so
 *  the presigned GET serves a correct Content-Type for `<img>`/`<video>`). */
export function libraryMediaExt(contentType: string): string {
  switch (contentType) {
    case "image/png":
    case "image/apng":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/gif":
      return "gif";
    case "image/webp":
      return "webp";
    case "video/mp4":
      return "mp4";
    case "video/webm":
      return "webm";
    default:
      return "bin";
  }
}

const Keyword = z.string().trim().toLowerCase().min(1).max(MAX_KEYWORD_LEN);
const Shortcode = z
  .string()
  .trim()
  .toLowerCase()
  .regex(SHORTCODE_RE, "2–32 chars: a–z, 0–9, _ + -");

/** A resolved library entry as sent to clients. */
export const LibraryItem = z.object({
  id: z.string(),
  kind: LibraryItemKind,
  scope: LibraryItemScope,
  /** Whether the requesting user owns it (can edit/delete it). */
  owned: z.boolean(),
  /** Present for emoji/sticker; absent for gif. */
  shortcode: z.string().optional(),
  keywords: z.array(z.string()).default([]),
  source: z.enum(["upload", "klipy"]),
  /** S3 key for `source:"upload"` items — lets the client re-send a saved gif as
   *  an upload attachment (the server re-validates the prefix + HEADs it). */
  key: z.string().optional(),
  /** Display url — a freshly minted presigned GET for uploads, CDN url for klipy. */
  url: z.url(),
  previewUrl: z.url().optional(),
  mp4Url: z.url().optional(),
  blurPreview: z.string().optional(),
  mimeType: z.string().max(100),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  size: z.number().int().nonnegative().optional(),
  /** Clip length for `media` videos (drives the player; absent for images). */
  durationMs: z.number().int().nonnegative().optional(),
  /** Klipy provider slug (for share/report tracking) when source === "klipy". */
  sourceId: z.string().max(256).optional(),
  /** `tree` only — the recipe. `url` is the baked blob, `previewUrl` the thumbnail. */
  treeSpec: TreeSpec.optional(),
  /** `tree` only — mutable per-tree state (growth + settings + daily tally), shared by
   *  every dashboard placement of this tree. Kept loose here; @pendi/widgets owns the
   *  shape (TreeWidgetState). Absent until the tree is first watered/configured. */
  state: z.record(z.string(), z.unknown()).optional(),
  createdAt: z.iso.datetime(),
});
export type LibraryItem = z.infer<typeof LibraryItem>;

/** Replace a `tree` library item's mutable state blob (growth/settings/tally). The
 *  client owns + sends the whole merged object, so the server replaces it wholesale. */
export const UpdateTreeStateRequest = z.object({
  state: z.record(z.string(), z.unknown()),
});
export type UpdateTreeStateRequest = z.infer<typeof UpdateTreeStateRequest>;

/** Presign a raw upload before finalizing. `kind: "media"` routes to the
 *  store-as-is path (larger cap, video allowed, no transcode); anything else
 *  (the default) is an emoji/sticker/gif transcoded to WebP. */
export const LibraryPresignRequest = z.object({
  contentType: z.string().max(100),
  size: z.number().int().nonnegative(),
  sha256: z.string().optional(),
  kind: LibraryItemKind.optional(),
});
export type LibraryPresignRequest = z.infer<typeof LibraryPresignRequest>;

export const LibraryPresignResponse = z.object({
  /** Temp key the client PUTs the original bytes to; the server transcodes from it. */
  rawKey: z.string(),
  uploadUrl: z.url(),
  requiredHeaders: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
});
export type LibraryPresignResponse = z.infer<typeof LibraryPresignResponse>;

/** Finalize an uploaded asset into a library item. emoji/sticker/gif are
 *  transcoded to WebP server-side; `media` is stored as-is (the client supplies
 *  the real mimeType + probed dimensions/duration since the server never decodes
 *  it). gif + media carry no shortcode. */
export const CreateLibraryItemRequest = z
  .object({
    rawKey: z.string().min(1).max(512),
    kind: LibraryItemKind,
    shortcode: Shortcode.optional(),
    keywords: z.array(Keyword).max(MAX_KEYWORDS).default([]),
    scope: LibraryItemScope.default("user"),
    /** `media` only — the original content type + client-probed metadata. */
    mimeType: z.string().max(100).optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    durationMs: z.number().int().nonnegative().optional(),
    /** `tree` only — the PNG thumbnail key (separate upload) + the recipe. */
    thumbRawKey: z.string().min(1).max(512).optional(),
    treeSpec: TreeSpec.optional(),
  })
  .refine(
    (d) =>
      d.kind === "gif" ||
      d.kind === "media" ||
      d.kind === "tree" ||
      !!d.shortcode,
    { message: "Emoji and stickers need a shortcode", path: ["shortcode"] },
  );
export type CreateLibraryItemRequest = z.infer<typeof CreateLibraryItemRequest>;

/** Save a Klipy pick into the library as a reusable gif (no transcode). */
export const SaveClipToLibraryRequest = KlipyAttachmentInput.extend({
  keywords: z.array(Keyword).max(MAX_KEYWORDS).default([]),
  scope: LibraryItemScope.default("user"),
});
export type SaveClipToLibraryRequest = z.infer<typeof SaveClipToLibraryRequest>;

/** Quick-add another user's custom emoji/sticker (seen in a message) into your
 *  own library. The server copies their asset; `kind` is your choice (an emoji
 *  and a sticker are the same art at a different size). */
export const SaveEmojiToLibraryRequest = z.object({
  fromUserId: z.string().min(1).max(256),
  shortcode: Shortcode,
  kind: z.enum(["emoji", "sticker"]).default("emoji"),
});
export type SaveEmojiToLibraryRequest = z.infer<
  typeof SaveEmojiToLibraryRequest
>;

/** Lightweight catalog entry the composer + bubble renderer consume. */
export const EmojiCatalogEntry = z.object({
  shortcode: z.string(),
  url: z.url(),
  isSticker: z.boolean(),
  keywords: z.array(z.string()).default([]),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});
export type EmojiCatalogEntry = z.infer<typeof EmojiCatalogEntry>;

export const EmojiCatalog = z.array(EmojiCatalogEntry);
export type EmojiCatalog = z.infer<typeof EmojiCatalog>;

// ── Clip picker (GIFs / stickers / clips / memes via Klipy) ──────────────────
// A server-proxied, key-gated media picker for the chat composer. The Klipy key
// is server-only (it's a path segment in Klipy's URL), so the browser only ever
// talks to our /clips proxy; a picked item then rides on a message as
// MessageMedia { source: "klipy" }. Availability is reported IN the response
// (`available` / `aliveKinds`) so the UI shows a precise "needs a key" state
// without a separate capability call — same convention as media `providers[]`
// and places `provider`. Klipy is one source; the shapes below are neutral so a
// second provider (Giphy/Tenor) or an upload/emoji tab reuses them.

/** What the picker browses. Maps to Klipy resource prefixes server-side
 *  (gif→gifs, sticker→stickers, clip→clips, meme→static-memes). */
export const ClipKind = z.enum(["gif", "sticker", "clip", "meme"]);
export type ClipKind = z.infer<typeof ClipKind>;

export const ClipFeedMode = z.enum(["trending", "search", "recent"]);
export type ClipFeedMode = z.infer<typeof ClipFeedMode>;

/** One browsable item, normalized across Klipy's tiered (gif/sticker/meme) and
 *  single-file (clip) shapes. `url` is the best display rendition, `previewUrl`
 *  a lighter grid rendition; `slug` is Klipy's id for view/share/report. */
export const ClipItem = z.object({
  kind: ClipKind,
  slug: z.string(),
  title: z.string().optional(),
  url: z.url(),
  previewUrl: z.url(),
  mp4Url: z.url().optional(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  blurPreview: z.string().optional(),
});
export type ClipItem = z.infer<typeof ClipItem>;

/** A sponsored cell Klipy injects inline (≈3rd/4th grid position). `url` is an
 *  iframe source — the creative fires its own impression/click pixels — and it
 *  carries no slug, so it is never selectable or trackable on our side. */
export const ClipAd = z.object({
  url: z.url(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type ClipAd = z.infer<typeof ClipAd>;

/** Feed entries preserve Klipy's order so ads stay in their injected slots. */
export const ClipFeedEntry = z.discriminatedUnion("type", [
  z.object({ type: z.literal("content"), item: ClipItem }),
  z.object({ type: z.literal("ad"), ad: ClipAd }),
]);
export type ClipFeedEntry = z.infer<typeof ClipFeedEntry>;

/** A page of the picker. No total count — page forward while `hasNext`. */
export const ClipFeedResponse = z.object({
  entries: z.array(ClipFeedEntry),
  page: z.number().int().min(1),
  hasNext: z.boolean(),
  /** Masonry hints from Klipy (min content cell width; max ad upscaling %). */
  gridMinWidth: z.number().int().positive().optional(),
  adMaxResizePercent: z.number().int().min(0).optional(),
  /** False when the server has no Klipy key — the UI shows a teach panel. */
  available: z.boolean(),
  /** Which kinds Klipy reports healthy right now (gates the picker tabs). */
  aliveKinds: z.array(ClipKind).optional(),
});
export type ClipFeedResponse = z.infer<typeof ClipFeedResponse>;

/** A browse category (Klipy `{category,query,preview_url}`). Tapping it searches `query`. */
export const ClipCategory = z.object({
  label: z.string(),
  query: z.string(),
  previewUrl: z.url().optional(),
});
export type ClipCategory = z.infer<typeof ClipCategory>;

export const ClipCategoriesResponse = z.object({
  categories: z.array(ClipCategory),
  available: z.boolean(),
});
export type ClipCategoriesResponse = z.infer<typeof ClipCategoriesResponse>;

/** Fire-and-forget engagement signal Klipy expects: `view` on preview, `share`
 *  on pick/send (also populates the user's recents), `report` to flag. */
export const ClipTrackRequest = z.object({
  kind: ClipKind,
  slug: z.string().max(256),
  action: z.enum(["view", "share", "report"]),
  reason: z.string().max(500).optional(),
});
export type ClipTrackRequest = z.infer<typeof ClipTrackRequest>;

// ── Media uploads (S3, presigned) ────────────────────────────────────────────
// All user media (avatars, story photos/videos) lives in PRIVATE S3 storage.
// Clients upload directly to S3 with a presigned PUT, then call finalize;
// downloads are short-lived presigned GET URLs the API mints only after an
// access check. The limits below are the single source of truth shared by the
// API (validation) and the client (pre-flight + pickers).

/** Avatars: small, common web image types only. */
export const AVATAR_MIME = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024; // 2 MB

/** Circle photos: same small web image types + size budget as avatars. A circle
 *  icon is a group's "avatar", uploaded to private S3 and shown to its members
 *  (emoji/color remain the zero-upload fallback). */
export const CIRCLE_ICON_MIME = AVATAR_MIME;
export const CIRCLE_ICON_MAX_BYTES = AVATAR_MAX_BYTES;

/** Ask the API for a presigned upload. `size` is the exact byte length; `sha256`
 *  (lowercase hex) is optional — when present it's bound into the signature and
 *  re-checked on finalize. */
export const PresignUploadRequest = z.object({
  contentType: z.string().min(1),
  size: z.number().int().positive(),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});
export type PresignUploadRequest = z.infer<typeof PresignUploadRequest>;

/** Where + how to PUT the bytes. `requiredHeaders` MUST be sent verbatim on the
 *  PUT or the signature won't validate. */
export const PresignedUpload = z.object({
  key: z.string(),
  uploadUrl: z.url(),
  requiredHeaders: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
});
export type PresignedUpload = z.infer<typeof PresignedUpload>;

/** Confirm an upload landed — the server HEADs the object, checks size, and
 *  promotes the staged record to live. */
export const FinalizeUploadRequest = z.object({ key: z.string().min(1) });
export type FinalizeUploadRequest = z.infer<typeof FinalizeUploadRequest>;

/** A resolved avatar: either a presigned S3 GET URL (`kind: "s3"`, has
 *  `expiresAt`) or a provider CDN URL synced from a linked OAuth account
 *  (`kind: "url"`). Both are usable directly in `<img src>`. */
export const AvatarUrlResponse = z.object({
  kind: z.enum(["s3", "url"]),
  url: z.string(),
  expiresAt: z.iso.datetime().optional(),
});
export type AvatarUrlResponse = z.infer<typeof AvatarUrlResponse>;
