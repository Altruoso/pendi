import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  NotFoundException,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  AVATAR_MAX_BYTES,
  AVATAR_MIME,
  AvatarUrlResponse,
  FinalizeUploadRequest,
  KnownPlace,
  OnboardingProfile,
  PresignedUpload,
  PresignUploadRequest,
  ProfileQuotas,
  type ScheduleVersion,
} from '@pendi/types';
import { buildBaseSchedule } from '@pendi/engine';
import { AvatarRepository, ProfileRepository } from './profile.repository';
import { ScheduleRepository } from '../plans/plans.repository';
import { StorageService } from '../storage/storage.service';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { BETTER_AUTH, type AuthInstance } from '../auth/better-auth';

/** What `POST /profile/sync` pulled from the provider (null = not provided). */
interface SyncedProfile {
  name: string | null;
  avatar: string | null;
}

const ALLOWED_AVATAR_MIME: readonly string[] = AVATAR_MIME;
/** Avatars are low-sensitivity and shown widely, so give their presigned GET a
 *  long-ish life — long enough that a day-long session never sees a dead URL. */
const AVATAR_GET_TTL = 24 * 60 * 60; // 24h

/** Server-stored onboarding profiles for the signed-in account. */
@Controller('profile')
@UseGuards(AuthGuard)
export class ProfileController {
  constructor(
    private readonly profiles: ProfileRepository,
    private readonly avatars: AvatarRepository,
    private readonly schedules: ScheduleRepository,
    private readonly storage: StorageService,
    @Inject(BETTER_AUTH) private readonly auth: AuthInstance,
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

    const existing = await this.profiles.get(userId);
    // A NEW profile must carry consent (Privacy/Terms acceptance) — this is the
    // server-side backstop to the onboarding gate, so no path can create an
    // account-with-profile that skipped the legal step. Pre-existing profiles are
    // grandfathered; an update that omits consent keeps the recorded one rather
    // than dropping it (e.g. a Settings edit).
    if (!existing && !parsed.data.consent) {
      throw new BadRequestException({
        message: 'Please accept the Privacy Policy and Terms to continue.',
        code: 'CONSENT_REQUIRED',
      });
    }
    const toSave =
      !parsed.data.consent && existing?.consent
        ? { ...parsed.data, consent: existing.consent }
        : parsed.data;
    const profile = await this.profiles.save(userId, toSave);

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

  /**
   * Save known places (arrival check-ins). Like quotas, a deliberately focused
   * PATCH — places are consumed at match time, so this never appends a schedule
   * version (no churn, and no shadowing of same-day user schedule edits).
   */
  @Patch('places')
  async savePlaces(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<OnboardingProfile> {
    const parsed = z.array(KnownPlace).max(50).safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const profile = await this.profiles.get(userId);
    if (!profile) throw new NotFoundException('No profile for this account');
    return this.profiles.save(userId, { ...profile, places: parsed.data });
  }

  /**
   * Step 1 of an avatar upload: validate the type/size and hand back a presigned
   * PUT URL the client uploads the bytes to directly (no backend byte-proxy).
   * The key is staged on the avatar row until {@link finalizeAvatar} promotes it.
   */
  @Post('avatar/presign')
  async presignAvatar(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<PresignedUpload> {
    const parsed = PresignUploadRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const { size, sha256 } = parsed.data;
    const mime = parsed.data.contentType.split(';')[0].trim().toLowerCase();
    if (!ALLOWED_AVATAR_MIME.includes(mime)) {
      throw new BadRequestException(
        'Avatar must be a PNG, JPEG, WebP or GIF image',
      );
    }
    if (size > AVATAR_MAX_BYTES) {
      throw new BadRequestException('Image must be 2 MB or smaller');
    }
    const key = `avatars/${userId}/${randomUUID()}`;
    await this.avatars.stagePending(userId, key);
    const presigned = await this.storage.presignPut(key, mime, {
      sha256Hex: sha256,
    });
    return {
      key,
      uploadUrl: presigned.url,
      requiredHeaders: presigned.requiredHeaders,
      expiresAt: presigned.expiresAt,
    };
  }

  /**
   * Step 2: confirm the bytes landed. HEAD the object (size-checked), promote it
   * to the live avatar, drop the previously-stored object, and return a fresh
   * presigned GET URL for immediate display.
   */
  @Post('avatar/finalize')
  async finalizeAvatar(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<AvatarUrlResponse> {
    const parsed = FinalizeUploadRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const { key } = parsed.data;
    if (!key.startsWith(`avatars/${userId}/`)) {
      throw new BadRequestException('Key does not belong to this account');
    }
    const head = await this.storage.headObjectAfterUpload(key);
    if (!head) throw new BadRequestException('Upload not found');
    if (head.size > AVATAR_MAX_BYTES) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw new BadRequestException('Image must be 2 MB or smaller');
    }
    const prevKey = await this.avatars.promote(userId, key);
    await this.avatars.clearPending(userId).catch(() => undefined);
    if (prevKey)
      await this.storage.deleteObject(prevKey).catch(() => undefined);
    const got = await this.storage.presignGet(key, AVATAR_GET_TTL);
    return { kind: 's3', url: got.url, expiresAt: got.expiresAt };
  }

  /**
   * The account avatar as a directly-usable `<img src>`: a presigned S3 GET URL
   * (`kind: "s3"`) for an uploaded image, or a provider CDN URL (`kind: "url"`)
   * for one synced from a connected account. 404 when none is set.
   */
  @Get('avatar')
  @Header('Cache-Control', 'private, no-cache')
  async getAvatar(@CurrentUserId() userId: string): Promise<AvatarUrlResponse> {
    const avatar = await this.avatars.get(userId);
    if (!avatar) throw new NotFoundException('No avatar set');
    if (avatar.kind === 'url') return { kind: 'url', url: avatar.url };
    if (avatar.kind === 's3') {
      const got = await this.storage.presignGet(avatar.key, AVATAR_GET_TTL);
      return { kind: 's3', url: got.url, expiresAt: got.expiresAt };
    }
    // Legacy/embedded inline bytes — never expected on the server, but hand back
    // a data URL so any stale row still renders.
    const b64 = Buffer.from(avatar.bytes).toString('base64');
    return { kind: 'url', url: `data:${avatar.mime};base64,${b64}` };
  }

  /**
   * Pull the display name + avatar from a connected OAuth account into the Pendi
   * profile. Name is stored verbatim (only if the provider gives one and a
   * profile already exists); the avatar becomes the provider's URL (replacing any
   * uploaded one). Email is never touched. Used by the "Sync profile" button and
   * — to seed defaults — right after an OAuth sign-up. `provider` is optional;
   * with one connected account we just use it.
   */
  @Post('sync')
  async syncFromProvider(
    @Body() body: { provider?: string },
    @Req() req: Request,
    @CurrentUserId() userId: string,
  ): Promise<SyncedProfile> {
    const headers = fromNodeHeaders(req.headers);
    const accounts = await this.auth.api.listUserAccounts({ headers });
    const social = accounts.filter((a) => a.providerId !== 'credential');
    const account = body?.provider
      ? social.find((a) => a.providerId === body.provider)
      : social[0];
    if (!account) {
      throw new BadRequestException('No connected account to sync from');
    }

    let info: { user?: { name?: string; image?: string | null } };
    try {
      info = (await this.auth.api.accountInfo({
        query: { accountId: account.accountId, providerId: account.providerId },
        headers,
      })) as { user?: { name?: string; image?: string | null } };
    } catch {
      throw new BadRequestException('Could not read the provider profile');
    }

    const result: SyncedProfile = { name: null, avatar: null };
    const providerName = info?.user?.name?.trim();
    const providerImage = info?.user?.image?.trim();

    // Name → profile, only when the provider supplies one and a profile exists
    // (a fresh OAuth sign-up has none yet — onboarding seeds the name instead).
    if (providerName) {
      const profile = await this.profiles.get(userId);
      if (profile) {
        await this.profiles.save(userId, { ...profile, name: providerName });
        result.name = providerName;
      }
    }
    // Avatar → the provider URL, replacing any previously-uploaded image.
    if (providerImage) {
      const prevKey = await this.avatars.putUrl(userId, providerImage);
      if (prevKey)
        await this.storage.deleteObject(prevKey).catch(() => undefined);
      result.avatar = providerImage;
    }
    return result;
  }

  /** Remove the account avatar (and its S3 object, if any). */
  @Delete('avatar')
  @HttpCode(204)
  async deleteAvatar(@CurrentUserId() userId: string): Promise<void> {
    const prevKey = await this.avatars.remove(userId);
    if (prevKey)
      await this.storage.deleteObject(prevKey).catch(() => undefined);
  }
}
