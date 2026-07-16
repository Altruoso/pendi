import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  type PlaceDetails,
  type PlacesAutocompleteResponse,
  ResolvePlaceUrlRequest,
  type ResolvePlaceUrlResponse,
} from '@pendi/types';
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

  /** Type-ahead suggestions for a partial location string. `kind=any` lifts
   *  the city bias so businesses (gyms, cafés) surface — the known-places
   *  picker; default stays city-biased for the profile home field. */
  @Get('autocomplete')
  autocomplete(
    @Query('q') q?: string,
    @Query('session') session?: string,
    @Query('region') region?: string,
    @Query('lang') lang?: string,
    @Query('kind') kind?: string,
  ): Promise<PlacesAutocompleteResponse> {
    return this.places.autocomplete(q ?? '', {
      session,
      regionCode: region,
      language: lang,
      kind: kind === 'any' ? 'any' : 'city',
    });
  }

  /** Resolve a pasted maps link (any vendor) into coordinates — the
   *  known-places picker's paste path. Unresolvable → `{resolved:false}`. */
  @Post('resolve-url')
  resolveUrl(@Body() body: unknown): Promise<ResolvePlaceUrlResponse> {
    const parsed = ResolvePlaceUrlRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.places.resolveUrl(parsed.data.url);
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
