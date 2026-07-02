/**
 * The RSS/Atom item mapper — the pure, framework-neutral core shared by BOTH
 * reader doors. The hosted API tokenizes with `rss-parser` (Node http) and the
 * on-device client tokenizes with the WebView `DOMParser`; both then normalize
 * their items to `NormalizedRawItem[]` and hand them here, so a feed maps to
 * `FeedItem[]` byte-identically no matter who fetched it.
 *
 * Sanitization is INJECTED, not baked in: the server passes
 * `(h) => sanitizeHtml(h, SANITIZE)` (heavy allowlist, done at ingest), while
 * the on-device path passes the identity `(h) => h` because the reader UI
 * sanitizes every feed body with DOMPurify at render time. Keeping the mapper
 * sanitizer-agnostic is what lets the client skip the Node-only `sanitize-html`
 * dependency entirely.
 */
import type { FeedItem } from "@pendi/types";

/**
 * The subset of a parsed RSS/Atom item the mapper reads — the field names match
 * `rss-parser`'s custom-field output (`content:encoded`, `mediaThumbnail`, …)
 * exactly, so the server hands its parsed items straight through, and the
 * on-device DOMParser walker builds the same shape.
 */
export interface NormalizedRawItem {
  guid?: string;
  id?: string;
  link?: string;
  title?: string;
  isoDate?: string;
  pubDate?: string;
  summary?: string;
  contentSnippet?: string;
  content?: string;
  "content:encoded"?: string;
  enclosure?: { url?: string; type?: string };
  mediaContent?: { $?: { url?: string; medium?: string; type?: string } }[];
  mediaThumbnail?: { $?: { url?: string } }[];
  itunesImage?: { $?: { href?: string } };
  /** YouTube (and other Media RSS feeds) nest thumbnail/description in a group. */
  mediaGroup?: {
    "media:thumbnail"?: { $?: { url?: string } }[];
    "media:description"?: string[];
  };
}

/** The feed-level metadata a parsed source carries (title + site link + icon). */
export interface NormalizedFeed {
  title?: string;
  link?: string;
  image?: { url?: string };
}

const FIRST_IMG = /<img[^>]+src=["']([^"']+)["']/i;
const YT_LINK =
  /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{6,})/;

/** Coerce any parseable date string to an ISO instant; drop garbage. */
export function toIso(s?: string): string | undefined {
  if (!s) return undefined;
  const t = Date.parse(s);
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}

/** Preview image: media:thumbnail (incl. media:group) → media:content image →
 *  image enclosure → itunes:image → first `<img>` in the body/summary. */
export function thumbnailOf(
  r: NormalizedRawItem,
  html: string,
): string | undefined {
  const thumb =
    r.mediaThumbnail?.[0]?.$?.url ??
    r.mediaGroup?.["media:thumbnail"]?.[0]?.$?.url;
  if (thumb) return thumb;
  const media = r.mediaContent?.find(
    (m) =>
      m.$?.medium === "image" ||
      m.$?.type?.startsWith("image/") ||
      /\.(jpe?g|png|webp|gif)(\?|$)/i.test(m.$?.url ?? ""),
  )?.$?.url;
  if (media) return media;
  if (r.enclosure?.type?.startsWith("image/")) return r.enclosure.url;
  const itunes = r.itunesImage?.$?.href;
  if (itunes) return itunes;
  return FIRST_IMG.exec(html || r.summary || "")?.[1];
}

/**
 * Map parsed raw items to reader `FeedItem`s. `url` is the source feed URL
 * (used as the placeholder `feedId` until ingest rewrites it to the real feed
 * id), `feedTitle` decorates each item, and `sanitize` is the injected HTML
 * scrubber (identity on-device, `sanitize-html` on the server). The per-field
 * length caps and the YouTube-embed / media-enclosure synthesis are shared, so
 * both doors emit identical rows.
 */
export function mapRawItems(
  rawItems: NormalizedRawItem[],
  url: string,
  feedTitle: string,
  sanitize: (html: string) => string,
): FeedItem[] {
  return (rawItems ?? []).slice(0, 100).flatMap((r) => {
    const guid = (r.guid || r.id || r.link || r.title || "").trim();
    if (!guid) return [];
    const groupDesc = r.mediaGroup?.["media:description"]?.[0];
    let html = r["content:encoded"] || r.content || "";
    // YouTube items ship no content — synthesize a playable embed (the
    // sanitizer's iframe allowlist already covers youtube-nocookie).
    const ytId = YT_LINK.exec(r.link ?? "")?.[1];
    if (!html && ytId) {
      html =
        `<iframe src="https://www.youtube-nocookie.com/embed/${ytId}" allowfullscreen frameborder="0" allow="encrypted-media; picture-in-picture"></iframe>` +
        (groupDesc ? `<p>${groupDesc}</p>` : "");
    }
    const enclosureIsMedia =
      r.enclosure?.type?.startsWith("video/") ||
      r.enclosure?.type?.startsWith("audio/");
    return [
      {
        feedId: url,
        feedTitle,
        guid,
        title: (r.title || "(untitled)").trim().slice(0, 300),
        link: r.link,
        summary: sanitize(
          r.summary || r.contentSnippet || groupDesc || "",
        ).slice(0, 2000),
        content: html ? sanitize(html).slice(0, 80_000) : undefined,
        imageUrl: thumbnailOf(r, html),
        videoUrl: enclosureIsMedia ? r.enclosure?.url : undefined,
        videoType: enclosureIsMedia ? r.enclosure?.type : undefined,
        publishedAt: toIso(r.isoDate || r.pubDate),
        read: false,
      } satisfies FeedItem,
    ];
  });
}
