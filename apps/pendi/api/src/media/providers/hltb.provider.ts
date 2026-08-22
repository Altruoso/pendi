import { Injectable } from '@nestjs/common';
import { HltbClient, type HltbStats } from '@pendi/hltb';

/** A DI shim over `@pendi/hltb`. Playtime estimates are decorative, never
 *  load-bearing: every failure reads as "no data", and a blocked endpoint
 *  latches off for the process lifetime inside the client. */
@Injectable()
export class HltbProvider {
  private readonly client = new HltbClient();

  stats(title: string): Promise<HltbStats | null> {
    return this.client.stats(title);
  }

  /** Hours. Null when unknown as well as when unavailable. */
  mainHours(title: string): Promise<number | null> {
    return this.client.mainHours(title);
  }
}
