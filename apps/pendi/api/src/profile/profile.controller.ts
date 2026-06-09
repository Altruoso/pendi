import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { OnboardingProfile } from '@pendi/types';
import { StoreService } from '../store/store.service';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';

/** Server-stored onboarding profiles for the signed-in account. */
@Controller('profile')
@UseGuards(AuthGuard)
export class ProfileController {
  constructor(private readonly store: StoreService) {}

  @Get()
  async get(@CurrentUserId() userId: string): Promise<OnboardingProfile> {
    const profile = await this.store.getProfile(userId);
    if (!profile) throw new NotFoundException('No profile for this account');
    return profile;
  }

  @Post()
  async upsert(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<OnboardingProfile> {
    const parsed = OnboardingProfile.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.store.saveProfile(userId, parsed.data);
  }
}
