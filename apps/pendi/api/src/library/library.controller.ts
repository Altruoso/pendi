import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CreateLibraryItemRequest,
  LibraryItemKind,
  LibraryPresignRequest,
  SaveClipToLibraryRequest,
  SaveEmojiToLibraryRequest,
  UpdateTreeStateRequest,
  type EmojiCatalog,
  type LibraryItem,
  type LibraryPresignResponse,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { LibraryService } from './library.service';

@Controller('library')
@UseGuards(AuthGuard)
export class LibraryController {
  constructor(private readonly library: LibraryService) {}

  @Post('presign')
  presign(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
  ): Promise<LibraryPresignResponse> {
    const parsed = LibraryPresignRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.library.presign(userId, parsed.data);
  }

  @Post('items')
  create(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
  ): Promise<LibraryItem> {
    const parsed = CreateLibraryItemRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.library.create(userId, parsed.data);
  }

  @Get('items')
  list(
    @CurrentUserId() userId: string,
    @Query('kind') kind?: string,
  ): Promise<LibraryItem[]> {
    const kinds = kind
      ? kind
          .split(',')
          .map((k) => k.trim())
          .filter(
            (k): k is LibraryItem['kind'] =>
              LibraryItemKind.safeParse(k).success,
          )
      : undefined;
    return this.library.list(userId, kinds);
  }

  @Get('items/:id')
  async getItem(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<LibraryItem> {
    const item = await this.library.get(userId, id);
    if (!item) throw new NotFoundException('Item not found');
    return item;
  }

  @Get('catalog')
  catalog(
    @CurrentUserId() userId: string,
    @Query('userId') ofUserId?: string,
  ): Promise<EmojiCatalog> {
    // Resolving ANOTHER person's catalog is allowed, so a recipient can render
    // the sender's custom emoji. An emoji is not sensitive.
    return this.library.catalog(ofUserId || userId);
  }

  @Post('save-clip')
  saveClip(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
  ): Promise<LibraryItem> {
    const parsed = SaveClipToLibraryRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.library.saveClip(userId, parsed.data);
  }

  @Post('save-emoji')
  saveEmoji(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
  ): Promise<LibraryItem> {
    const parsed = SaveEmojiToLibraryRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.library.saveEmoji(userId, parsed.data);
  }

  /** The state lives on the TREE entity, so every dashboard placement of it
   *  shares one. */
  @Patch('items/:id')
  async updateTreeState(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<LibraryItem> {
    const parsed = UpdateTreeStateRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const item = await this.library.updateTreeState(
      userId,
      id,
      parsed.data.state,
    );
    if (!item) throw new NotFoundException('Tree not found');
    return item;
  }

  @Delete('items/:id')
  async remove(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    await this.library.remove(userId, id);
    return { ok: true };
  }
}
