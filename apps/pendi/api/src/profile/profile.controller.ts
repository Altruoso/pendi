import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { OnboardingProfile, type ScheduleVersion } from '@pendi/types';
import { buildBaseSchedule } from '@pendi/engine';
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
    const profile = await this.store.saveProfile(userId, parsed.data);

    // Append a fresh base schedule version effective from today (append-only —
    // past schedules stay immutable). docs/SCHEDULING.md.
    const version: ScheduleVersion = {
      id: randomUUID(),
      priority: 0,
      validFrom: new Date().toISOString().slice(0, 10),
      validUntil: null,
      blocks: buildBaseSchedule(profile),
      source: 'profile',
      createdAt: new Date().toISOString(),
    };
    await this.store.appendSchedule(userId, version);
    return profile;
  }
}
