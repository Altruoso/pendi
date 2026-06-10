import { Injectable, Logger } from '@nestjs/common';
import type { GeoLocation, WeatherSummary } from '@pendi/types';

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
    if (hit && Date.now() - hit.at < this.ttl) return hit.value;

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
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  private async geocode(
    label: string,
  ): Promise<{ lat: number; lon: number } | null> {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(label)}&count=1`;
    const res = await fetch(url);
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
      `&start_date=${isoDate}&end_date=${isoDate}&timezone=auto&past_days=0`;
    const res = await fetch(url);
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
    };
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
      `&start_date=${isoDate}&end_date=${isoDate}&timezone=auto`;
    const res = await fetch(url);
    if (!res.ok) return undefined;
    const data = (await res.json()) as {
      daily?: {
        weather_code?: (number | null)[];
        temperature_2m_max?: (number | null)[];
        temperature_2m_min?: (number | null)[];
        sunrise?: (string | null)[];
        sunset?: (string | null)[];
      };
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
      // Daily data has no day/night phase; the engine treats this as neutral.
    };
  }
}
