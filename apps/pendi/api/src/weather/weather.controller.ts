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

/** YYYY-MM-DD, and nothing else — the date goes into a cache key and an upstream
 *  query string, so it is validated before either sees it. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Weather for a place that is NOT the profile's location.
 *
 * The day plan already carries the home reading (`plans.service` fetches it and
 * the engine passes it through), so nothing needs this to see its own city. It
 * exists for the other places a person keeps on the weather tile — one they
 * picked, or wherever the device says they are — which have no plan to ride in
 * on.
 *
 * A READOUT, deliberately. It returns a summary and changes nothing: no plan is
 * built, no amenity substitution is reconsidered, no rhythm correlation sees it.
 * The plan's own weather stays the profile location's, which is what keeps a
 * second place on the tile from being able to move a block.
 *
 * Auth-guarded even though the upstream is keyless and free, because it is an
 * unbounded outbound fetch driven by a caller-supplied coordinate. The service's
 * own cache (keyed by label-or-coordinate and date) is what keeps a person
 * flicking between five places from being five upstream calls a minute.
 */
@Controller('weather')
@UseGuards(AuthGuard)
export class WeatherController {
  constructor(private readonly weather: WeatherService) {}

  /**
   * `GET /weather?date=&lat=&lon=` — coordinates preferred, `label` accepted.
   *
   * Both forms are allowed because both forms of place exist: the picker returns
   * coordinates, and a place typed as free text is a bare label the service
   * geocodes exactly as it does for a label-only profile. A label is still worth
   * sending alongside coordinates — it is what the summary is stamped with, and
   * what the tile then shows.
   *
   * Answers `null` rather than 404 when there is no reading: a date outside
   * Open-Meteo's range (≈3 months back, 16 days ahead) is a legitimate question
   * with an empty answer, and the tile has a state for it.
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
    // `label` doubles as the cache key and as the name the summary is stamped
    // with, so a coordinates-only request gets a stable one rather than an empty
    // string that would collide with every other coordinates-only place.
    const location: GeoLocation = {
      label: trimmed || `${latNum},${lonNum}`,
      ...(hasCoords ? { lat: latNum, lon: lonNum } : {}),
    };
    return (await this.weather.forLocationOnDate(location, date)) ?? null;
  }
}
