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

  /** The response never reveals whether the account exists. */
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

  /** Both accepted AND both sharing. */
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

  /** The HAND-DRAWN graph: nothing here is computed. */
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

  /** The COMPUTED counterpart — schedule gaps within open hours, sharing-gated. */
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

  /** A body with no `id` adds a window; one carrying an `id` re-draws that
   *  window, including onto another date.
   *
   *  Answers with the date's windows AFTER the write, because the server merges
   *  overlapping or touching windows and assigns the ids — so this is the only
   *  place a client learns either without a second round trip, and a bar with no
   *  id is a bar the per-window delete cannot be offered on. */
  @Put('availability-marks')
  async saveAvailabilityMark(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<SavedAvailabilityMark[]> {
    const parsed = SaveAvailabilityMarkRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.social.saveAvailabilityMark(userId, parsed.data);
  }

  /** Idempotent, and scoped to the caller: an id lifted from someone else's lane
   *  on the shared graph deletes nothing. A distinct path segment rather than an
   *  overload of the date route below, because both are one string and a delete
   *  that silently took the wrong one would wipe a day. */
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

  /** EVERY window the caller drew on one date. */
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
