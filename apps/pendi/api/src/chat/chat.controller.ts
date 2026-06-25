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
  HealthSnapshot,
  type ChatCapabilities,
  type ChatMessage,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { ChatMessageRepository } from './chat.repository';
import { ChatService } from './chat.service';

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
  /** Compact device-health summary (native mobile) — request-scoped, lets
   *  the assistant see sleep/workouts and plan health-aware days. */
  health: HealthSnapshot.optional(),
});

@Controller('chat')
@UseGuards(AuthGuard)
export class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly chatMessages: ChatMessageRepository,
  ) {}

  /** One conversational turn, streamed as SSE (text / tool_* / plan_updated / done). */
  @Post()
  async turn(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
    @Res() res: Response,
  ): Promise<void> {
    const parsed = ChatRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    if (this.chat.isBusy(userId)) {
      throw new ConflictException('A previous message is still streaming.');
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
    );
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

  /** Whether the chat is usable (key configured) — the web gates the tab UI. */
  @Get('capabilities')
  async capabilities(): Promise<ChatCapabilities> {
    return {
      available: this.chat.available,
      model: this.chat.available ? await this.chat.resolveModel() : undefined,
    };
  }
}
