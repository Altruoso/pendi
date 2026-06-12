import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Patch,
  PayloadTooLargeException,
  Post,
  Req,
  Res,
  UnsupportedMediaTypeException,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import {
  OnboardingProfile,
  ProfileQuotas,
  type ScheduleVersion,
} from '@pendi/types';
import { buildBaseSchedule } from '@pendi/engine';
import { AvatarRepository, ProfileRepository } from './profile.repository';
import { ScheduleRepository } from '../plans/plans.repository';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';

/** Avatars: small, common web image types only. */
const ALLOWED_AVATAR_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);
const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB

/** Read the raw request body (image bytes) up to a hard cap, without multer. */
function readRawBody(req: Request, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new PayloadTooLargeException('Image must be 2 MB or smaller'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** Server-stored onboarding profiles for the signed-in account. */
@Controller('profile')
@UseGuards(AuthGuard)
export class ProfileController {
  constructor(
    private readonly profiles: ProfileRepository,
    private readonly avatars: AvatarRepository,
    private readonly schedules: ScheduleRepository,
  ) {}

  @Get()
  async get(@CurrentUserId() userId: string): Promise<OnboardingProfile> {
    const profile = await this.profiles.get(userId);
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
    const profile = await this.profiles.save(userId, parsed.data);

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
    await this.schedules.append(userId, version);
    return profile;
  }

  /**
   * Save per-cycle time quotas (Goals tab). Deliberately a focused PATCH —
   * quotas are consumed at expansion time, so unlike the full profile upsert
   * this never appends a schedule version (no churn from a slider tweak).
   */
  @Patch('quotas')
  async saveQuotas(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<OnboardingProfile> {
    const parsed = ProfileQuotas.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const profile = await this.profiles.get(userId);
    if (!profile) throw new NotFoundException('No profile for this account');
    return this.profiles.save(userId, { ...profile, quotas: parsed.data });
  }

  /** Upload/replace the account avatar. Body is the raw image bytes; the
   *  `Content-Type` header is the image MIME (e.g. image/png). */
  @Post('avatar')
  @HttpCode(204)
  async uploadAvatar(
    @Headers('content-type') contentType: string | undefined,
    @Req() req: Request,
    @CurrentUserId() userId: string,
  ): Promise<void> {
    const mime = (contentType ?? '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_AVATAR_MIME.has(mime)) {
      throw new UnsupportedMediaTypeException(
        'Avatar must be a PNG, JPEG, WebP or GIF image',
      );
    }
    const bytes = await readRawBody(req, MAX_AVATAR_BYTES);
    if (!bytes.length) throw new BadRequestException('Empty image');
    await this.avatars.put(userId, bytes, mime);
  }

  /** Stream the account avatar bytes (or 404 when none is set). */
  @Get('avatar')
  async getAvatar(
    @CurrentUserId() userId: string,
    @Res() res: Response,
  ): Promise<void> {
    const avatar = await this.avatars.get(userId);
    if (!avatar) throw new NotFoundException('No avatar set');
    res.setHeader('Content-Type', avatar.mime);
    res.setHeader('Cache-Control', 'private, no-cache');
    res.send(Buffer.from(avatar.bytes));
  }

  /** Remove the account avatar. */
  @Delete('avatar')
  @HttpCode(204)
  async deleteAvatar(@CurrentUserId() userId: string): Promise<void> {
    await this.avatars.remove(userId);
  }
}
