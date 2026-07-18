import type {
  ChatCard,
  ChatCardAnchor,
  ChatCardField,
  MediaKind,
  MediaSearchResult,
  TrackedMedia,
} from "@pendi/types";

/**
 * Shared builders for the rich cards a tool attaches to its outcome. Cards are
 * UI-only (the model keeps seeing `result`); they mirror the manual form the
 * tool is the twin of, so a card reads like the filled-out editor. Build them
 * from the SAVED entity, never the raw request — the card shows what persisted.
 */

const DAY_NAMES: Record<string, string> = {
  MO: "Mon",
  TU: "Tue",
  WE: "Wed",
  TH: "Thu",
  FR: "Fri",
  SA: "Sat",
  SU: "Sun",
};

/** One field row — empty/absent values yield no row, so cards only show what
 *  was actually written (spread the result: `...row("Days", fmtDays(days))`). */
export function row(
  label: string,
  value: string | number | null | undefined,
): ChatCardField[] {
  if (value == null || value === "") return [];
  return [{ label, value: String(value).slice(0, 200) }];
}

/** "MO,WE,FR" → "Mon · Wed · Fri". */
export function fmtDays(days?: readonly string[] | null): string | undefined {
  if (!days?.length) return undefined;
  return days.map((d) => DAY_NAMES[d] ?? d).join(" · ");
}

/** "09:00","17:30" → "09:00–17:30". */
export function fmtWindow(start?: string, end?: string): string | undefined {
  return start && end ? `${start}–${end}` : undefined;
}

/** "chore, hobby" from a list, for tag-ish rows. */
export function fmtList(values?: readonly string[] | null): string | undefined {
  return values?.length ? values.join(", ") : undefined;
}

export function anchorCard(
  anchor: ChatCardAnchor,
  verb: "created" | "updated",
  title: string,
  fields: ChatCardField[],
  entityId?: string,
): ChatCard {
  return {
    kind: "anchor",
    anchor,
    verb,
    title: title.slice(0, 200),
    fields: fields.slice(0, 12),
    ...(entityId ? { entityId } : {}),
  };
}

export function removedCard(anchor: ChatCardAnchor, title: string): ChatCard {
  return { kind: "removed", anchor, title: title.slice(0, 200) };
}

/**
 * Pre-commit PREVIEW card — the filled-out form the tool WILL write, rendered
 * pending with Confirm / Edit / Cancel. Built from the same `fields` the
 * committed card uses (build them once, pass to both) so "what I'll do" and
 * "what I did" never drift. `action` drives the confirm label + tone
 * (remove = destructive). imageUrl is https-guarded like the poster card.
 */
export function previewCard(
  anchor: ChatCardAnchor,
  action: "create" | "update" | "remove",
  title: string,
  fields: ChatCardField[],
  imageUrl?: string,
): ChatCard {
  const safeUrl = imageUrl?.startsWith("https://") ? imageUrl : undefined;
  return {
    kind: "preview",
    anchor,
    action,
    title: title.slice(0, 200),
    fields: fields.slice(0, 12),
    ...(safeUrl ? { imageUrl: safeUrl } : {}),
  };
}

/** Poster card for a tracked library item. An `<img src>` sink in the
 *  chat, so only https provider art passes; anything else drops to the icon. */
export function mediaCard(t: TrackedMedia, subtitle?: string): ChatCard {
  const safeUrl = t.imageUrl?.startsWith("https://") ? t.imageUrl : undefined;
  return {
    kind: "media",
    title: t.title.slice(0, 200),
    mediaKind: t.kind,
    ...(safeUrl ? { imageUrl: safeUrl } : {}),
    ...(subtitle ? { subtitle: subtitle.slice(0, 120) } : {}),
    entityId: t.id,
  };
}

/** Human labels for the media providers — shared by the picker tiles and the
 *  track_media cards so the same provider never reads two ways. */
export const MEDIA_PROVIDER_NAMES: Record<string, string> = {
  anilist: "AniList",
  tmdb: "TMDB",
  igdb: "IGDB",
  openlibrary: "Open Library",
  tvmaze: "TVmaze",
};

/** "tv" → "TV", "manga" → "Manga". */
export function fmtMediaKind(kind: MediaKind): string {
  return kind === "tv" ? "TV" : kind.charAt(0).toUpperCase() + kind.slice(1);
}

/** Present-only copy of a search hit's counts meta (nulls dropped) — shared by
 *  the model-facing match shape (`search_media` flattens it on top) and the
 *  picker tile's commit input (nested), so both round-trips carry the same
 *  episode/runtime/hours data into `track_media`. */
export function presentMeta(m: MediaSearchResult): Record<string, number> {
  return Object.fromEntries(
    Object.entries(m.meta ?? {}).filter(([, v]) => v != null),
  ) as Record<string, number>;
}

/**
 * Tappable poster strip for media search matches. Each tile carries the exact
 * `track_media` call (write flag already on) that adds THAT title, so a tap
 * commits one item through the per-card commit endpoint — a tile is a preview
 * card's Confirm with a poster on it. Same https-only art rule as `mediaCard`.
 */
export function mediaPickerCard(
  matches: MediaSearchResult[],
): ChatCard | undefined {
  const items = matches.slice(0, 8).map((m) => {
    const safeUrl = m.imageUrl?.startsWith("https://") ? m.imageUrl : undefined;
    const subtitle = [m.year, fmtMediaKind(m.kind), m.subtitle]
      .filter(Boolean)
      .join(" · ")
      .slice(0, 120);
    const meta = presentMeta(m);
    return {
      title: m.title.slice(0, 200),
      ...(subtitle ? { subtitle } : {}),
      mediaKind: m.kind,
      ...(safeUrl ? { imageUrl: safeUrl } : {}),
      commit: {
        tool: "track_media",
        input: {
          provider: m.provider,
          externalId: m.externalId,
          kind: m.kind,
          title: m.title,
          ...(safeUrl ? { imageUrl: safeUrl } : {}),
          ...(m.url ? { url: m.url } : {}),
          // Counts ride the tap: the committing call carries the hit's meta so
          // a tile-tracked title keeps its finish line (episodes/runtime/hours).
          ...(Object.keys(meta).length ? { meta } : {}),
          confirm: true,
        },
      },
    };
  });
  return items.length ? { kind: "media_picker", items } : undefined;
}
