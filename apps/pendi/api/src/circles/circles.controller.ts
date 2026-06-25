import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import {
  AddAvailabilityGrantRequest,
  AddAvailabilityWindowRequest,
  CreateCircleRequest,
  CreateHangoutRequest,
  FinalizeUploadRequest,
  InviteToCircleRequest,
  PresignUploadRequest,
  RsvpRequest,
  SetAvailabilityWindowsRequest,
  type AvailabilityGrant,
  type AvailabilityWindow,
  type AvatarUrlResponse,
  type Circle,
  type FreeGap,
  type Hangout,
  type CircleAvailability,
  type IncomingInvite,
  type InviteResults,
  type PresignedUpload,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { CirclesService } from './circles.service';
import { StorageService } from '../storage/storage.service';

const SharingBody = z.object({ share: z.boolean() });

/** Friend/circle-mate avatars get a long-lived presigned GET (see ProfileController). */
const AVATAR_GET_TTL = 24 * 60 * 60; // 24h

@Controller()
@UseGuards(AuthGuard)
export class CirclesController {
  constructor(
    private readonly circles: CirclesService,
    private readonly storage: StorageService,
  ) {}

  // ── Availability windows (open hours) ────────────────────────────────────

  @Get('availability-windows')
  windows(@CurrentUserId() userId: string): Promise<AvailabilityWindow[]> {
    return this.circles.getWindows(userId);
  }

  @Put('availability-windows')
  setWindows(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<AvailabilityWindow[]> {
    const parsed = SetAvailabilityWindowsRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.circles.setWindows(userId, parsed.data);
  }

  /** Append one window (Days-tab "offer free time"). */
  @Post('availability-windows')
  addWindow(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<AvailabilityWindow[]> {
    const parsed = AddAvailabilityWindowRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.circles.addWindow(userId, parsed.data);
  }

  /** My own free gaps for a date — seeds the offer-slot list. */
  @Get('availability-windows/free-gaps')
  freeGaps(
    @CurrentUserId() userId: string,
    @Query('date') date?: string,
  ): Promise<FreeGap[]> {
    if (!date) throw new BadRequestException('date is required');
    return this.circles.freeGaps(userId, date);
  }

  // ── Availability visibility grants ───────────────────────────────────────

  @Get('availability-grants')
  grants(@CurrentUserId() userId: string): Promise<AvailabilityGrant[]> {
    return this.circles.getGrants(userId);
  }

  @Post('availability-grants')
  addGrant(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<AvailabilityGrant[]> {
    const parsed = AddAvailabilityGrantRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.circles.addGrant(
      userId,
      parsed.data.scope,
      parsed.data.targetId,
      parsed.data.expiresAt,
    );
  }

  @Delete('availability-grants/:id')
  removeGrant(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<AvailabilityGrant[]> {
    return this.circles.removeGrant(userId, id);
  }

  // ── Invites ──────────────────────────────────────────────────────────────

  @Get('invites')
  invites(@CurrentUserId() userId: string): Promise<IncomingInvite[]> {
    return this.circles.listIncoming(userId);
  }

  /** Invite people as plain friends (no circle). */
  @Post('invites')
  async inviteFriends(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<InviteResults> {
    const parsed = InviteToCircleRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const results = await this.circles.invite(userId, null, parsed.data.emails);
    return { results };
  }

  @Post('invites/:id/accept')
  async acceptInvite(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.circles.respondInvite(userId, id, true);
    return { ok: true };
  }

  @Post('invites/:id/decline')
  async declineInvite(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.circles.respondInvite(userId, id, false);
    return { ok: true };
  }

  /** Accept via the emailed link's token (after login/signup). */
  @Post('invites/token/:token/accept')
  async acceptToken(
    @Param('token') token: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.circles.acceptByToken(userId, token);
    return { ok: true };
  }

  // ── Hangouts (id-scoped) ─────────────────────────────────────────────────

  @Post('hangouts/:id/rsvp')
  rsvp(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Hangout> {
    const parsed = RsvpRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.circles.rsvp(userId, id, parsed.data.status);
  }

  @Delete('hangouts/:id')
  async deleteHangout(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.circles.deleteHangout(userId, id);
    return { ok: true };
  }

  // ── Friend / circle-mate avatar (static path BEFORE circles/:id) ─────────

  @Get('circles/users/:userId/avatar')
  @Header('Cache-Control', 'private, no-cache')
  async userAvatar(
    @Param('userId') targetId: string,
    @CurrentUserId() userId: string,
  ): Promise<AvatarUrlResponse> {
    // avatarFor enforces visibility (friendship or shared circle); null = none
    // OR not allowed to see it.
    const avatar = await this.circles.avatarFor(userId, targetId);
    if (!avatar) throw new NotFoundException('No avatar set');
    if (avatar.kind === 'url') return { kind: 'url', url: avatar.url };
    if (avatar.kind === 's3') {
      const got = await this.storage.presignGet(avatar.key, AVATAR_GET_TTL);
      return { kind: 's3', url: got.url, expiresAt: got.expiresAt };
    }
    // Inline bytes are an embedded-only path; never reached for friends.
    const b64 = Buffer.from(avatar.bytes).toString('base64');
    return { kind: 'url', url: `data:${avatar.mime};base64,${b64}` };
  }

  // ── Circles ──────────────────────────────────────────────────────────────

  @Get('circles')
  list(@CurrentUserId() userId: string): Promise<Circle[]> {
    return this.circles.listCircles(userId);
  }

  @Post('circles')
  create(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Circle> {
    const parsed = CreateCircleRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.circles.createCircle(userId, parsed.data);
  }

  @Get('circles/:id')
  get(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<Circle> {
    return this.circles.getCircle(userId, id);
  }

  @Delete('circles/:id')
  async remove(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.circles.deleteCircle(userId, id);
    return { ok: true };
  }

  @Post('circles/:id/leave')
  async leave(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.circles.leaveCircle(userId, id);
    return { ok: true };
  }

  // ── Circle photo (owner only; presigned upload like the avatar flow) ──────

  /** Step 1: validate + presign a direct PUT for a new circle photo. */
  @Post('circles/:id/icon/presign')
  presignIcon(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<PresignedUpload> {
    const parsed = PresignUploadRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.circles.presignIcon(userId, id, parsed.data);
  }

  /** Step 2: confirm the upload and promote it to the circle's photo. */
  @Post('circles/:id/icon/finalize')
  finalizeIcon(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Circle> {
    const parsed = FinalizeUploadRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.circles.finalizeIcon(userId, id, parsed.data.key);
  }

  /** Remove the circle photo (falls back to emoji/color). */
  @Delete('circles/:id/icon')
  removeIcon(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<Circle> {
    return this.circles.removeIcon(userId, id);
  }

  @Post('circles/:id/invites')
  async inviteToCircle(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<InviteResults> {
    const parsed = InviteToCircleRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const results = await this.circles.invite(userId, id, parsed.data.emails);
    return { results };
  }

  @Delete('circles/:id/members/:userId')
  async removeMember(
    @Param('id') id: string,
    @Param('userId') targetId: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.circles.removeMember(userId, id, targetId);
    return { ok: true };
  }

  @Patch('circles/:id/sharing')
  async sharing(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = SharingBody.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.circles.setSharing(userId, id, parsed.data.share);
    return { ok: true };
  }

  @Get('circles/:id/availability')
  availability(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
    @Query('days') days?: string,
  ): Promise<CircleAvailability> {
    return this.circles.circleAvailability(
      userId,
      id,
      Math.min(Number(days) || 7, 7),
    );
  }

  @Get('circles/:id/hangouts')
  hangouts(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<Hangout[]> {
    return this.circles.listHangouts(userId, id);
  }

  @Post('circles/:id/hangouts')
  createHangout(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Hangout> {
    const parsed = CreateHangoutRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.circles.createHangout(userId, id, parsed.data);
  }
}
