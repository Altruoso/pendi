import {
  BadRequestException,
  Body,
  Controller,
  ConflictException,
  Delete,
  Get,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import {
  ChatCommitRequest,
  ChatLookupResult,
  HealthSnapshot,
  type ChatCapabilities,
  type ChatCommitResult,
  type ChatMessage,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { EntitlementService } from '@pendi/billing';
import { AiEntitledGuard } from '../billing/guards/ai-entitled.guard';
import { AiRateLimitGuard } from '../billing/guards/rate-limit.guard';
import { ChatMessageRepository } from './chat.repository';
import { ChatService } from './chat.service';
import { ClientLookupBroker } from './client-lookup.broker';

const ChatRequest = z.object({
  message: z.string().min(1).max(4000),
  /** The browser's wall clock — so "right now" never needs asking. */
  client: z
    .object({
      localTime: z.string().max(40),
      weekday: z.string().max(20),
      timezone: z.string().max(60),
    })
    .optional(),
  /** Request-scoped: it shapes the turn and is never persisted. */
  health: HealthSnapshot.optional(),
  onboarding: z.boolean().optional(),
  /** This client can answer mid-turn `lookup` stream events, running the keyless
   *  media search on the user's own IP. */
  lookups: z.boolean().optional(),
});

@Controller('chat')
@UseGuards(AuthGuard)
export class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly chatMessages: ChatMessageRepository,
    private readonly lookups: ClientLookupBroker,
    private readonly ent: EntitlementService,
  ) {}

  @Post()
  @UseGuards(AiEntitledGuard, AiRateLimitGuard)
  async turn(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
    @Res() res: Response,
  ): Promise<void> {
    const parsed = ChatRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    if (this.chat.isBusy(userId)) {
      throw new ConflictException(
        'Pendi is still answering — give it a moment.',
      );
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // SSE through nginx-style proxies
    res.flushHeaders();
    await this.chat.streamTurn(
      userId,
      parsed.data.message,
      res,
      parsed.data.client,
      parsed.data.health,
      parsed.data.onboarding,
      parsed.data.lookups,
    );
  }

  /** Auth-gated only: it carries data the user could search by hand, scoped to
   *  their own pending turn. */
  @Post('lookup')
  async lookup(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: boolean }> {
    const parsed = ChatLookupResult.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const { id, results, providers } = parsed.data;
    return { ok: this.lookups.deliver(userId, id, { results, providers }) };
  }

  /** Re-runs that one tool with confirm forced on, so a per-card Confirm commits
   *  a single form rather than the whole turn's batch. Not AI-gated: it is a form
   *  edit the user could make by hand. */
  @Post('commit')
  async commit(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ChatCommitResult> {
    const parsed = ChatCommitRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    try {
      return await this.chat.commitTool(
        userId,
        parsed.data.tool,
        parsed.data.input,
      );
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
  }

  /** The durable mirror of {@link commit}: flags the STORED card, so a reloaded
   *  chat shows it settled rather than re-offering the buttons. */
  @Post('dismiss')
  async dismiss(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = ChatCommitRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.chat.dismissTool(userId, parsed.data.tool, parsed.data.input);
    return { ok: true };
  }

  @Get('history')
  async history(@CurrentUserId() userId: string): Promise<ChatMessage[]> {
    const rows = await this.chatMessages.history(userId, 50);
    // `raw` is the provider-format replay payload — server-internal.
    return rows.map(({ raw: _raw, ...m }) => m);
  }

  @Delete()
  async clear(@CurrentUserId() userId: string): Promise<{ ok: true }> {
    await this.chatMessages.clear(userId);
    return { ok: true };
  }

  /** Whether HOSTED chat is usable for this user — a key configured AND
   *  entitlement. Not itself gated, since it reports the state; BYOK and
   *  on-device answer through their own local capabilities. */
  @Get('capabilities')
  async capabilities(
    @CurrentUserId() userId: string,
  ): Promise<ChatCapabilities> {
    const available =
      this.chat.available && (await this.ent.isAiEntitled(userId));
    return {
      available,
      model: available ? await this.chat.resolveModel() : undefined,
    };
  }
}
