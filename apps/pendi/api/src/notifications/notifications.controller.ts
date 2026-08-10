import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  InAppNotification,
  NotificationPrefs,
  NotificationQuietHours,
  type NotificationQuietHoursState,
  RegisterDeviceRequest,
  UnregisterDeviceRequest,
  UpdateNotificationPrefsRequest,
  type VapidKeyResponse,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { NotificationsService } from './notifications.service';

/** Device registration, notification preferences, the VAPID key, and inbox. */
@Controller('notifications')
@UseGuards(AuthGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  /** Register/refresh this device's push target (idempotent). */
  @Post('devices')
  async register(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = RegisterDeviceRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.notifications.registerDevice(userId, parsed.data);
    return { ok: true };
  }

  /** Drop a device's token (logout / web unsubscribe). */
  @Post('devices/unregister')
  @HttpCode(204)
  async unregister(@Body() body: unknown): Promise<void> {
    const parsed = UnregisterDeviceRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.notifications.unregisterDevice(parsed.data);
  }

  @Get('prefs')
  getPrefs(@CurrentUserId() userId: string): Promise<NotificationPrefs> {
    return this.notifications.getPrefs(userId);
  }

  @Put('prefs')
  async setPrefs(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<NotificationPrefs> {
    // `UpdateNotificationPrefsRequest`, NOT `NotificationPrefs.partial()`. The
    // comment that used to sit here said the partial was what stopped a payload
    // clobbering the categories it never mentioned, and it was wrong in the one
    // way a comment can be worse than nothing: `.partial()` makes a key
    // optional but leaves its `.default()` firing, so a body naming one
    // category arrived here as all twelve at their defaults and `setPrefs`
    // layered the lot over what was stored. The patch shape is what makes an
    // absent key absent.
    const parsed = UpdateNotificationPrefsRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.notifications.setPrefs(userId, parsed.data);
  }

  /** The nightly window where nothing buzzes. Its own route rather than a field
   *  on `prefs`: it cuts across every category instead of naming one. */
  @Get('quiet-hours')
  getQuietHours(
    @CurrentUserId() userId: string,
  ): Promise<NotificationQuietHoursState> {
    return this.notifications.getQuietHoursState(userId);
  }

  @Put('quiet-hours')
  async setQuietHours(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<NotificationQuietHoursState> {
    const parsed = NotificationQuietHours.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.notifications.setQuietHours(userId, parsed.data);
  }

  /** The server's VAPID public key for web-push subscription (null = disabled). */
  @Get('vapid')
  vapid(): VapidKeyResponse {
    return { publicKey: this.notifications.vapidPublicKey };
  }

  @Get('inbox')
  inbox(
    @CurrentUserId() userId: string,
    @Query('limit') limit?: string,
  ): Promise<InAppNotification[]> {
    const n = limit ? Math.min(100, Math.max(1, Number(limit) || 50)) : 50;
    return this.notifications.inbox(userId, n);
  }

  @Post('inbox/:id/read')
  @HttpCode(204)
  async read(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<void> {
    await this.notifications.markRead(userId, id);
  }
}
