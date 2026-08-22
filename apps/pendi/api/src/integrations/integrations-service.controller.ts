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
 * The bot's surface, authed by a shared secret rather than by a person
 * (docs/BOT.md § "Service auth").
 *
 * **Three routes is the whole list, and the shortness is the point.** Nothing
 * here enumerates identities, resolves a person, or reads anybody's data. The
 * two reads that sound like they belong — peeking at a pending code, and
 * resolving a tagged user — are USER-authed on the sibling controller, because
 * their answers are about a human being.
 *
 * Firewall these at the reverse proxy as well (docs/BOT.md has the nginx block):
 * defence in depth is the difference between a leaked secret being an incident
 * and being a catastrophe.
 */
@Controller('integrations/service')
@UseGuards(ServiceAuthGuard)
export class IntegrationsServiceController {
  constructor(private readonly integrations: IntegrationsService) {}

  /** The URL comes back to be handed to the person ephemerally, in a DM. */
  @Post('link')
  startLink(@Body() body: unknown): Promise<StartIntegrationLinkResponse> {
    const parsed = StartIntegrationLinkRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.integrations.startLink(parsed.data);
  }

  /** Never answers with a user id. */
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

  /** Fifteen minutes, and a 404 for an identity nobody has approved. */
  @Post('session')
  mintSession(@Body() body: unknown): Promise<MintIntegrationSessionResponse> {
    const parsed = MintIntegrationSessionRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.integrations.mintSession(parsed.data);
  }
}
