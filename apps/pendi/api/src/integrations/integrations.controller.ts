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
 * The person's side of a chat-platform link (docs/BOT.md).
 *
 * **Every route is authed as a HUMAN, never by the bot's shared secret** —
 * including the two reads a service caller might expect to own. Peeking at a
 * pending code is user-authed so a forwarded approval URL shows a stranger
 * nothing; resolving a tagged handle is friendship-gated so it stays "the app
 * naming someone you know" rather than a people-search over platform ids.
 *
 * NOTE: route ORDER matters — the static routes are declared before `:id`, or
 * `:id` shadows them.
 */
@Controller('integrations')
@UseGuards(AuthGuard)
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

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

  /** Single-use: the code is spent by the ATTEMPT, not by the success. */
  @Post('approve')
  approve(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<IntegrationLink> {
    const parsed = ApproveIntegrationLinkRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.integrations.approve(userId, parsed.data);
  }

  /** Linked AND an accepted friend, or 404. */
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

  /** Immediate, and it takes the sessions this link minted with it. */
  @Delete(':id')
  async remove(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    await this.integrations.remove(userId, id);
    return { ok: true };
  }
}
