import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import type { PlaceDetails, PlacesAutocompleteResponse } from '@pendi/types';
import { AuthGuard } from '../auth/auth.guard';
import { BETTER_AUTH, type AuthInstance } from '../auth/better-auth';
import { PlacesService } from './places.service';

/**
 * Onboarding is build-first, so a GUEST reaches the location step before any
 * account exists and autocomplete takes auth OPTIONALLY. **The paid key can
 * never be driven anonymously**: a session may spend it, anonymous traffic gets
 * the keyless geocoder, whose candidates carry their own coordinates — which is
 * what lets the details route stay guarded.
 */
@Controller('places')
export class PlacesController {
  constructor(
    private readonly places: PlacesService,
    @Inject(BETTER_AUTH) private readonly auth: AuthInstance,
  ) {}

  @Get('autocomplete')
  async autocomplete(
    @Req() req: Request,
    @Query('q') q?: string,
    @Query('session') session?: string,
    @Query('region') region?: string,
    @Query('lang') lang?: string,
  ): Promise<PlacesAutocompleteResponse> {
    const authed = await this.auth.api
      .getSession({ headers: fromNodeHeaders(req.headers) })
      .then((s) => !!s?.user)
      .catch(() => false);
    return this.places.autocomplete(q ?? '', {
      session,
      regionCode: region,
      language: lang,
      allowPaid: authed,
    });
  }

  /** Guarded, because only the paid path has candidates that need resolving. */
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
