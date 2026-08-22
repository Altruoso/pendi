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
  SaveJournalRequest,
  UpdateJournalRequest,
  type JournalEntry,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { JournalService } from './journal.service';

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

@Controller('journal')
@UseGuards(AuthGuard)
export class JournalController {
  constructor(private readonly journal: JournalService) {}

  /** Inclusive at both ends. */
  @Get()
  byRange(
    @CurrentUserId() userId: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ): Promise<JournalEntry[]> {
    if (!from || !to || !isDate(from) || !isDate(to)) {
      throw new BadRequestException('from/to must be YYYY-MM-DD');
    }
    return this.journal.byRange(userId, from, to);
  }

  /** Replaces the day wholesale, unlike the PATCH below. */
  @Post()
  save(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<JournalEntry> {
    const parsed = SaveJournalRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.journal.save(userId, parsed.data);
  }

  @Get(':date')
  getForDate(
    @CurrentUserId() userId: string,
    @Param('date') date: string,
  ): Promise<JournalEntry | null> {
    if (!isDate(date)) throw new BadRequestException('date must be YYYY-MM-DD');
    return this.journal.getForDate(userId, date);
  }

  /** MERGES, because this is the editor's debounced autosave. */
  @Patch(':date')
  update(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
    @Param('date') date: string,
  ): Promise<JournalEntry> {
    if (!isDate(date)) throw new BadRequestException('date must be YYYY-MM-DD');
    const parsed = UpdateJournalRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.journal.update(userId, date, parsed.data);
  }

  @Delete(':date')
  async remove(
    @CurrentUserId() userId: string,
    @Param('date') date: string,
  ): Promise<{ ok: true }> {
    if (!isDate(date)) throw new BadRequestException('date must be YYYY-MM-DD');
    await this.journal.remove(userId, date);
    return { ok: true };
  }
}
