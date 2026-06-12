import { Injectable, Logger } from '@nestjs/common';
import type { GeoLocation, WeatherEvent, WeatherSummary } from '@pendi/types';

const WMO: Record<number, string> = {
  0: 'Clear',
  1: 'Mostly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Fog',
  51: 'Light drizzle',
  53: 'Drizzle',
  55: 'Drizzle',
  61: 'Light rain',
  63: 'Rain',
  65: 'Heavy rain',
  71: 'Light snow',
  73: 'Snow',
  75: 'Heavy snow',
  77: 'Snow grains',
  80: 'Showers',
  81: 'Showers',
  82: 'Heavy showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm',
  99: 'Thunderstorm',
};

interface CacheEntry {
  at: number;
  value: WeatherSummary | undefined;
}

/** Open-Meteo fetch with a hard deadline — a wedged upstream (TLS accepts,
 *  then silence) must not stall day-plan generation. */
function fetchBounded(url: string): Promise<Response> {
  return fetch(url, { signal: AbortSignal.timeout(8000) });
}

/** Extract the local "HH:MM" from an Open-Meteo ISO time (e.g. 2026-06-10T06:12). */
function hhmm(iso: string | null | undefined): string | undefined {
  const m = iso ? /T(\d{2}:\d{2})/.exec(iso) : null;
  return m ? m[1] : undefined;
}

/** Weather via Open-Meteo (free, no API key). Geocodes the label, then fetches
 *  weather appropriate to the date — current today, forecast ahead, archive past. */
@Injectable()
export class WeatherService {
  private readonly logger = new Logger(WeatherService.name);
  private readonly cache = new Map<string, CacheEntry>();
  private readonly ttl = 30 * 60 * 1000; // 30 min
  /** Failed lookups retry sooner — and never overwrite a known-good value. */
  private readonly negativeTtl = 5 * 60 * 1000;

  /** Weather for a specific ISO date (YYYY-MM-DD): live `current` for today, the
   *  daily forecast for upcoming days, the historical archive for past days.
   *  Returns undefined outside Open-Meteo's range (≈3 months back, 16 days ahead). */
  async forLocationOnDate(
    location: GeoLocation,
    isoDate: string,
  ): Promise<WeatherSummary | undefined> {
    const serverToday = new Date().toISOString().slice(0, 10);
    const base = (
      location.label ?? `${location.lat},${location.lon}`
    ).toLowerCase();
    const key = `${base}@${isoDate}`;
    const hit = this.cache.get(key);
    if (hit) {
      const age = Date.now() - hit.at;
      if (age < (hit.value ? this.ttl : this.negativeTtl)) return hit.value;
    }

    let value: WeatherSummary | undefined;
    try {
      let { lat, lon } = location;
      if (lat == null || lon == null) {
        const geo = await this.geocode(location.label);
        lat = geo?.lat;
        lon = geo?.lon;
      }
      if (lat != null && lon != null) {
        // Whether `isoDate` is "today" depends on the LOCATION's clock, not
        // the server's UTC date (a Mohali 1am request for its local today hit
        // the daily branch and read the day-aggregate "drizzle" as "now").
        // Near-today dates go through a combined call that returns the
        // location's local time and lets us pick live-vs-forecast correctly.
        const dayDiff =
          (Date.parse(isoDate) - Date.parse(serverToday)) / 86400000;
        value =
          dayDiff >= -1 && dayDiff <= 1
            ? await this.nearToday(lat, lon, isoDate)
            : await this.daily(lat, lon, isoDate, isoDate < serverToday);
      }
    } catch (err) {
      this.logger.warn(`Weather lookup failed: ${(err as Error).message}`);
    }
    if (value === undefined && hit?.value) {
      // Upstream outage: serve the last-known-good summary instead of blank,
      // and keep it alive so the next failure window does the same.
      this.cache.set(key, {
        at: Date.now() - this.ttl + this.negativeTtl,
        value: hit.value,
      });
      return hit.value;
    }
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  /**
   * Hyperlocal rain (pre-monsoon convection, sea-breeze showers) routinely
   * slips past any single model — best_match said "clear" through a Mohali
   * morning that demonstrably rained while GEM had it. Pull precipitation
   * from several models and let the wettest credible signal mark the hour.
   */
  private async precipConsensus(
    lat: number,
    lon: number,
    isoDate: string,
  ): Promise<{ maxPrecip: number[]; worstCode: number[] } | undefined> {
    try {
      const models = 'ecmwf_ifs025,gfs_seamless,icon_seamless,gem_seamless';
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
        `&hourly=precipitation,weather_code&models=${models}` +
        `&start_date=${isoDate}&end_date=${isoDate}&timezone=auto`;
      const res = await fetchBounded(url);
      if (!res.ok) return undefined;
      const data = (await res.json()) as {
        hourly?: Record<string, (number | null)[] | string[]>;
      };
      const h = data.hourly;
      if (!h?.time) return undefined;
      const n = (h.time as string[]).length;
      const maxPrecip = new Array<number>(n).fill(0);
      const worstCode = new Array<number>(n).fill(0);
      for (const key of Object.keys(h)) {
        const isPrecip = key.startsWith('precipitation');
        const isCode = key.startsWith('weather_code');
        if (!isPrecip && !isCode) continue;
        const vals = h[key] as (number | null)[];
        for (let i = 0; i < n; i++) {
          const v = vals[i];
          if (v == null) continue;
          if (isPrecip && v > maxPrecip[i]) maxPrecip[i] = v;
          if (isCode && v > worstCode[i]) worstCode[i] = v;
        }
      }
      return { maxPrecip, worstCode };
    } catch {
      return undefined;
    }
  }

  private async geocode(
    label: string,
  ): Promise<{ lat: number; lon: number } | null> {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(label)}&count=1`;
    const res = await fetchBounded(url);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      results?: { latitude: number; longitude: number }[];
    };
    const r = data.results?.[0];
    return r ? { lat: r.latitude, lon: r.longitude } : null;
  }

  /** One call for dates within a day of now: live conditions when `isoDate`
   *  IS today at the location (per the response's local clock), that date's
   *  forecast/archive aggregate otherwise. */
  private async nearToday(
    lat: number,
    lon: number,
    isoDate: string,
  ): Promise<WeatherSummary | undefined> {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      `&current=temperature_2m,weather_code,is_day` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset` +
      `&hourly=weather_code,wind_speed_10m,wind_gusts_10m` +
      `&start_date=${isoDate}&end_date=${isoDate}&timezone=auto&past_days=0`;
    const [res, consensus] = await Promise.all([
      fetchBounded(url),
      this.precipConsensus(lat, lon, isoDate),
    ]);
    if (!res.ok) return undefined;
    const data = (await res.json()) as {
      current?: {
        time?: string;
        temperature_2m: number;
        weather_code: number;
        is_day: number;
      };
      daily?: {
        weather_code?: (number | null)[];
        temperature_2m_max?: (number | null)[];
        temperature_2m_min?: (number | null)[];
        sunrise?: (string | null)[];
        sunset?: (string | null)[];
      };
      hourly?: HourlyData;
    };
    const events = buildEvents(data.hourly, consensus);
    const c = data.current;
    const localToday = c?.time?.slice(0, 10);
    if (c && localToday === isoDate) {
      return {
        tempC: c.temperature_2m,
        code: c.weather_code,
        label: WMO[c.weather_code] ?? 'Unknown',
        isDaylight: c.is_day === 1,
        sunrise: hhmm(data.daily?.sunrise?.[0]),
        sunset: hhmm(data.daily?.sunset?.[0]),
        events,
      };
    }
    // Not today at the location — use the requested date's daily aggregate.
    const d = data.daily;
    const code = d?.weather_code?.[0];
    const max = d?.temperature_2m_max?.[0];
    const min = d?.temperature_2m_min?.[0];
    if (code == null || max == null || min == null) return undefined;
    return {
      tempC: Math.round(((max + min) / 2) * 10) / 10,
      code,
      label: WMO[code] ?? 'Unknown',
      sunrise: hhmm(d?.sunrise?.[0]),
      sunset: hhmm(d?.sunset?.[0]),
      events,
    };
  }

  /** Daily weather for one date — the forecast API for the future, the archive
   *  API for the past. Temperature is the day's mean (mean of max/min). */
  private async daily(
    lat: number,
    lon: number,
    isoDate: string,
    isPast: boolean,
  ): Promise<WeatherSummary | undefined> {
    const host = isPast
      ? 'https://archive-api.open-meteo.com/v1/archive'
      : 'https://api.open-meteo.com/v1/forecast';
    const url =
      `${host}?latitude=${lat}&longitude=${lon}` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset` +
      `&hourly=weather_code,wind_speed_10m,wind_gusts_10m` +
      `&start_date=${isoDate}&end_date=${isoDate}&timezone=auto`;
    const [res, consensus] = await Promise.all([
      fetchBounded(url),
      // The archive is reanalysis (assimilated observations) — consensus is
      // a forecast-side corrective only.
      isPast
        ? Promise.resolve(undefined)
        : this.precipConsensus(lat, lon, isoDate),
    ]);
    if (!res.ok) return undefined;
    const data = (await res.json()) as {
      daily?: {
        weather_code?: (number | null)[];
        temperature_2m_max?: (number | null)[];
        temperature_2m_min?: (number | null)[];
        sunrise?: (string | null)[];
        sunset?: (string | null)[];
      };
      hourly?: HourlyData;
    };
    const d = data.daily;
    const code = d?.weather_code?.[0];
    const max = d?.temperature_2m_max?.[0];
    const min = d?.temperature_2m_min?.[0];
    if (code == null || max == null || min == null) return undefined;
    return {
      tempC: Math.round(((max + min) / 2) * 10) / 10,
      code,
      label: WMO[code] ?? 'Unknown',
      sunrise: hhmm(d?.sunrise?.[0]),
      sunset: hhmm(d?.sunset?.[0]),
      events: buildEvents(data.hourly, consensus),
      // Daily data has no day/night phase; the engine treats this as neutral.
    };
  }
}

interface HourlyData {
  time?: string[];
  weather_code?: (number | null)[];
  wind_speed_10m?: (number | null)[];
  wind_gusts_10m?: (number | null)[];
}

/** WMO code → timeline event kind; null = nothing worth marking. */
function kindOf(code: number | null | undefined): WeatherEvent['kind'] | null {
  if (code == null) return null;
  if (code >= 95) return 'thunderstorm';
  if (code === 85 || code === 86) return 'snow';
  if (code >= 80) return 'showers';
  if (code >= 71) return 'snow';
  if (code >= 61) return 'rain';
  if (code >= 51) return 'drizzle';
  if (code === 45 || code === 48) return 'fog';
  if (code === 3) return 'cloudy';
  return null;
}

const EVENT_LABEL: Record<WeatherEvent['kind'], string> = {
  cloudy: 'Cloudy',
  fog: 'Fog',
  drizzle: 'Drizzle',
  rain: 'Rain',
  showers: 'Showers',
  snow: 'Snow',
  thunderstorm: 'Thunderstorm',
  breezy: 'Breezy',
  gusty: 'Gusty',
};

/**
 * Collapse the day's hourly codes + wind into contiguous marked stretches:
 * precipitation/sky kinds first, wind (gusty ≥ 45 km/h gusts, breezy ≥ 25 km/h
 * sustained) where nothing else is happening; gusty precipitation gets a
 * "· gusty" suffix on its label.
 */
function buildEvents(
  h?: HourlyData,
  consensus?: { maxPrecip: number[]; worstCode: number[] },
): WeatherEvent[] | undefined {
  const times = h?.time ?? [];
  if (!times.length) return undefined;
  type HourMark = { kind: WeatherEvent['kind']; windy: boolean } | null;
  const marks: HourMark[] = times.map((_, i) => {
    const gust = h?.wind_gusts_10m?.[i] ?? 0;
    const wind = h?.wind_speed_10m?.[i] ?? 0;
    let sky = kindOf(h?.weather_code?.[i]);
    // Cross-model rain rescue: if ANY model expects credible precipitation
    // this hour (≥0.2 mm/h) and best_match marked nothing wet, trust the
    // wetter signal — kind from the worst cross-model code, else by amount.
    const wet =
      sky === 'drizzle' ||
      sky === 'rain' ||
      sky === 'showers' ||
      sky === 'snow' ||
      sky === 'thunderstorm';
    const mp = consensus?.maxPrecip[i] ?? 0;
    if (!wet && mp >= 0.2) {
      sky =
        kindOf(consensus?.worstCode[i]) ??
        (mp >= 2.5 ? 'showers' : mp >= 1 ? 'rain' : 'drizzle');
    }
    if (sky) return { kind: sky, windy: gust >= 45 };
    if (gust >= 45) return { kind: 'gusty', windy: false };
    if (wind >= 25) return { kind: 'breezy', windy: false };
    return null;
  });
  const events: WeatherEvent[] = [];
  for (let i = 0; i < marks.length; i++) {
    const m = marks[i];
    if (!m) continue;
    let j = i;
    while (
      j + 1 < marks.length &&
      marks[j + 1]?.kind === m.kind &&
      marks[j + 1]?.windy === m.windy
    ) {
      j++;
    }
    const startLocal = hhmm(times[i]);
    const endLocal = j + 1 < times.length ? hhmm(times[j + 1]) : '23:59';
    if (startLocal && endLocal) {
      events.push({
        startLocal,
        endLocal,
        kind: m.kind,
        label: m.windy ? `${EVENT_LABEL[m.kind]} · gusty` : EVENT_LABEL[m.kind],
      });
    }
    i = j;
  }
  return events.length ? events : undefined;
}
