import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  PlaceCandidate,
  PlaceDetails,
  PlacesAutocompleteResponse,
} from '@pendi/types';

/** Bounded: a wedged upstream must not stall the picker. */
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
 * Location geocoding for the picker. Google Places (New) where
 * `GOOGLE_PLACES_API_KEY` is set, otherwise — and whenever Google errors —
 * Open-Meteo's keyless geocoder. The key never leaves the server.
 *
 * An ACCELERATOR, never a gate: the profile form still accepts a free-text
 * location that the weather service geocodes server-side.
 */
@Injectable()
export class PlacesService {
  private readonly logger = new Logger(PlacesService.name);
  private readonly googleKey: string | undefined;

  constructor(config: ConfigService) {
    this.googleKey = config.get<string>('GOOGLE_PLACES_API_KEY');
  }

  hasGoogle(): boolean {
    return !!this.googleKey;
  }

  async autocomplete(
    query: string,
    opts: {
      session?: string;
      regionCode?: string;
      language?: string;
      /** False for an anonymous caller: the PAID path is skipped and the
       *  keyless geocoder answers. */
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
        // A transient Google failure must not leave a dead picker.
        this.logger.warn(
          `Google autocomplete failed, falling back: ${(err as Error).message}`,
        );
      }
    }
    const candidates = await this.openMeteoAutocomplete(q, opts.language);
    return { candidates, provider: 'open-meteo' };
  }

  /** Null for an Open-Meteo candidate, which already carries its coords. */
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

  private provider(): 'google' | 'open-meteo' {
    return this.googleKey ? 'google' : 'open-meteo';
  }

  private async googleAutocomplete(
    q: string,
    opts: { session?: string; regionCode?: string; language?: string },
  ): Promise<PlaceCandidate[]> {
    const body: Record<string, unknown> = {
      input: q,
      // A "where do you live" field, not a place search: bias to towns and
      // regions rather than businesses and street addresses.
      includedPrimaryTypes: ['(cities)'],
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
          // An Essentials-tier mask keeps this the cheapest SKU, and the human
          // label already came back from autocomplete.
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
    // No timezone: it is a Pro-tier SKU, and the weather service resolves the
    // zone from lat/lon via `timezone=auto` anyway.
    return { lat, lon, label: data.formattedAddress };
  }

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
        timezone: r.timezone,
      });
    }
    return out;
  }
}
