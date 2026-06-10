import { Injectable, Logger } from '@nestjs/common';

/**
 * HowLongToBeat — playtime estimates so the planner can size game sessions
 * honestly ("Beat Saber session" vs "an 80-hour RPG"). There is no official
 * API; this hits the site's own search endpoint and treats every failure as
 * "no data" (the feature is decorative, never load-bearing).
 */
@Injectable()
export class HltbProvider {
  private readonly logger = new Logger(HltbProvider.name);
  private broken = false; // stop retrying for the process lifetime once it 4xx/5xxes

  /** Main-story hours for a title, or null when unknown/unavailable. */
  async mainHours(title: string): Promise<number | null> {
    if (this.broken) return null;
    try {
      const res = await fetch('https://howlongtobeat.com/api/search', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          referer: 'https://howlongtobeat.com/',
          origin: 'https://howlongtobeat.com',
          'user-agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
        },
        body: JSON.stringify({
          searchType: 'games',
          searchTerms: title.split(/\s+/).filter(Boolean),
          searchPage: 1,
          size: 1,
          searchOptions: {
            games: {
              userId: 0,
              platform: '',
              sortCategory: 'popular',
              rangeCategory: 'main',
              rangeTime: { min: null, max: null },
              gameplay: { perspective: '', flow: '', genre: '' },
              rangeYear: { min: '', max: '' },
              modifier: '',
            },
            users: { sortCategory: 'postcount' },
            lists: { sortCategory: 'follows' },
            filter: '',
            sort: 0,
            randomizer: 0,
          },
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        this.broken = res.status === 403 || res.status === 404;
        return null;
      }
      const body = (await res.json()) as {
        data?: { comp_main?: number }[];
      };
      const seconds = body.data?.[0]?.comp_main;
      if (!seconds || seconds <= 0) return null;
      return Math.round((seconds / 3600) * 2) / 2;
    } catch (err) {
      this.logger.debug(`HLTB lookup failed: ${(err as Error).message}`);
      return null;
    }
  }
}
