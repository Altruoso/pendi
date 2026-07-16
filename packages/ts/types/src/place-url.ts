/**
 * Pure parsers for pasted maps links (arrival check-ins place picker).
 * Provider-agnostic contract: any location URL in, `{label?, lat?, lon?}` out —
 * each vendor's URL dialect is an edge adapter in this file, nothing leaks
 * upstream. No network here; short-link expansion lives with the callers (the
 * API's PlacesService, and the native local-api adapter for on-device mode) —
 * which is why this sits in @pendi/types, importable by both.
 */

export interface ParsedLocationUrl {
  label?: string;
  lat?: number;
  lon?: number;
  /** A place-name query for the geocoder when the URL carries no coordinates. */
  nameQuery?: string;
}

/** Hosts whose links are redirect stubs that must be expanded server-side.
 *  Kept as a strict allowlist — we never follow redirects on arbitrary hosts
 *  (SSRF), and we only read the Location header, never a body. */
const SHORT_LINK_HOSTS = new Set(["maps.app.goo.gl", "goo.gl", "g.co"]);

export function isShortMapsLink(url: string): boolean {
  const u = tryUrl(url);
  return !!u && SHORT_LINK_HOSTS.has(u.hostname.toLowerCase());
}

function tryUrl(raw: string): URL | null {
  try {
    return new URL(raw.trim());
  } catch {
    return null;
  }
}

function valid(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180
  );
}

/** "30.70,76.71" (optionally prefixed `loc:`) → coords, else null. */
function parseLatLonPair(
  s: string | null | undefined,
): ParsedLocationUrl | null {
  if (!s) return null;
  const m = s
    .replace(/^loc:/, "")
    .match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  return valid(lat, lon) ? { lat, lon } : null;
}

/** `/maps/place/Cult+Gym+Sector+70/...` → "Cult Gym Sector 70". */
function googlePlaceName(pathname: string): string | undefined {
  const m = pathname.match(/\/maps\/place\/([^/]+)/);
  if (!m) return undefined;
  try {
    const name = decodeURIComponent(m[1].replace(/\+/g, " ")).trim();
    // A coordinate-only "place" segment is a pin, not a name.
    return name && !parseLatLonPair(name) ? name : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Parse a pasted location URL into a pin. Handles, in rough order of fidelity:
 * Google's `!3d<lat>!4d<lon>` data blob (the actual pin — the `@lat,lon` is
 * only the viewport center, used as a last resort), `q=lat,lon` params, Apple
 * Maps `ll=`/`coordinate=`, `geo:` URIs, and OSM `mlat/mlon` / `#map=z/lat/lon`.
 * Name-only Google place links return `nameQuery` for the geocoder fallback.
 */
export function parseLocationUrl(raw: string): ParsedLocationUrl | null {
  const trimmed = raw.trim();
  // geo:30.70,76.71?q=… — the URL class keeps everything in pathname+search.
  if (/^geo:/i.test(trimmed)) {
    const body = trimmed.slice(4);
    const [coords, query] = body.split("?");
    const q = new URLSearchParams(query ?? "").get("q");
    const fromQ = parseLatLonPair(q?.split("(")[0]);
    const pin = parseLatLonPair(coords.split(";")[0]);
    // geo:0,0?q=… is the conventional placeholder — the q IS the location.
    if (pin && !(pin.lat === 0 && pin.lon === 0 && fromQ)) return pin;
    return fromQ ?? (q ? { nameQuery: q } : null);
  }

  const url = tryUrl(trimmed);
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const params = url.searchParams;

  // ── Apple Maps ──────────────────────────────────────────────────────────
  if (host === "maps.apple.com" || host.endsWith(".apple.com")) {
    const pin =
      parseLatLonPair(params.get("ll")) ??
      parseLatLonPair(params.get("coordinate")) ??
      parseLatLonPair(params.get("q"));
    const label =
      params.get("name") ??
      params.get("address") ??
      (parseLatLonPair(params.get("q"))
        ? undefined
        : (params.get("q") ?? undefined));
    if (pin) return { ...pin, label: label ?? undefined };
    return label ? { nameQuery: label, label } : null;
  }

  // ── OpenStreetMap ───────────────────────────────────────────────────────
  if (host.endsWith("openstreetmap.org")) {
    // Presence check first — Number(null) is 0, a "valid" coordinate.
    const mlatS = params.get("mlat");
    const mlonS = params.get("mlon");
    if (mlatS && mlonS) {
      const mlat = Number(mlatS);
      const mlon = Number(mlonS);
      if (valid(mlat, mlon)) return { lat: mlat, lon: mlon };
    }
    const m = url.hash.match(/map=\d+\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/);
    if (m) {
      const lat = Number(m[1]);
      const lon = Number(m[2]);
      if (valid(lat, lon)) return { lat, lon };
    }
    return null;
  }

  // ── Google Maps (any google.* host, incl. maps.google.com) ─────────────
  const isGoogle =
    host.includes("google.") ||
    host === "maps.google.com" ||
    host === "google.com";
  if (!isGoogle) return null;

  const label = googlePlaceName(url.pathname);
  // The !3d…!4d… data blob is the pin itself; when the blob repeats, the last
  // pair belongs to the selected place.
  const blob = [
    ...trimmed.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g),
  ].at(-1);
  if (blob) {
    const lat = Number(blob[1]);
    const lon = Number(blob[2]);
    if (valid(lat, lon)) return { lat, lon, label };
  }
  const q =
    parseLatLonPair(params.get("q")) ??
    parseLatLonPair(params.get("query")) ??
    parseLatLonPair(params.get("destination")) ??
    parseLatLonPair(params.get("center"));
  if (q) return { ...q, label };
  // Viewport center — coarser than the pin but honest enough for a radius match.
  const at = trimmed.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (at) {
    const lat = Number(at[1]);
    const lon = Number(at[2]);
    if (valid(lat, lon)) return { lat, lon, label };
  }
  // A q that LOOKS like a coordinate pair but failed range validation is junk,
  // not a place name — don't degrade it into a geocoder query.
  const rawQ = params.get("q") ?? params.get("query");
  const looksLikePair = !!rawQ?.match(
    /^\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*$/,
  );
  const nameQuery = label ?? (looksLikePair ? undefined : (rawQ ?? undefined));
  return nameQuery ? { label, nameQuery } : null;
}
