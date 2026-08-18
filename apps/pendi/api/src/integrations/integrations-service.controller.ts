import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ChatPlatformKind,
  MintIntegrationSessionRequest,
  StartIntegrationLinkRequest,
  type IntegrationLinkStatusResponse,
  type MintIntegrationSessionResponse,
  type StartIntegrationLinkResponse,
} from '@pendi/types';
import { IntegrationsService } from './integrations.service';
import { ServiceAuthGuard } from './service-auth.guard';

/**
 * The bot's surface: three routes, authed by a shared secret rather than by a
 * person (docs/BOT.md § "Service auth").
 *
 * **Three is the whole list, and the shortness is the point.** Nothing here can
 * enumerate identities, resolve a person, or read anybody's data: a caller may
 * start a link, ask whether one exists, and ask for a session for an identity
 * that has ALREADY approved it. The two reads that sound like they belong here
 * — peeking at a pending code, and resolving a tagged user — are USER-authed
 * and live on the sibling controller, because their answers are about a human
 * being and so the caller has to be one.
 *
 * Every refusal from the guard is a 404, so an unconfigured deployment simply
 * does not have these endpoints. Firewall them at the reverse proxy as well
 * (docs/BOT.md has the nginx block): they are meant for one caller on your own
 * network, and defence in depth is the difference between a leaked secret being
 * an incident and being a catastrophe.
 */
@Controller('integrations/service')
@UseGuards(ServiceAuthGuard)
export class IntegrationsServiceController {
  constructor(private readonly integrations: IntegrationsService) {}

  /** Start a link. Returns the URL to hand the person — ephemerally, in a DM. */
  @Post('link')
  startLink(@Body() body: unknown): Promise<StartIntegrationLinkResponse> {
    const parsed = StartIntegrationLinkRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.integrations.startLink(parsed.data);
  }

  /** Has this identity been approved yet? Never answers with a user id. */
  @Get('link')
  linkStatus(
    @Query('platform') platform: string,
    @Query('platformUserId') platformUserId: string,
  ): Promise<IntegrationLinkStatusResponse> {
    const parsed = ChatPlatformKind.safeParse(platform);
    if (!parsed.success) throw new BadRequestException('Unknown platform');
    if (!platformUserId) {
      throw new BadRequestException('platformUserId is required');
    }
    return this.integrations.linkStatus(parsed.data, platformUserId);
  }

  /** Mint a 15-minute session for a linked identity. Unlinked → 404. */
  @Post('session')
  mintSession(@Body() body: unknown): Promise<MintIntegrationSessionResponse> {
    const parsed = MintIntegrationSessionRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.integrations.mintSession(parsed.data);
  }
}
