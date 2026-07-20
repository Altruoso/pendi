import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  isShortMapsLink,
  parseLocationUrl,
  type PlaceCandidate,
  type PlaceDetails,
  type PlacesAutocompleteResponse,
  type ResolvePlaceUrlResponse,
} from '@pendi/types';

/** Bounded fetch — a wedged upstream must not stall the picker. */
function fetchBounded(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(8000) });
}

interface GoogleSuggestion {
  placePrediction?: {
    placeId?: string;
    text?: { text?: string };
    structuredFormat?: {
      mainText?: { text?: string };
      secondaryText?: { text?: string };
    };
  };
}

interface OpenMeteoResult {
  id?: number;
  name?: string;
  latitude?: number;
  longitude?: number;
  country?: string;
  admin1?: string;
  admin2?: string;
  timezone?: string;
}

/**
 * Location geocoding for the picker. Prefers Google Places (New) when
 * `GOOGLE_PLACES_API_KEY` is set — far better fuzzy/local matching than a raw
 * geocoder — and falls back to Open-Meteo's keyless geocoding (multi-result, so
 * the user disambiguates) otherwise OR when Google errors. The key never leaves
 * the server; clients only ever see resolved candidates.
 *
 * This is an ACCELERATOR, never a gate: the profile form still accepts free-text
 * locations the weather service geocodes server-side, exactly as before.
 */
@Injectable()
export class PlacesService {
  private readonly logger = new Logger(PlacesService.name);
  private readonly googleKey: string | undefined;

  constructor(config: ConfigService) {
    this.googleKey = config.get<string>('GOOGLE_PLACES_API_KEY');
  }

  /** True when the Google-backed picker is available (else Open-Meteo fallback). */
  hasGoogle(): boolean {
    return !!this.googleKey;
  }

  async autocomplete(
    query: string,
    opts: {
      session?: string;
      regionCode?: string;
      language?: string;
      /** `city` (default) biases to populated places — the profile "where do
       *  you live" field; `any` lifts the bias so businesses (gyms, cafés)
       *  surface for the known-places picker. */
      kind?: 'city' | 'any';
      /** False for anonymous callers (build-first onboarding guests): the
       *  paid Google path is skipped and the keyless geocoder answers. */
      allowPaid?: boolean;
    } = {},
  ): Promise<PlacesAutocompleteResponse> {
    const q = query.trim();
    if (q.length < 3) return { candidates: [], provider: this.provider() };
    if (this.googleKey && opts.allowPaid !== false) {
      try {
        const candidates = await this.googleAutocomplete(q, opts);
        return { candidates, provider: 'google' };
      } catch (err) {
        // Resilience: a transient Google failure shouldn't leave the user with a
        // dead picker — fall back to the keyless geocoder for this request.
        this.logger.warn(
          `Google autocomplete failed, falling back: ${(err as Error).message}`,
        );
      }
    }
    const candidates = await this.openMeteoAutocomplete(q, opts.language);
    return { candidates, provider: 'open-meteo' };
  }

  /** Resolve a picked candidate to coordinates. Only Google candidates need this
   *  (Open-Meteo candidates already carry coords); returns null otherwise. */
  async details(
    id: string,
    opts: { session?: string; language?: string } = {},
  ): Promise<PlaceDetails | null> {
    if (!this.googleKey) return null;
    try {
      return await this.googleDetails(id, opts);
    } catch (err) {
      this.logger.warn(`Google details failed: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Resolve a pasted maps link (any vendor) into a pin. Short links are
   * expanded by following redirects manually — allowlisted hosts only, at most
   * 3 hops, reading only the Location header (never a body) so a hostile URL
   * can't turn this into a proxy. Name-only links fall back through the
   * geocoder (`kind:'any'` so businesses resolve). Never throws: an
   * unresolvable link is `{ resolved: false }`, the picker's cue to let the
   * user search instead.
   */
  async resolveUrl(raw: string): Promise<ResolvePlaceUrlResponse> {
    let target = raw.trim();
    for (let hop = 0; hop < 3 && isShortMapsLink(target); hop++) {
      try {
        const res = await fetchBounded(target, { redirect: 'manual' });
        const loc = res.headers.get('location');
        if (!loc) break;
        target = new URL(loc, target).toString();
      } catch (err) {
        this.logger.warn(
          `Short-link expansion failed: ${(err as Error).message}`,
        );
        break;
      }
    }
    const parsed = parseLocationUrl(target);
    if (parsed?.lat != null && parsed.lon != null) {
      return {
        resolved: true,
        label: parsed.label,
        lat: parsed.lat,
        lon: parsed.lon,
      };
    }
    if (parsed?.nameQuery) {
      try {
        const { candidates } = await this.autocomplete(parsed.nameQuery, {
          kind: 'any',
        });
        const first = candidates[0];
        if (first) {
          const details =
            first.lat != null && first.lon != null
              ? { lat: first.lat, lon: first.lon, label: first.label }
              : await this.details(first.id);
          if (details) {
            return {
              resolved: true,
              label: parsed.label ?? details.label ?? first.label,
              lat: details.lat,
              lon: details.lon,
            };
          }
        }
      } catch (err) {
        this.logger.warn(`Geocoder fallback failed: ${(err as Error).message}`);
      }
    }
    return { resolved: false };
  }

  private provider(): 'google' | 'open-meteo' {
    return this.googleKey ? 'google' : 'open-meteo';
  }

  // ── Google Places (New) ───────────────────────────────────────────────────

  private async googleAutocomplete(
    q: string,
    opts: {
      session?: string;
      regionCode?: string;
      language?: string;
      kind?: 'city' | 'any';
    },
  ): Promise<PlaceCandidate[]> {
    const body: Record<string, unknown> = {
      input: q,
      // Bias to populated places (cities/towns/regions), not businesses/addresses
      // — the "where do you live" field. The known-places picker passes
      // kind:'any' so businesses (gyms, studios, cafés) surface too.
      ...(opts.kind === 'any' ? {} : { includedPrimaryTypes: ['(cities)'] }),
    };
    if (opts.session) body.sessionToken = opts.session;
    if (opts.language) body.languageCode = opts.language;
    if (opts.regionCode) body.regionCode = opts.regionCode;
    const res = await fetchBounded(
      'https://places.googleapis.com/v1/places:autocomplete',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Goog-Api-Key': this.googleKey!,
        },
        body: JSON.stringify(body),
      },
    );
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${await res.text().catch(() => '')}`);
    }
    const data = (await res.json()) as { suggestions?: GoogleSuggestion[] };
    const out: PlaceCandidate[] = [];
    for (const s of data.suggestions ?? []) {
      const p = s.placePrediction;
      if (!p?.placeId) continue; // skip query predictions (no placeId)
      const label = p.text?.text ?? p.structuredFormat?.mainText?.text;
      if (!label) continue;
      out.push({
        id: p.placeId,
        label,
        secondary: p.structuredFormat?.secondaryText?.text,
        // coords resolved on selection via details()
      });
    }
    return out;
  }

  private async googleDetails(
    id: string,
    opts: { session?: string; language?: string },
  ): Promise<PlaceDetails | null> {
    const params = new URLSearchParams();
    if (opts.session) params.set('sessionToken', opts.session);
    if (opts.language) params.set('languageCode', opts.language);
    const qs = params.toString();
    const res = await fetchBounded(
      `https://places.googleapis.com/v1/places/${encodeURIComponent(id)}${
        qs ? `?${qs}` : ''
      }`,
      {
        method: 'GET',
        headers: {
          'X-Goog-Api-Key': this.googleKey!,
          // Essentials-tier mask (id,location) keeps this the cheapest SKU; the
          // human label already came from autocomplete.
          'X-Goog-FieldMask': 'id,location,formattedAddress',
        },
      },
    );
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${await res.text().catch(() => '')}`);
    }
    const data = (await res.json()) as {
      location?: { latitude?: number; longitude?: number };
      formattedAddress?: string;
    };
    const lat = data.location?.latitude;
    const lon = data.location?.longitude;
    if (lat == null || lon == null) return null;
    // No timezone: the time-zone field is a Pro-tier SKU and the weather service
    // resolves the zone from lat/lon via `timezone=auto` anyway, so paying for it
    // here buys nothing. (Open-Meteo candidates carry it for free; harmless.)
    return { lat, lon, label: data.formattedAddress };
  }

  // ── Open-Meteo geocoding (keyless fallback) ───────────────────────────────

  private async openMeteoAutocomplete(
    q: string,
    language?: string,
  ): Promise<PlaceCandidate[]> {
    const url =
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}` +
      `&count=10&language=${language ?? 'en'}&format=json`;
    const res = await fetchBounded(url);
    if (!res.ok) return [];
    // Zero matches → the `results` key is ABSENT (not []).
    const data = (await res.json()) as { results?: OpenMeteoResult[] };
    const out: PlaceCandidate[] = [];
    for (const r of data.results ?? []) {
      if (r.latitude == null || r.longitude == null || !r.name) continue;
      const label = [r.name, r.admin1, r.country].filter(Boolean).join(', ');
      out.push({
        id: String(r.id ?? `${r.latitude},${r.longitude}`),
        label,
        secondary: r.admin2 || undefined,
        lat: r.latitude,
        lon: r.longitude,
        timezone: r.timezone, // present on every Open-Meteo result
      });
    }
    return out;
  }
}
