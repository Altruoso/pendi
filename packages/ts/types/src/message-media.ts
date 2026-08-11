// What rides along with a message: attachments and their send-time input,
// link and video embeds, and the reply snapshots frozen at send.

import { z } from "zod";

// ── Message media (provider-neutral attachment) ──────────────────────────────
// A message can carry one attachment alongside (or instead of) its text. The
// shape is deliberately provider-neutral: `source` says where it came from and
// `kind` what it is, so the gif/sticker/clip/meme picker (source "klipy"), and
// LATER user uploads (source "upload", kind image/video) and custom emoji, all
// ride the same field, the same wire, and the same bubble renderer. `sourceId`
// is the provider slug used for share/report tracking. Media renders directly
// from the provider/CDN url (see ClipItem for the Klipy picker contract).

export const MessageMediaKind = z.enum([
  "gif",
  "sticker",
  "clip",
  "meme",
  "image",
  "video",
  "file",
  "audio",
]);
export type MessageMediaKind = z.infer<typeof MessageMediaKind>;

/**
 * A voice note's precomputed amplitude bars (0–100), sampled at record time so
 * every viewer renders the same waveform without decoding the audio — Safari
 * can't decode a Chrome-recorded WebM/Opus blob, so peaks travel on the wire.
 */
export const VOICE_WAVEFORM_BARS = 48;

/** Where a media attachment originated. Extend as new sources are added. */
export const MessageMediaSource = z.enum(["klipy", "upload"]);
export type MessageMediaSource = z.infer<typeof MessageMediaSource>;

/**
 * An attachment carried by a message. `url` is the display rendition (animated
 * webp/gif, or mp4 for clips); `previewUrl` a lighter still/loop for lists.
 * `width`/`height` drive the bubble's aspect box so it never reflows on load.
 */
export const MessageMedia = z.object({
  kind: MessageMediaKind,
  source: MessageMediaSource,
  url: z.url(),
  previewUrl: z.url().optional(),
  mp4Url: z.url().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  /** base64 placeholder shown while the media loads (Klipy `blur_preview`). */
  blurPreview: z.string().optional(),
  title: z.string().max(200).optional(),
  mimeType: z.string().max(100).optional(),
  /** Provider slug for share/report tracking + de-dup (e.g. Klipy). */
  sourceId: z.string().max(256).optional(),
  /** Original filename + byte size, for uploaded image/video/file attachments. */
  filename: z.string().max(256).optional(),
  size: z.number().int().nonnegative().optional(),
  /** Voice note: clip length in ms, so the player shows the duration up front. */
  durationMs: z
    .number()
    .int()
    .nonnegative()
    .max(6 * 60 * 60 * 1000)
    .optional(),
  /** Voice note: VOICE_WAVEFORM_BARS amplitude samples (0–100) for the player. */
  waveform: z.array(z.number().min(0).max(100)).max(128).optional(),
});
export type MessageMedia = z.infer<typeof MessageMedia>;

/** Short label for a media message in previews / notifications / realtime. */
export function mediaPreviewLabel(kind: MessageMediaKind): string {
  switch (kind) {
    case "gif":
      return "GIF";
    case "sticker":
      return "Sticker";
    case "clip":
      return "Clip";
    case "meme":
      return "Meme";
    case "video":
      return "Video";
    case "image":
      return "Photo";
    case "file":
      return "File";
    case "audio":
      return "Voice note";
  }
}

/** Caps shared by client + server. */
export const MAX_REPLIES = 5;
export const MAX_ATTACHMENTS = 10;
/** Per-attachment upload cap used when MESSAGE_ATTACHMENT_MAX_BYTES is unset. */
export const DEFAULT_MESSAGE_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;

/** Public media limits the client reads (GET /config/media) to gate uploads and
 *  size voice-note recordings before presigning, instead of hardcoding the cap. */
export const MediaConfig = z.object({
  maxUploadBytes: z.number().int().positive(),
});
export type MediaConfig = z.infer<typeof MediaConfig>;

// ── Send-time attachment input ───────────────────────────────────────────────
// What the client may send. Discriminated by `source`: a Klipy pick echoes its
// CDN urls back; an upload references the server-side S3 KEY (never a client url)
// which the server validates against the user's prefix + HEADs, then mints a
// presigned GET on read. This is why uploads can't smuggle an arbitrary url.

export const KlipyAttachmentInput = z.object({
  source: z.literal("klipy"),
  kind: z.enum(["gif", "sticker", "clip", "meme"]),
  url: z.url(),
  previewUrl: z.url().optional(),
  mp4Url: z.url().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  blurPreview: z.string().optional(),
  title: z.string().max(200).optional(),
  sourceId: z.string().max(256).optional(),
});

export const UploadAttachmentInput = z.object({
  source: z.literal("upload"),
  // `gif`/`sticker` cover a self-uploaded animated WebP from the media library;
  // the key then lives under `library/…` rather than `messages/…` (see the
  // server's normalizeAttachments prefix allowlist). `audio` is a recorded voice
  // note; the server re-derives the render kind from the mime regardless.
  kind: z.enum(["image", "video", "file", "gif", "sticker", "audio"]),
  /** S3 object key under the sender's `messages/{userId}/…` (or `library/…`) prefix. */
  key: z.string().min(1).max(512),
  mimeType: z.string().max(100),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  filename: z.string().max(256).optional(),
  size: z.number().int().nonnegative().optional(),
  /** Voice note metadata (carried through to MessageMedia for the player). */
  durationMs: z
    .number()
    .int()
    .nonnegative()
    .max(6 * 60 * 60 * 1000)
    .optional(),
  waveform: z.array(z.number().min(0).max(100)).max(128).optional(),
});

export const SendAttachment = z.discriminatedUnion("source", [
  KlipyAttachmentInput,
  UploadAttachmentInput,
]);
export type SendAttachment = z.infer<typeof SendAttachment>;

/**
 * A resolved link preview attached to a message. `embedUrl` is set only for
 * video platforms (YouTube/Vimeo/…) — it's an iframe src; otherwise the embed is
 * an OG card (title/description/thumbnail).
 */
export const MessageEmbed = z.object({
  url: z.url(),
  title: z.string().max(300).optional(),
  description: z.string().max(1000).optional(),
  thumbnailUrl: z.url().optional(),
  siteName: z.string().max(200).optional(),
  embedUrl: z.url().optional(),
});
export type MessageEmbed = z.infer<typeof MessageEmbed>;

/**
 * A known video/audio provider → an embeddable iframe `src`. Pure + dependency-
 * free, so ONE table drives both the server embed service (which unfurls DM /
 * circle links) AND the client chat renderers (which unfurl links the AI chat
 * would otherwise show as plain text). The captured id is validated by the regex,
 * so the resulting `src` is always an allowlist-computed URL — never raw text.
 * `host` is the page the iframe rides on (Twitch/Kick require it as `parent`).
 */
export const VIDEO_EMBED_RULES: {
  match: RegExp;
  embed: (m: RegExpExecArray, host: string) => string;
}[] = [
  {
    match:
      /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|live\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/,
    // Privacy-enhanced host: it sets fewer referrer/consent gates than
    // www.youtube.com, which is friendlier to embedded WebViews (Tauri) and to
    // per-video embed policies — the common cause of "the player just won't load".
    embed: (m) => `https://www.youtube-nocookie.com/embed/${m[1]}`,
  },
  {
    match: /vimeo\.com\/(?:video\/)?(\d+)/,
    embed: (m) => `https://player.vimeo.com/video/${m[1]}`,
  },
  {
    match: /dailymotion\.com\/video\/([a-zA-Z0-9]+)/,
    embed: (m) => `https://www.dailymotion.com/embed/video/${m[1]}`,
  },
  {
    match: /clips\.twitch\.tv\/([a-zA-Z0-9_-]+)/,
    embed: (m, host) =>
      `https://clips.twitch.tv/embed?clip=${m[1]}&parent=${host}`,
  },
  {
    match: /twitch\.tv\/videos\/(\d+)/,
    embed: (m, host) =>
      `https://player.twitch.tv/?video=${m[1]}&parent=${host}`,
  },
  {
    match: /streamable\.com\/([a-zA-Z0-9]+)/,
    embed: (m) => `https://streamable.com/e/${m[1]}`,
  },
  {
    match: /kick\.com\/[^/]+\/clips\/([a-zA-Z0-9_-]+)/,
    embed: (m) => `https://kick.com/embed/clip/${m[1]}`,
  },
  {
    match:
      /(?:open\.)?spotify\.com\/(track|album|playlist|episode|show)\/([a-zA-Z0-9]+)/,
    embed: (m) => `https://open.spotify.com/embed/${m[1]}/${m[2]}`,
  },
];

/** Map a URL to an embeddable iframe src (or undefined). Pure; shared server+client. */
export function resolveVideoEmbed(
  url: string,
  host = "localhost",
): string | undefined {
  for (const rule of VIDEO_EMBED_RULES) {
    const m = rule.match.exec(url);
    if (m) return rule.embed(m, host);
  }
  return undefined;
}

/** Match http(s) URLs in free text (a message body or an AI reply). */
export const URL_RE = /https?:\/\/[^\s<>"')]+/g;

/**
 * Detect embeddable video/audio URLs in free text → embed cards (`{ url, embedUrl }`),
 * deduped by iframe src and capped. This is what lets the AI chat show a real player
 * for a link Pendi mentions (the DM/circle path unfurls the same links server-side).
 * Every `embedUrl` is an allowlist-computed src from a captured id, so it is safe to
 * put straight into an `<iframe src>` — the model's raw text never becomes the src.
 */
export function detectVideoEmbeds(
  text: string,
  host = "localhost",
  cap = 2,
): MessageEmbed[] {
  const urls = text.match(URL_RE);
  if (!urls) return [];
  const out: MessageEmbed[] = [];
  const seen = new Set<string>();
  for (const url of urls) {
    const embedUrl = resolveVideoEmbed(url, host);
    if (!embedUrl || seen.has(embedUrl)) continue;
    seen.add(embedUrl);
    out.push({ url, embedUrl });
    if (out.length >= cap) break;
  }
  return out;
}

/**
 * A denormalized snapshot of the message being replied to — frozen at send time
 * (like WhatsApp), so the quote renders with no extra fetch and survives the
 * parent later being edited or deleted.
 */
export const MessageReply = z.object({
  id: z.string(),
  senderName: z.string(),
  text: z.string(),
});
export type MessageReply = z.infer<typeof MessageReply>;
