import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import Parser from 'rss-parser';
import sanitizeHtml from 'sanitize-html';
import type { Feed, FeedItem, FeedSubscription } from '@pendi/types';
import { StoreService } from '../store/store.service';

type RawItem = {
  guid?: string;
  id?: string;
  link?: string;
  title?: string;
  isoDate?: string;
  pubDate?: string;
  summary?: string;
  contentSnippet?: string;
  content?: string;
  'content:encoded'?: string;
  enclosure?: { url?: string; type?: string };
};

const SANITIZE: sanitizeHtml.IOptions = {
  allowedTags: [
    'p', 'br', 'b', 'i', 'em', 'strong', 'a', 'ul', 'ol', 'li',
    'blockquote', 'code', 'pre', 'h2', 'h3', 'h4', 'img', 'figure', 'figcaption',
  ],
  allowedAttributes: { a: ['href'], img: ['src', 'alt'] },
  allowedSchemes: ['http', 'https'],
};

/**
 * RSS/Atom plumbing for the in-app reader and the per-title media feeds
 * (Steam app news, RoyalRoad fictions, Webtoon titles, anything with a feed).
 * Feeds are global + deduped by URL; subscriptions are per-user; items are
 * sanitized at ingest so the reader can render them in-app safely.
 */
@Injectable()
export class FeedsService {
  private readonly logger = new Logger(FeedsService.name);
  private readonly parser = new Parser({
    timeout: 15000,
    headers: { 'user-agent': 'Pendi/0.1 (+https://pendi.app) feed-reader' },
  });

  constructor(private readonly store: StoreService) {}

  /** Validate + fetch a feed URL, register it, subscribe the user, ingest items. */
  async subscribeByUrl(userId: string, url: string): Promise<FeedSubscription> {
    let parsed: Parser.Output<RawItem>;
    try {
      parsed = (await this.parser.parseURL(url)) as Parser.Output<RawItem>;
    } catch (err) {
      throw new BadRequestException(
        `That doesn't look like a working RSS/Atom feed (${(err as Error).message}).`,
      );
    }
    const feed = await this.store.upsertFeed({
      url,
      title: parsed.title?.trim() || new URL(url).hostname,
      siteUrl: parsed.link || undefined,
      imageUrl: parsed.image?.url || undefined,
    });
    await this.store.subscribeFeed(userId, feed.id);
    await this.ingest(feed, parsed.items ?? []);
    return { feed, addedAt: new Date().toISOString() };
  }

  /** Poll one feed: fetch, parse, insert new items, update bookkeeping. */
  async poll(feed: Feed): Promise<number> {
    try {
      const parsed = (await this.parser.parseURL(
        feed.url,
      )) as Parser.Output<RawItem>;
      const added = await this.ingest(feed, parsed.items ?? []);
      await this.store.updateFeed(feed.id, {
        title: parsed.title?.trim() || feed.title,
        lastPolledAt: new Date().toISOString(),
        lastError: undefined,
      });
      return added;
    } catch (err) {
      await this.store.updateFeed(feed.id, {
        lastPolledAt: new Date().toISOString(),
        lastError: (err as Error).message.slice(0, 200),
      });
      return 0;
    }
  }

  private async ingest(feed: Feed, raw: RawItem[]): Promise<number> {
    const items: Omit<FeedItem, 'feedId' | 'feedTitle' | 'read'>[] = raw
      .slice(0, 100)
      .map((r) => {
        const guid = (r.guid || r.id || r.link || r.title || '').trim();
        if (!guid) return null;
        const html = r['content:encoded'] || r.content || '';
        const summarySrc = r.summary || r.contentSnippet || '';
        return {
          guid,
          title: (r.title || '(untitled)').trim().slice(0, 300),
          link: r.link,
          summary: sanitizeHtml(summarySrc, SANITIZE).slice(0, 2000),
          content: html ? sanitizeHtml(html, SANITIZE).slice(0, 50_000) : undefined,
          imageUrl: r.enclosure?.type?.startsWith('image/')
            ? r.enclosure.url
            : undefined,
          publishedAt: this.toIso(r.isoDate || r.pubDate),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    const added = await this.store.insertFeedItems(feed.id, items);
    if (added > 0) this.logger.debug(`${feed.title}: ${added} new item(s)`);
    return added;
  }

  private toIso(s?: string): string | undefined {
    if (!s) return undefined;
    const t = Date.parse(s);
    return Number.isNaN(t) ? undefined : new Date(t).toISOString();
  }
}
