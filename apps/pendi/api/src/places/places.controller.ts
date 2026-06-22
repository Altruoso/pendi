import {
  BadRequestException,
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { PlaceDetails, PlacesAutocompleteResponse } from '@pendi/types';
import { AuthGuard } from '../auth/auth.guard';
import { PlacesService } from './places.service';

/**
 * Location geocoding for the profile picker. Auth-guarded so the (optional)
 * Google key can't be driven by anonymous traffic — the user is signed in well
 * before the profile form. Falls back to keyless Open-Meteo geocoding when no
 * Google key is set.
 */
@Controller('places')
@UseGuards(AuthGuard)
export class PlacesController {
  constructor(private readonly places: PlacesService) {}

  /** Type-ahead suggestions for a partial location string. */
  @Get('autocomplete')
  autocomplete(
    @Query('q') q?: string,
    @Query('session') session?: string,
    @Query('region') region?: string,
    @Query('lang') lang?: string,
  ): Promise<PlacesAutocompleteResponse> {
    return this.places.autocomplete(q ?? '', {
      session,
      regionCode: region,
      language: lang,
    });
  }

  /** Resolve a picked candidate to coordinates (Google path only). */
  @Get('details')
  details(
    @Query('id') id?: string,
    @Query('session') session?: string,
    @Query('lang') lang?: string,
  ): Promise<PlaceDetails | null> {
    if (!id) throw new BadRequestException('Missing place id');
    return this.places.details(id, { session, language: lang });
  }
}
