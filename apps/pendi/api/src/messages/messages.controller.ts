import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  AddReactionRequest,
  EditMessageRequest,
  PresignUploadRequest,
  RemoveReactionRequest,
  SendMessageRequest,
  type ConversationSummary,
  type Message,
  type MessagePage,
  type PresignedUpload,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { MessagesService } from './messages.service';

/**
 * The unified chat surface: list conversations, read a thread, send a friend DM
 * or a circle message, mark read, and the per-message lifecycle (get/edit/delete/
 * clear-embeds) + attachment presign. Conversation ids are opaque strings; send
 * routes take the friend/circle id explicitly so the server owns id derivation.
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
      parsed.data.text ?? '',
      parsed.data.attachments ?? [],
      parsed.data.replyToIds ?? [],
      parsed.data.clientMsgId,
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
      parsed.data.text ?? '',
      parsed.data.attachments ?? [],
      parsed.data.replyToIds ?? [],
      parsed.data.clientMsgId,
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

  // ── Per-message lifecycle (ids are surreal record ids) ─────────────────────

  @Get('item/:id')
  getOne(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<Message> {
    return this.messages.getMessage(userId, id);
  }

  @Patch('item/:id')
  edit(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<Message> {
    const parsed = EditMessageRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.messages.editMessage(userId, id, parsed.data.text);
  }

  @Delete('item/:id')
  async remove(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    await this.messages.deleteMessage(userId, id);
    return { ok: true };
  }

  @Delete('item/:id/embeds')
  clearEmbeds(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<Message> {
    return this.messages.clearEmbeds(userId, id);
  }

  // ── Reactions ───────────────────────────────────────────────────────────────

  @Post('item/:id/reactions')
  async addReaction(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ ok: true }> {
    const parsed = AddReactionRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.messages.addReaction(userId, id, parsed.data);
    return { ok: true };
  }

  @Delete('item/:id/reactions')
  async removeReaction(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ ok: true }> {
    const parsed = RemoveReactionRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.messages.removeReaction(userId, id, parsed.data.value);
    return { ok: true };
  }

  // ── Attachment upload (presign; finalize is folded into send) ───────────────

  @Post('attachments/presign')
  presign(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
  ): Promise<PresignedUpload> {
    const parsed = PresignUploadRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.messages.presignAttachment(userId, parsed.data);
  }
}
