import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ProposeMeetupRequest,
  type FriendEdge,
  type Meetup,
  type MutualFreeWindow,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { SocialService } from './social.service';

const RequestByEmail = z.object({ email: z.email() });
const SharingRequest = z.object({ share: z.boolean() });

@Controller('social')
@UseGuards(AuthGuard)
export class SocialController {
  constructor(private readonly social: SocialService) {}

  /** Friend request by email — response never reveals account existence. */
  @Post('requests')
  async request(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = RequestByEmail.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.social.request(userId, parsed.data.email);
  }

  @Get('friends')
  friends(@CurrentUserId() userId: string): Promise<FriendEdge[]> {
    return this.social.friends(userId);
  }

  @Post('friends/:userId/accept')
  async accept(
    @Param('userId') otherId: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.social.accept(userId, otherId);
    return { ok: true };
  }

  /** Decline a request OR unfriend — both just remove the edge. */
  @Delete('friends/:userId')
  async remove(
    @Param('userId') otherId: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.social.remove(userId, otherId);
    return { ok: true };
  }

  @Patch('friends/:userId/sharing')
  async sharing(
    @Param('userId') otherId: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = SharingRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.social.setSharing(userId, otherId, parsed.data.share);
    return { ok: true };
  }

  /** Mutual free windows this week (both accepted + both sharing). */
  @Get('availability/:userId')
  availability(
    @Param('userId') otherId: string,
    @CurrentUserId() userId: string,
    @Query('days') days?: string,
  ): Promise<MutualFreeWindow[]> {
    return this.social.availability(
      userId,
      otherId,
      Math.min(Number(days) || 7, 7),
    );
  }

  @Get('meetups')
  meetups(@CurrentUserId() userId: string): Promise<Meetup[]> {
    return this.social.meetups(userId);
  }

  @Post('meetups')
  async propose(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Meetup> {
    const parsed = ProposeMeetupRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.social.propose(userId, parsed.data);
  }

  @Post('meetups/:id/accept')
  acceptMeetup(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<Meetup> {
    return this.social.respond(userId, id, true);
  }

  @Post('meetups/:id/decline')
  declineMeetup(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<Meetup> {
    return this.social.respond(userId, id, false);
  }
}
