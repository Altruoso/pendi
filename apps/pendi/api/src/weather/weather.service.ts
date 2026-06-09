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

/** Weather via Open-Meteo (free, no API key). Geocodes the label, then fetches current. */
@Injectable()
export class WeatherService {
  private readonly logger = new Logger(WeatherService.name);
  private readonly cache = new Map<string, CacheEntry>();
  private readonly ttl = 30 * 60 * 1000; // 30 min

  async forLocation(
    location: GeoLocation,
  ): Promise<WeatherSummary | undefined> {
    const key = (
      location.label ?? `${location.lat},${location.lon}`
    ).toLowerCase();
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
        value = await this.current(lat, lon);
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

  private async current(
    lat: number,
    lon: number,
  ): Promise<WeatherSummary | undefined> {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      `&current=temperature_2m,weather_code,is_day&timezone=auto`;
    const res = await fetch(url);
    if (!res.ok) return undefined;
    const data = (await res.json()) as {
      current?: {
        temperature_2m: number;
        weather_code: number;
        is_day: number;
      };
    };
    const c = data.current;
    if (!c) return undefined;
    return {
      tempC: c.temperature_2m,
      code: c.weather_code,
      label: WMO[c.weather_code] ?? 'Unknown',
      isDaylight: c.is_day === 1,
    };
  }
}
