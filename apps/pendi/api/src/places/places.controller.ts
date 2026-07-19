import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import {
  type PlaceDetails,
  type PlacesAutocompleteResponse,
  ResolvePlaceUrlRequest,
  type ResolvePlaceUrlResponse,
} from '@pendi/types';
import { AuthGuard } from '../auth/auth.guard';
import { BETTER_AUTH, type AuthInstance } from '../auth/better-auth';
import { PlacesService } from './places.service';

/**
 * Location geocoding for the profile picker. Onboarding is build-first, so a
 * GUEST reaches the location step before any account exists — autocomplete
 * therefore takes auth OPTIONALLY: a signed-in session may spend the paid
 * Google key, anonymous traffic is served by the keyless Open-Meteo geocoder
 * only (the key can never be driven anonymously). Open-Meteo candidates carry
 * their coordinates, so the Google-only details endpoint stays auth-guarded.
 */
@Controller('places')
export class PlacesController {
  constructor(
    private readonly places: PlacesService,
    @Inject(BETTER_AUTH) private readonly auth: AuthInstance,
  ) {}

  /** Type-ahead suggestions for a partial location string. `kind=any` lifts
   *  the city bias so businesses (gyms, cafés) surface — the known-places
   *  picker; default stays city-biased for the profile home field. */
  @Get('autocomplete')
  async autocomplete(
    @Req() req: Request,
    @Query('q') q?: string,
    @Query('session') session?: string,
    @Query('region') region?: string,
    @Query('lang') lang?: string,
    @Query('kind') kind?: string,
  ): Promise<PlacesAutocompleteResponse> {
    const authed = await this.auth.api
      .getSession({ headers: fromNodeHeaders(req.headers) })
      .then((s) => !!s?.user)
      .catch(() => false);
    return this.places.autocomplete(q ?? '', {
      session,
      regionCode: region,
      language: lang,
      kind: kind === 'any' ? 'any' : 'city',
      allowPaid: authed,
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
  @UseGuards(AuthGuard)
  details(
    @Query('id') id?: string,
    @Query('session') session?: string,
    @Query('lang') lang?: string,
  ): Promise<PlaceDetails | null> {
    if (!id) throw new BadRequestException('Missing place id');
    return this.places.details(id, { session, language: lang });
  }
}
