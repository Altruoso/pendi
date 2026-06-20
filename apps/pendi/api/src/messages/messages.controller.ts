import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  SendMessageRequest,
  type ConversationSummary,
  type Message,
  type MessagePage,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { MessagesService } from './messages.service';

/**
 * The unified chat surface: list conversations, read a thread, send a friend DM
 * or a circle message, mark read. Conversation ids are opaque strings
 * (`dm:..` / `circle:..`); send routes take the friend/circle id explicitly so
 * the server owns id derivation.
 */
@Controller('messages')
@UseGuards(AuthGuard)
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @Get('conversations')
  conversations(
    @CurrentUserId() userId: string,
  ): Promise<ConversationSummary[]> {
    return this.messages.listConversationSummaries(userId);
  }

  @Get('conversations/:id')
  thread(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
    @Query('before') before?: string,
    @Query('limit') limit?: string,
  ): Promise<MessagePage> {
    const n = limit ? Number(limit) : 30;
    return this.messages.getThread(
      userId,
      id,
      before || undefined,
      Number.isFinite(n) ? n : 30,
    );
  }

  @Post('dm/:userId')
  dm(
    @CurrentUserId() userId: string,
    @Param('userId') otherUserId: string,
    @Body() body: unknown,
  ): Promise<Message> {
    const parsed = SendMessageRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.messages.sendDirectMessage(
      userId,
      otherUserId,
      parsed.data.text,
      parsed.data.clientMsgId,
      parsed.data.replyToId,
    );
  }

  @Post('circle/:circleId')
  circle(
    @CurrentUserId() userId: string,
    @Param('circleId') circleId: string,
    @Body() body: unknown,
  ): Promise<Message> {
    const parsed = SendMessageRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.messages.sendCircleMessage(
      userId,
      circleId,
      parsed.data.text,
      parsed.data.clientMsgId,
      parsed.data.replyToId,
    );
  }

  @Post('conversations/:id/read')
  async read(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    await this.messages.markRead(userId, id);
    return { ok: true };
  }
}
