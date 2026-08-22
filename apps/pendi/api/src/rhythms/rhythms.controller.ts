import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import {
  CreateRhythmRequest,
  UpdateRhythmRequest,
  type Rhythm,
  type RhythmSuggestionsResponse,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { RhythmsService } from './rhythms.service';

const SuggestBody = z.object({ date: z.iso.date().optional() });
const TickBody = z.object({ day: z.iso.date().optional() });

@Controller('rhythms')
@UseGuards(AuthGuard)
export class RhythmsController {
  constructor(private readonly rhythms: RhythmsService) {}

  @Get()
  list(@CurrentUserId() userId: string): Promise<Rhythm[]> {
    return this.rhythms.list(userId);
  }

  @Post()
  async create(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Rhythm> {
    const parsed = CreateRhythmRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.rhythms.create(userId, parsed.data);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Rhythm> {
    const parsed = UpdateRhythmRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.rhythms.update(userId, id, parsed.data);
  }

  /** Repeatable within a day — every press counts, unlike a metadata patch. */
  @Post(':id/tick')
  async tick(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Rhythm> {
    const parsed = TickBody.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.rhythms.tick(userId, id, parsed.data.day);
  }

  @Delete(':id')
  async remove(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.rhythms.remove(userId, id);
    return { ok: true };
  }

  /** Deterministic staleness ranking, plus seeded amenities and practices. */
  @Post('suggest')
  async suggest(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<RhythmSuggestionsResponse> {
    const parsed = SuggestBody.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.rhythms.suggestions(userId, parsed.data.date);
  }
}
