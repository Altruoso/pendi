import {
  BadRequestException,
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { GeoLocation, WeatherSummary } from '@pendi/types';
import { AuthGuard } from '../auth/auth.guard';
import { WeatherService } from './weather.service';

/** The date reaches a cache key and an upstream query string, so it is validated
 *  before either sees it. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Weather for a place that is NOT the profile's location — the day plan already
 * carries the home reading.
 *
 * A READOUT, deliberately: it changes nothing, so no plan is built and no
 * amenity substitution or rhythm correlation sees it. The plan's own weather
 * stays the profile location's, which is what stops a second place on the tile
 * moving a block.
 *
 * Auth-guarded although the upstream is keyless and free, because it is an
 * unbounded outbound fetch driven by a caller-supplied coordinate.
 */
@Controller('weather')
@UseGuards(AuthGuard)
export class WeatherController {
  constructor(private readonly weather: WeatherService) {}

  /**
   * Coordinates preferred, a bare `label` accepted and geocoded. Sending a label
   * ALONGSIDE coordinates is still worth it: it is what the summary is stamped
   * with, and what the tile shows.
   *
   * `null` rather than 404 when there is no reading — a date outside Open-Meteo's
   * range is a legitimate question with an empty answer.
   */
  @Get()
  async at(
    @Query('date') date?: string,
    @Query('lat') lat?: string,
    @Query('lon') lon?: string,
    @Query('label') label?: string,
  ): Promise<WeatherSummary | null> {
    if (!date || !ISO_DATE.test(date)) {
      throw new BadRequestException('date must be YYYY-MM-DD');
    }
    const latNum = lat != null && lat !== '' ? Number(lat) : undefined;
    const lonNum = lon != null && lon !== '' ? Number(lon) : undefined;
    const hasCoords =
      latNum != null &&
      lonNum != null &&
      Number.isFinite(latNum) &&
      Number.isFinite(lonNum) &&
      Math.abs(latNum) <= 90 &&
      Math.abs(lonNum) <= 180;
    const trimmed = label?.trim();
    if (!hasCoords && !trimmed) {
      throw new BadRequestException('Pass lat and lon, or a label');
    }
    // `label` doubles as the cache key, so a coordinates-only request needs a
    // stable one rather than an empty string every such place would collide on.
    const location: GeoLocation = {
      label: trimmed || `${latNum},${lonNum}`,
      ...(hasCoords ? { lat: latNum, lon: lonNum } : {}),
    };
    return (await this.weather.forLocationOnDate(location, date)) ?? null;
  }
}
