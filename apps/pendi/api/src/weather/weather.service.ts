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
  private readonly ttl = 30 * 60 * 1000; // past/future days
  /** "Today" recomputes eagerly: the forecast refreshes and a now-clearing sky
   *  must not keep showing a stale storm for half an hour. */
  private readonly todayTtl = 10 * 60 * 1000;
  /** Failed lookups retry sooner — and never overwrite a known-good value. */
  private readonly negativeTtl = 5 * 60 * 1000;
  /**
   * label → coordinates, in flight or resolved. A place does not move, so this
   * never expires. Promises rather than values, so the fan-out that computes
   * several days at once shares one lookup instead of racing.
   */
  private readonly geoCache = new Map<
    string,
    Promise<{ lat: number; lon: number } | null>
  >();

  /** Weather for one ISO date (YYYY-MM-DD). `opts.refresh` forces a refetch and
   *  still falls back to last-known-good on an upstream outage. Undefined
   *  outside Open-Meteo's range (≈3 months back, 16 days ahead). */
  async forLocationOnDate(
    location: GeoLocation,
    isoDate: string,
    opts: { refresh?: boolean } = {},
  ): Promise<WeatherSummary | undefined> {
    const serverToday = new Date().toISOString().slice(0, 10);
    // "Today" is the LOCATION's clock, not the server's UTC date; the ±1-day
    // window is generous so the location's real local-today always lands on the
    // live path, and on the eager TTL.
    const dayDiff = (Date.parse(isoDate) - Date.parse(serverToday)) / 86400000;
    const isTodayish = dayDiff >= -1 && dayDiff <= 1;
    const freshTtl = isTodayish ? this.todayTtl : this.ttl;
    const base = (
      location.label ?? `${location.lat},${location.lon}`
    ).toLowerCase();
    const key = `${base}@${isoDate}`;
    const hit = this.cache.get(key);
    // A forced refresh skips the positive-cache read but KEEPS `hit` so the
    // outage fallback below can still resurrect last-known-good.
    if (hit && !opts.refresh) {
      const age = Date.now() - hit.at;
      if (age < (hit.value ? freshTtl : this.negativeTtl)) return hit.value;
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
        value = isTodayish
          ? await this.nearToday(lat, lon, isoDate)
          : await this.daily(lat, lon, isoDate, isoDate < serverToday);
      }
    } catch (err) {
      this.logger.warn(`Weather lookup failed: ${(err as Error).message}`);
    }
    // Stamp the place the reading is FOR: by the time a surface renders it the
    // profile may hold a different location than this was fetched against.
    if (value && location.label) value = { ...value, place: location.label };
    if (value === undefined && hit?.value) {
      // Upstream outage: serve last-known-good rather than blank, backdated to
      // this date's TTL so a resurrected "today" still retries on the eager
      // cadence once upstream recovers.
      this.cache.set(key, {
        at: Date.now() - freshTtl + this.negativeTtl,
        value: hit.value,
      });
      return hit.value;
    }
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  /**
   * Hyperlocal rain (pre-monsoon convection, sea-breeze showers) routinely slips
   * past any single model, so precipitation is pulled from several — but acted
   * on only where ≥2 agree, never on a lone outlier.
   */
  private async precipConsensus(
    lat: number,
    lon: number,
    isoDate: string,
  ): Promise<Consensus | undefined> {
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
      return computeConsensus(data.hourly);
    } catch {
      return undefined;
    }
  }

  private geocode(label: string): Promise<{ lat: number; lon: number } | null> {
    const key = label.trim().toLowerCase();
    const hit = this.geoCache.get(key);
    if (hit) return hit;
    const lookup = this.lookupCoords(label).then((coords) => {
      // A failure is not an answer — drop it so the next ask retries instead
      // of caching "this place doesn't exist" forever.
      if (!coords) this.geoCache.delete(key);
      return coords;
    });
    this.geoCache.set(key, lookup);
    return lookup;
  }

  private async lookupCoords(
    label: string,
  ): Promise<{ lat: number; lon: number } | null> {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(label)}&count=1`;
    try {
      const res = await fetchBounded(url);
      if (!res.ok) return null;
      const data = (await res.json()) as {
        results?: { latitude: number; longitude: number }[];
      };
      const r = data.results?.[0];
      return r ? { lat: r.latitude, lon: r.longitude } : null;
    } catch (err) {
      // Never leave a rejected promise in the cache for someone else to await.
      this.logger.warn(
        `Geocode failed for "${label}": ${(err as Error).message}`,
      );
      return null;
    }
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
      const liveCode = liveHeadlineCode(c, data.hourly, consensus, events);
      return {
        tempC: c.temperature_2m,
        code: liveCode,
        label: WMO[liveCode] ?? 'Unknown',
        isDaylight: c.is_day === 1,
        sunrise: hhmm(data.daily?.sunrise?.[0]),
        sunset: hhmm(data.daily?.sunset?.[0]),
        events: reconcileCurrentHour(events, data.hourly, c),
      };
    }
    const d = data.daily;
    const code = d?.weather_code?.[0];
    const max = d?.temperature_2m_max?.[0];
    const min = d?.temperature_2m_min?.[0];
    if (code == null || max == null || min == null) return undefined;
    const headCode = headlineCode(code, data.hourly, events);
    return {
      tempC: Math.round(((max + min) / 2) * 10) / 10,
      code: headCode,
      label: WMO[headCode] ?? 'Unknown',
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
    const events = buildEvents(data.hourly, consensus);
    const headCode = headlineCode(code, data.hourly, events);
    return {
      tempC: Math.round(((max + min) / 2) * 10) / 10,
      code: headCode,
      label: WMO[headCode] ?? 'Unknown',
      sunrise: hhmm(d?.sunrise?.[0]),
      sunset: hhmm(d?.sunset?.[0]),
      events,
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

/** Per-hour cross-model agreement. NOT a "worst of any model" — votes/median so
 *  one outlier can't manufacture a storm. */
export interface Consensus {
  /** How many models report credible precip (≥0.2 mm/h) this hour. */
  precipVotes: number[];
  /** Consensus (median) precip amount among the models that voted wet. */
  precipAmt: number[];
  /** How many models call a thunderstorm (code ≥95) this hour. */
  stormVotes: number[];
}

const CREDIBLE_PRECIP_MM = 0.2;

function median(xs: number[]): number {
  const a = [...xs].sort((p, q) => p - q);
  const m = a.length;
  return m % 2 ? a[(m - 1) / 2] : (a[m / 2 - 1] + a[m / 2]) / 2;
}

/**
 * Per-hour agreement across the models. Open-Meteo flattens each one into
 * `precipitation_<model>` / `weather_code_<model>` series; a null is a model
 * that does not cover the hour, so it is a non-vote and never a "dry" vote. The
 * wet amount is the MEDIAN, so a lone downpour cannot inflate the kind.
 */
export function computeConsensus(
  hourly: Record<string, (number | null)[] | string[]> | undefined,
): Consensus | undefined {
  const time = hourly?.time as string[] | undefined;
  if (!time?.length) return undefined;
  const n = time.length;
  const precipSeries: (number | null)[][] = [];
  const codeSeries: (number | null)[][] = [];
  for (const key of Object.keys(hourly!)) {
    if (key.startsWith('precipitation')) {
      precipSeries.push(hourly![key] as (number | null)[]);
    } else if (key.startsWith('weather_code')) {
      codeSeries.push(hourly![key] as (number | null)[]);
    }
  }
  const precipVotes = new Array<number>(n).fill(0);
  const precipAmt = new Array<number>(n).fill(0);
  const stormVotes = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const wet: number[] = [];
    for (const s of precipSeries) {
      const v = s[i];
      if (v != null && v >= CREDIBLE_PRECIP_MM) wet.push(v);
    }
    precipVotes[i] = wet.length;
    precipAmt[i] = wet.length ? median(wet) : 0;
    let storms = 0;
    for (const s of codeSeries) {
      const c = s[i];
      if (c != null && c >= 95) storms++;
    }
    stormVotes[i] = storms;
  }
  return { precipVotes, precipAmt, stormVotes };
}

/** Precipitation/storm kinds — the ones a clear-sky observation contradicts. */
const PRECIP_KINDS = new Set<WeatherEvent['kind']>([
  'drizzle',
  'rain',
  'showers',
  'snow',
  'thunderstorm',
]);

/**
 * Index of the model hour covering `currentTime` — an exact local
 * "YYYY-MM-DDTHH" match, else the latest entry at or before it. -1 when the
 * clocks aren't comparable as local strings. timezone=auto makes both sides
 * local wall-clock, so they are compared as STRINGS: Date.parse would
 * reinterpret the offset-less string as UTC and shift the hour.
 */
function currentHourIndex(
  times: string[] | undefined,
  currentTime: string | undefined,
): number {
  if (!times?.length || !currentTime) return -1;
  if (/[zZ+]/.test(currentTime.slice(11))) return -1;
  const nowKey = currentTime.slice(0, 13); // "YYYY-MM-DDTHH"
  let idx = times.findIndex((t) => t.slice(0, 13) === nowKey);
  if (idx < 0) {
    for (let k = 0; k < times.length; k++) {
      if (times[k].slice(0, 13) <= nowKey) idx = k;
    }
  }
  return idx;
}

/**
 * The live `current` reading is an OBSERVATION, better than the forecast for the
 * hour happening now: when it is dry, no forecast precip band may cover that
 * hour, so a sunny "now" can never display a storm "now". Only that hour is
 * trimmed or split; other hours, non-precip bands, and a live WET reading are
 * left alone.
 */
export function reconcileCurrentHour(
  events: WeatherEvent[] | undefined,
  hourly: HourlyData | undefined,
  current: { time?: string; weather_code: number } | undefined,
): WeatherEvent[] | undefined {
  if (!events || !current?.time) return events;
  const times = hourly?.time;
  if (!times?.length) return events;
  const idx = currentHourIndex(times, current.time);
  if (idx < 0) return events;
  const liveKind = kindOf(current.weather_code);
  if (liveKind != null && PRECIP_KINDS.has(liveKind)) return events;
  const winStart = hhmm(times[idx]);
  const winEnd = idx + 1 < times.length ? hhmm(times[idx + 1]) : '23:59';
  if (!winStart || !winEnd) return events;
  const out: WeatherEvent[] = [];
  for (const e of events) {
    if (
      !PRECIP_KINDS.has(e.kind) ||
      e.endLocal <= winStart ||
      e.startLocal >= winEnd
    ) {
      out.push(e);
      continue;
    }
    if (e.startLocal < winStart) out.push({ ...e, endLocal: winStart });
    if (e.endLocal > winEnd) out.push({ ...e, startLocal: winEnd });
  }
  return out.filter((e) => e.startLocal !== e.endLocal);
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

/** A representative WMO code per event kind — to render a consensus-corrected
 *  headline back from the (already vetoed) timeline. */
const KIND_CODE: Record<WeatherEvent['kind'], number> = {
  thunderstorm: 95,
  showers: 81,
  snow: 73,
  rain: 63,
  drizzle: 53,
  fog: 45,
  cloudy: 3,
  breezy: 1,
  gusty: 1,
};

/** Severity order for picking the day's single most significant precip kind. */
const PRECIP_RANK: Record<string, number> = {
  drizzle: 1,
  rain: 2,
  snow: 2,
  showers: 3,
  thunderstorm: 4,
};

/**
 * The day's HEADLINE WMO code, corrected by the same consensus the timeline
 * uses. best_match's DAILY aggregate over-calls storms — one model's worst hour
 * becomes the whole day's code, surfacing a phantom "Thunderstorm" (and the
 * engine's indoor substitutions) on a merely-cloudy day. A precip/storm claim
 * (≥51) is therefore ignored in favour of whatever survived agreement in
 * `events`; a dry raw code is returned untouched.
 */
export function headlineCode(
  rawCode: number,
  hourly: HourlyData | undefined,
  events: WeatherEvent[] | undefined,
): number {
  if (rawCode < 51) return rawCode;
  let worst: WeatherEvent['kind'] | null = null;
  for (const e of events ?? []) {
    if (
      PRECIP_KINDS.has(e.kind) &&
      (worst == null || PRECIP_RANK[e.kind] > PRECIP_RANK[worst])
    ) {
      worst = e.kind;
    }
  }
  if (worst) return KIND_CODE[worst];
  // Nothing survived consensus → the day is dry; show its real sky, the most
  // significant non-precip hourly code.
  const dry = (hourly?.weather_code ?? []).filter(
    (c): c is number => c != null && c <= 48,
  );
  return dry.length ? Math.max(...dry) : 2;
}

/**
 * The headline for a LIVE "today" reading. `current.weather_code` is
 * best_match's nowcast and it OVER-CALLS thunderstorms, so a live storm claim
 * survives only when ≥2 models independently call one at the current hour;
 * otherwise it is demoted to the consensus-corrected headline. Every non-storm
 * live code is a trustworthy observation and passes through untouched.
 */
export function liveHeadlineCode(
  current: { time?: string; weather_code: number } | undefined,
  hourly: HourlyData | undefined,
  consensus: Consensus | undefined,
  events: WeatherEvent[] | undefined,
): number {
  const raw = current?.weather_code ?? 0;
  if (raw < 95) return raw;
  const idx = currentHourIndex(hourly?.time, current?.time);
  // No models to check against (consensus failed, or the hour isn't locatable)
  // → trust the live reading. We only VETO on evidence the storm is unsupported.
  if (!consensus || idx < 0) return raw;
  const storms = consensus.stormVotes[idx] ?? 0;
  if (storms >= 2) return raw;
  return headlineCode(raw, hourly, events);
}

/**
 * Collapse the day's hourly codes and wind into contiguous marked stretches:
 * sky/precipitation kinds first, wind only where nothing else is happening;
 * gusty precipitation gets a "· gusty" suffix.
 */
export function buildEvents(
  h?: HourlyData,
  consensus?: Consensus,
): WeatherEvent[] | undefined {
  const times = h?.time ?? [];
  if (!times.length) return undefined;
  type HourMark = { kind: WeatherEvent['kind']; windy: boolean } | null;
  const marks: HourMark[] = times.map((_, i) => {
    const gust = h?.wind_gusts_10m?.[i] ?? 0;
    const wind = h?.wind_speed_10m?.[i] ?? 0;
    let sky = kindOf(h?.weather_code?.[i]);
    const wet = sky != null && PRECIP_KINDS.has(sky);
    const votes = consensus?.precipVotes[i] ?? 0;
    const amt = consensus?.precipAmt[i] ?? 0;
    const storms = consensus?.stormVotes[i] ?? 0;
    // Rain rescue, but only on AGREEMENT: best_match marked nothing wet yet ≥2
    // models saw credible precip. The kind comes from the consensus MEDIAN
    // amount, never one model's code.
    if (!wet && votes >= 2) {
      sky = amt >= 2.5 ? 'showers' : amt >= 1 ? 'rain' : 'drizzle';
      if (storms >= 2) sky = 'thunderstorm';
    } else if (sky === 'thunderstorm' && consensus && storms < 2) {
      // Storm VETO, symmetric to the rescue: fewer than 2 models corroborate
      // best_match's thunderstorm, so it keeps a band only if they at least see
      // credible precip. Acts only where consensus EXISTS — the archive path
      // has no models and trusts best_match.
      sky =
        votes >= 2
          ? amt >= 2.5
            ? 'showers'
            : amt >= 1
              ? 'rain'
              : 'drizzle'
          : null;
    } else if (
      (sky === 'rain' || sky === 'showers' || sky === 'drizzle') &&
      storms >= 2
    ) {
      // Only rain-like kinds escalate — never reclassify snow or fog as a storm.
      sky = 'thunderstorm';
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
