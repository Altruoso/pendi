import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ADULT_AGE, profileAge } from '@pendi/types';
import { ProfileRepository } from '../profile/profile.repository';

interface AuthedRequest {
  userId?: string;
}

/**
 * Pendi serves a 13+ audience, so a feature surfacing unfiltered external
 * content is kept away from minors. Runs after AuthGuard, which sets
 * `req.userId`.
 */
@Injectable()
export class AdultGuard implements CanActivate {
  constructor(private readonly profiles: ProfileRepository) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const userId = req.userId;
    if (!userId) throw new ForbiddenException();
    const profile = await this.profiles.get(userId);
    // Through `profileAge` rather than a stored age, so the gate stays
    // birthday-accurate however the row was written.
    if (!profile || profileAge(profile) < ADULT_AGE) {
      throw new ForbiddenException(
        'This feature is available to users 18 and over.',
      );
    }
    return true;
  }
}
