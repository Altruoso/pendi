import { Injectable } from '@nestjs/common';
import {
  JournalEntry,
  SaveJournalRequest,
  UpdateJournalRequest,
  journalPreview,
} from '@pendi/types';
import { JournalRepository } from '@pendi/data';

/** Per-day journal entries. The preview snippet is derived here (shared with the
 *  on-device local API) so the digest never re-parses the Markdown. */
@Injectable()
export class JournalService {
  constructor(private readonly journals: JournalRepository) {}

  save(userId: string, req: SaveJournalRequest): Promise<JournalEntry> {
    return this.write(userId, req.date, req.content);
  }

  update(
    userId: string,
    date: string,
    req: UpdateJournalRequest,
  ): Promise<JournalEntry> {
    return this.write(userId, date, req.content);
  }

  getForDate(userId: string, date: string): Promise<JournalEntry | null> {
    return this.journals.getForDate(userId, date);
  }

  byRange(userId: string, from: string, to: string): Promise<JournalEntry[]> {
    return this.journals.byRange(userId, from, to);
  }

  remove(userId: string, date: string): Promise<void> {
    return this.journals.deleteForDate(userId, date);
  }

  private write(
    userId: string,
    date: string,
    content: string,
  ): Promise<JournalEntry> {
    return this.journals.upsertFor(userId, {
      date,
      content,
      preview: journalPreview(content),
      updatedAt: new Date().toISOString(),
    });
  }
}
