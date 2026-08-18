import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApproveIntegrationLinkRequest,
  ChatPlatformKind,
  type IntegrationLink,
  type IntegrationLinkRequestInfo,
  type IntegrationLookupResponse,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { IntegrationsService } from './integrations.service';

/**
 * The person's side of a chat-platform link: see what is asking, say yes, list
 * what is connected, and disconnect it (docs/BOT.md).
 *
 * Everything here is authed as a HUMAN, never by the bot's shared secret —
 * including the two reads a service caller might expect to own. Peeking at a
 * pending code is user-authed so that a forwarded approval URL, opened by a
 * stranger, shows them nothing; resolving a tagged handle is user-authed and
 * friendship-gated so that it stays "the app naming someone you know" rather
 * than a people-search built out of platform ids.
 *
 * NOTE: route ORDER matters — the static routes (`request`, `approve`,
 * `lookup`) are declared BEFORE `:id` so `:id` never shadows them.
 */
@Controller('integrations')
@UseGuards(AuthGuard)
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  /** Every platform account this person has connected — the Settings list. */
  @Get()
  list(@CurrentUserId() userId: string): Promise<IntegrationLink[]> {
    return this.integrations.list(userId);
  }

  /**
   * What a pending code is asking for, so the approval page can name it before
   * anybody clicks. Spent, expired and never-existed are one plain 404.
   */
  @Get('request')
  requestInfo(
    @Query('code') code: string,
  ): Promise<IntegrationLinkRequestInfo> {
    if (!code) throw new BadRequestException('code is required');
    return this.integrations.requestInfo(code);
  }

  /** "Yes, that's me." Single-use: the code is spent by the attempt. */
  @Post('approve')
  approve(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<IntegrationLink> {
    const parsed = ApproveIntegrationLinkRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.integrations.approve(userId, parsed.data);
  }

  /** Who a platform id belongs to — linked AND an accepted friend, or 404. */
  @Get('lookup')
  lookup(
    @CurrentUserId() userId: string,
    @Query('platform') platform: string,
    @Query('platformUserId') platformUserId: string,
  ): Promise<IntegrationLookupResponse> {
    const parsed = ChatPlatformKind.safeParse(platform);
    if (!parsed.success) throw new BadRequestException('Unknown platform');
    if (!platformUserId) {
      throw new BadRequestException('platformUserId is required');
    }
    return this.integrations.lookup(userId, parsed.data, platformUserId);
  }

  /** Disconnect — immediate, and it takes the sessions this link minted. */
  @Delete(':id')
  async remove(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    await this.integrations.remove(userId, id);
    return { ok: true };
  }
}
