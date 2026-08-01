import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ClearAvailabilityMarksRequest,
  DeleteAvailabilityMarkRequest,
  ProposeMeetupRequest,
  SaveAvailabilityMarkRequest,
  type AvailabilityMark,
  type FriendEdge,
  type Meetup,
  type MutualFreeWindow,
  type SavedAvailabilityMark,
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

  /** The hand-drawn availability graph: marks for me + a friend, or a circle's
   *  members. Manual only — nothing is computed behind these. */
  @Get('availability-marks')
  availabilityMarks(
    @CurrentUserId() userId: string,
    @Query('from') from?: string,
    @Query('friend') friend?: string,
    @Query('circle') circle?: string,
    @Query('days') days?: string,
  ): Promise<AvailabilityMark[]> {
    if (!friend && !circle) {
      throw new BadRequestException('friend or circle is required');
    }
    if (!from || !/^\d{4}-\d{2}-\d{2}$/.test(from)) {
      throw new BadRequestException('from must be YYYY-MM-DD');
    }
    return this.social.availabilityMarks(
      userId,
      { friend, circle },
      from,
      Math.min(Math.max(Number(days) || 3, 1), 14),
    );
  }

  /** Computed free time (schedule gaps within open hours) for the visible
   *  people, backing the matrix's base tint — sharing-gated, day-clamped. */
  @Get('availability-free')
  availabilityFree(
    @CurrentUserId() userId: string,
    @Query('from') from?: string,
    @Query('friend') friend?: string,
    @Query('circle') circle?: string,
    @Query('days') days?: string,
  ): Promise<AvailabilityMark[]> {
    if (!friend && !circle) {
      throw new BadRequestException('friend or circle is required');
    }
    if (!from || !/^\d{4}-\d{2}-\d{2}$/.test(from)) {
      throw new BadRequestException('from must be YYYY-MM-DD');
    }
    return this.social.availabilityFree(
      userId,
      { friend, circle },
      from,
      Math.min(Math.max(Number(days) || 3, 1), 14),
    );
  }

  /** Draw one free-time window on a date (a drag on the graph). A body with no
   *  `id` adds a window; one carrying an `id` re-draws that window, including
   *  onto another date.
   *
   *  Answers with the date's windows AFTER the write, not `{ ok: true }`: the
   *  server merges the day (overlapping or touching windows become one) and
   *  assigns the ids, so this is the only place the client can learn either
   *  without a second round trip — and a bar with no id is a bar the per-window
   *  delete cannot be offered on. */
  @Put('availability-marks')
  async saveAvailabilityMark(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<SavedAvailabilityMark[]> {
    const parsed = SaveAvailabilityMarkRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.social.saveAvailabilityMark(userId, parsed.data);
  }

  /** Remove ONE window by the opaque id it came back with (the × on a bar).
   *  Idempotent, and scoped to the caller — an id lifted from someone else's
   *  lane on the shared graph deletes nothing. A distinct path segment rather
   *  than an overload of the date route below: both are one string, and a
   *  delete that silently took the wrong one would wipe a day. */
  @Delete('availability-marks/id/:id')
  async deleteAvailabilityMarkById(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = DeleteAvailabilityMarkRequest.safeParse({ id });
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.social.deleteAvailabilityMarkById(userId, parsed.data.id);
    return { ok: true };
  }

  /** Clear EVERY window I drew on one date (the × on my lane). */
  @Delete('availability-marks/:date')
  async clearAvailabilityMarks(
    @Param('date') date: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = ClearAvailabilityMarksRequest.safeParse({ date });
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.social.clearAvailabilityMarks(userId, parsed.data.date);
    return { ok: true };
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
