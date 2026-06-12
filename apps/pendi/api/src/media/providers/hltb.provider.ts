import { Injectable } from '@nestjs/common';
import { HltbClient, type HltbStats } from '@pendi/hltb';

/**
 * HowLongToBeat — DI shim over @pendi/hltb (shared so any runtime can size
 * game pursuits). Playtime estimates are decorative, never load-bearing:
 * every failure is "no data", and a blocked endpoint latches off for the
 * process lifetime inside the client.
 */
@Injectable()
export class HltbProvider {
  private readonly client = new HltbClient();

  /** Full main/extras/completionist stats, or null when unavailable. */
  stats(title: string): Promise<HltbStats | null> {
    return this.client.stats(title);
  }

  /** Main-story hours for a title, or null when unknown/unavailable. */
  mainHours(title: string): Promise<number | null> {
    return this.client.mainHours(title);
  }
}
