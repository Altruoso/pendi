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
 * Gates a route to adults (18+). Pendi serves a teen+ (13+) audience, so
 * features that surface unfiltered external content — the RSS reader — are
 * kept away from minors. Runs after AuthGuard (which sets `req.userId`).
 */
@Injectable()
export class AdultGuard implements CanActivate {
  constructor(private readonly profiles: ProfileRepository) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const userId = req.userId;
    if (!userId) throw new ForbiddenException();
    const profile = await this.profiles.get(userId);
    // Compute from dob so the gate is birthday-accurate (the repo already derives
    // age, but read it through profileAge to stay correct if that ever changes).
    if (!profile || profileAge(profile) < ADULT_AGE) {
      throw new ForbiddenException(
        'This feature is available to users 18 and over.',
      );
    }
    return true;
  }
}
