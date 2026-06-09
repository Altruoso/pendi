import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  NotFoundException,
  Put,
  UnauthorizedException,
} from '@nestjs/common';
import { OnboardingProfile } from '@pendi/types';
import { StoreService } from '../store/store.service';

/** Server-stored onboarding profiles (web is online-only). Keyed by x-user-id. */
@Controller('profile')
export class ProfileController {
  constructor(private readonly store: StoreService) {}

  @Get()
  async get(@Headers('x-user-id') userId?: string): Promise<OnboardingProfile> {
    if (!userId) throw new UnauthorizedException('Missing x-user-id');
    const profile = await this.store.getProfile(userId);
    if (!profile) throw new NotFoundException('No profile for this user');
    return profile;
  }

  @Put()
  async put(
    @Body() body: unknown,
    @Headers('x-user-id') userId?: string,
  ): Promise<OnboardingProfile> {
    if (!userId) throw new UnauthorizedException('Missing x-user-id');
    const parsed = OnboardingProfile.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.store.saveProfile(userId, parsed.data);
  }
}
