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
} from "@nestjs/common";
import { z } from "zod";
import {
  ProposeMeetupRequest,
  SaveAvailabilityMarkRequest,
  type AvailabilityMark,
  type FriendEdge,
  type Meetup,
  type MutualFreeWindow,
} from "@pendi/types";
import { AuthGuard, CurrentUserId } from "../auth/auth.guard";
import { SocialService } from "./social.service";

const RequestByEmail = z.object({ email: z.email() });
const SharingRequest = z.object({ share: z.boolean() });

@Controller("social")
@UseGuards(AuthGuard)
export class SocialController {
  constructor(private readonly social: SocialService) {}

  /** Friend request by email — response never reveals account existence. */
  @Post("requests")
  async request(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = RequestByEmail.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.social.request(userId, parsed.data.email);
  }

  @Get("friends")
  friends(@CurrentUserId() userId: string): Promise<FriendEdge[]> {
    return this.social.friends(userId);
  }

  @Post("friends/:userId/accept")
  async accept(
    @Param("userId") otherId: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.social.accept(userId, otherId);
    return { ok: true };
  }

  /** Decline a request OR unfriend — both just remove the edge. */
  @Delete("friends/:userId")
  async remove(
    @Param("userId") otherId: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.social.remove(userId, otherId);
    return { ok: true };
  }

  @Patch("friends/:userId/sharing")
  async sharing(
    @Param("userId") otherId: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = SharingRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.social.setSharing(userId, otherId, parsed.data.share);
    return { ok: true };
  }

  /** Mutual free windows this week (both accepted + both sharing). */
  @Get("availability/:userId")
  availability(
    @Param("userId") otherId: string,
    @CurrentUserId() userId: string,
    @Query("days") days?: string,
  ): Promise<MutualFreeWindow[]> {
    return this.social.availability(
      userId,
      otherId,
      Math.min(Number(days) || 7, 7),
    );
  }

  /** The hand-drawn availability graph: marks for me + a friend, or a circle's
   *  members. Manual only — nothing is computed behind these. */
  @Get("availability-marks")
  availabilityMarks(
    @CurrentUserId() userId: string,
    @Query("from") from?: string,
    @Query("friend") friend?: string,
    @Query("circle") circle?: string,
    @Query("days") days?: string,
  ): Promise<AvailabilityMark[]> {
    if (!friend && !circle) {
      throw new BadRequestException("friend or circle is required");
    }
    if (!from || !/^\d{4}-\d{2}-\d{2}$/.test(from)) {
      throw new BadRequestException("from must be YYYY-MM-DD");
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
  @Get("availability-free")
  availabilityFree(
    @CurrentUserId() userId: string,
    @Query("from") from?: string,
    @Query("friend") friend?: string,
    @Query("circle") circle?: string,
    @Query("days") days?: string,
  ): Promise<AvailabilityMark[]> {
    if (!friend && !circle) {
      throw new BadRequestException("friend or circle is required");
    }
    if (!from || !/^\d{4}-\d{2}-\d{2}$/.test(from)) {
      throw new BadRequestException("from must be YYYY-MM-DD");
    }
    return this.social.availabilityFree(
      userId,
      { friend, circle },
      from,
      Math.min(Math.max(Number(days) || 3, 1), 14),
    );
  }

  /** Upsert my mark for one date (a drag on the graph). */
  @Put("availability-marks")
  async saveAvailabilityMark(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = SaveAvailabilityMarkRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.social.saveAvailabilityMark(userId, parsed.data);
    return { ok: true };
  }

  /** Clear my mark for one date (the × on my bar). */
  @Delete("availability-marks/:date")
  async deleteAvailabilityMark(
    @Param("date") date: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException("bad date");
    }
    await this.social.deleteAvailabilityMark(userId, date);
    return { ok: true };
  }

  @Get("meetups")
  meetups(@CurrentUserId() userId: string): Promise<Meetup[]> {
    return this.social.meetups(userId);
  }

  @Post("meetups")
  async propose(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Meetup> {
    const parsed = ProposeMeetupRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.social.propose(userId, parsed.data);
  }

  @Post("meetups/:id/accept")
  acceptMeetup(
    @Param("id") id: string,
    @CurrentUserId() userId: string,
  ): Promise<Meetup> {
    return this.social.respond(userId, id, true);
  }

  @Post("meetups/:id/decline")
  declineMeetup(
    @Param("id") id: string,
    @CurrentUserId() userId: string,
  ): Promise<Meetup> {
    return this.social.respond(userId, id, false);
  }
}
