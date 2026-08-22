import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import type { LookupFunction } from 'node:net';
import * as http from 'node:http';
import * as https from 'node:https';
import { URL_RE, resolveVideoEmbed, type MessageEmbed } from '@pendi/types';
import { CacheService } from '../cache/cache.service';

// Re-exported so server importers keep resolving it here; the allowlist itself
// lives in `@pendi/types`, shared with the client renderers so the two cannot
// drift apart.
export { resolveVideoEmbed } from '@pendi/types';

/**
 * URLs in a message become link previews: an OG card plus an `embedUrl` for
 * known video platforms, cached in Valkey with a TTL.
 *
 * The OG fetch is aimed by whoever wrote the message, so it goes through
 * node:http/https with a DNS `lookup` hook that validates the ACTUAL IP each
 * socket connects to. Validating at the SOCKET layer leaves no
 * check-then-resolve gap for DNS rebinding, and it re-applies on every redirect
 * hop — which is why redirects are followed by hand, and bounded.
 */

/** Fixed, trusted hosts — for providers whose OG scrape is unreliable behind a
 *  consent wall or JS. */
const OEMBED_ENDPOINTS: { match: RegExp; endpoint: (u: string) => string }[] = [
  {
    match: /(?:youtube\.com|youtu\.be)\//,
    endpoint: (u) =>
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(u)}`,
  },
  {
    match: /vimeo\.com\//,
    endpoint: (u) =>
      `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(u)}`,
  },
  {
    match: /open\.spotify\.com\//,
    endpoint: (u) =>
      `https://open.spotify.com/oembed?url=${encodeURIComponent(u)}`,
  },
  {
    match: /dailymotion\.com\//,
    endpoint: (u) =>
      `https://www.dailymotion.com/services/oembed?format=json&url=${encodeURIComponent(u)}`,
  },
];

const MAX_URLS = 3;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 5000;

@Injectable()
export class EmbedService {
  private readonly logger = new Logger(EmbedService.name);
  private readonly enabled: boolean;
  private readonly publicHost: string;

  constructor(
    private readonly cache: CacheService,
    config: ConfigService,
  ) {
    this.enabled =
      (config.get<string>('MESSAGE_EMBEDS_ENABLED') ?? 'true') !== 'false';
    let host = 'localhost';
    try {
      host = new URL(
        config.get<string>('PUBLIC_URL') ?? 'http://localhost:5173',
      ).hostname;
    } catch {
      /* keep default */
    }
    this.publicHost = host;
  }

  async resolveFromContent(text: string): Promise<MessageEmbed[]> {
    if (!this.enabled || !text) return [];
    const urls = text.match(URL_RE);
    if (!urls) return [];
    const unique = [...new Set(urls)].slice(0, MAX_URLS);
    const settled = await Promise.allSettled(
      unique.map((u) => this.resolve(u)),
    );
    return settled.flatMap((r) =>
      r.status === 'fulfilled' && r.value ? [r.value] : [],
    );
  }

  /** Cached for an hour, misses included — `''` is the stored "no preview". */
  async resolve(url: string): Promise<MessageEmbed | null> {
    const key = `embed:${url}`;
    try {
      const raw = await this.cache.get(key);
      if (raw != null)
        return raw === '' ? null : (JSON.parse(raw) as MessageEmbed);
    } catch {
      /* cache miss / parse error — fall through */
    }

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    let embed: MessageEmbed | null = null;
    const embedUrl = resolveVideoEmbed(url, this.publicHost);
    if (embedUrl) {
      const meta = await this.fetchOEmbed(url);
      embed = { url, embedUrl, ...(meta ?? {}) };
    } else if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      const html = await this.safeFetchHtml(url);
      if (html) embed = this.parseOg(html, url);
    }

    try {
      await this.cache.set(key, embed ? JSON.stringify(embed) : '', 3600);
    } catch {
      /* best-effort cache */
    }
    return embed;
  }

  /** Plain `fetch` is safe here and nowhere else in this file: the host comes
   *  from the table above, never from the message. */
  private async fetchOEmbed(
    url: string,
  ): Promise<Partial<MessageEmbed> | null> {
    const rule = OEMBED_ENDPOINTS.find((r) => r.match.test(url));
    if (!rule) return null;
    try {
      const res = await fetch(rule.endpoint(url), {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          'user-agent': 'PendiBot/1.0 (+https://pendi.io; link preview)',
        },
      });
      if (!res.ok) return null;
      const j = (await res.json()) as {
        title?: string;
        author_name?: string;
        provider_name?: string;
        thumbnail_url?: string;
      };
      const siteName = j.provider_name
        ? j.author_name
          ? `${j.author_name} · ${j.provider_name}`
          : j.provider_name
        : j.author_name;
      const out: Partial<MessageEmbed> = {};
      if (j.title) out.title = j.title.slice(0, 300);
      if (siteName) out.siteName = siteName.slice(0, 200);
      if (j.thumbnail_url && /^https?:\/\//i.test(j.thumbnail_url)) {
        out.thumbnailUrl = j.thumbnail_url;
      }
      return out;
    } catch {
      return null;
    }
  }

  private safeFetchHtml(url: string): Promise<string | null> {
    return this.fetchHop(url, MAX_REDIRECTS);
  }

  private fetchHop(
    rawUrl: string,
    redirectsLeft: number,
  ): Promise<string | null> {
    return new Promise((resolve) => {
      let url: URL;
      try {
        url = new URL(rawUrl);
      } catch {
        return resolve(null);
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return resolve(null);
      }
      const mod = url.protocol === 'https:' ? https : http;
      let settled = false;
      const done = (v: string | null) => {
        if (!settled) {
          settled = true;
          resolve(v);
        }
      };
      const req = mod.get(
        url,
        {
          lookup: safeLookup,
          headers: {
            'user-agent': 'PendiBot/1.0 (+https://pendi.io; link preview)',
            accept: 'text/html,application/xhtml+xml',
          },
          timeout: FETCH_TIMEOUT_MS,
        },
        (res) => {
          const status = res.statusCode ?? 0;
          const loc = res.headers.location;
          if (status >= 300 && status < 400 && loc && redirectsLeft > 0) {
            res.resume(); // drain
            let next: string;
            try {
              next = new URL(loc, url).href;
            } catch {
              return done(null);
            }
            this.fetchHop(next, redirectsLeft - 1).then(done, () => done(null));
            return;
          }
          if (
            status !== 200 ||
            !(res.headers['content-type'] ?? '').includes('text/html')
          ) {
            res.resume();
            return done(null);
          }
          const chunks: Buffer[] = [];
          let len = 0;
          res.on('data', (c: Buffer) => {
            len += c.length;
            if (len > MAX_HTML_BYTES) {
              req.destroy();
              done(Buffer.concat(chunks).toString('utf8'));
            } else {
              chunks.push(c);
            }
          });
          res.on('end', () => done(Buffer.concat(chunks).toString('utf8')));
          res.on('error', () => done(null));
        },
      );
      req.on('timeout', () => {
        req.destroy();
        done(null);
      });
      req.on('error', (err) => {
        // An address `safeLookup` refused lands here.
        this.logger.debug?.(
          `embed fetch blocked/failed for ${rawUrl}: ${err.message}`,
        );
        done(null);
      });
      req.end();
    });
  }

  private parseOg(html: string, url: string): MessageEmbed | null {
    const meta = (prop: string): string | undefined => {
      const a = new RegExp(
        `<meta[^>]+(?:property|name)=["']${prop}["'][^>]*\\bcontent=["']([^"']*)["']`,
        'i',
      ).exec(html);
      const b = new RegExp(
        `<meta[^>]+\\bcontent=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`,
        'i',
      ).exec(html);
      const v = a?.[1] ?? b?.[1];
      return v ? decodeEntities(v) : undefined;
    };
    const titleTag = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1];
    const title =
      meta('og:title') ?? (titleTag ? decodeEntities(titleTag) : undefined);
    const description = meta('og:description') ?? meta('description');
    const siteName = meta('og:site_name');
    const rawImg = meta('og:image') ?? meta('og:image:url');
    let thumbnailUrl: string | undefined;
    if (rawImg) {
      try {
        const abs = new URL(rawImg, url);
        if (abs.protocol === 'https:' || abs.protocol === 'http:') {
          thumbnailUrl = abs.href;
        }
      } catch {
        /* skip bad image url */
      }
    }
    if (!title && !description && !thumbnailUrl) return null;
    return {
      url,
      ...(title ? { title: title.slice(0, 300) } : {}),
      ...(description ? { description: description.slice(0, 1000) } : {}),
      ...(thumbnailUrl ? { thumbnailUrl } : {}),
      ...(siteName ? { siteName: siteName.slice(0, 200) } : {}),
    };
  }
}

/**
 * Rejects the connection if ANY candidate address is non-public, so a socket
 * only ever reaches an address that was validated as it was being dialled.
 */
const safeLookup: LookupFunction = (hostname, options, callback) => {
  // Normalize the (options, callback) / (callback) overloads.
  const cb = (typeof options === 'function' ? options : callback) as (
    err: NodeJS.ErrnoException | null,
    address?: string | LookupAddress[],
    family?: number,
  ) => void;
  const opts = typeof options === 'function' ? {} : options;
  (dnsLookup as (h: string, o: object, c: typeof cb) => void)(
    hostname,
    opts,
    (err, address, family) => {
      if (err) return cb(err);
      const list: LookupAddress[] = Array.isArray(address)
        ? address
        : [{ address: address as string, family: family as number }];
      for (const a of list) {
        if (!isPublicIp(a.address)) {
          return cb(
            Object.assign(
              new Error(`Blocked non-public address ${a.address}`),
              {
                code: 'EBLOCKED',
              },
            ),
          );
        }
      }
      cb(err, address, family);
    },
  );
};

/** Exported so a test can attack it directly. */
export function isPublicIp(ip: string): boolean {
  let addr = ip.toLowerCase().trim();
  const pct = addr.indexOf('%'); // strip IPv6 zone id
  if (pct >= 0) addr = addr.slice(0, pct);

  if (addr.includes(':')) {
    // IPv4-mapped and -compatible forms tunnel into v4 space, so the embedded
    // address is what has to be judged.
    const v4 =
      /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(addr) ??
      /^::(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(addr);
    if (v4) return isPublicIp(v4[1]);
    const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(addr);
    if (hexMapped) return isPublicIp(hexToV4(hexMapped[1], hexMapped[2]));
    // 6to4 (2002:V4V4::) and NAT64 (64:ff9b::V4) embed one too.
    const sixToFour = /^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4})/.exec(addr);
    if (sixToFour) return isPublicIp(hexToV4(sixToFour[1], sixToFour[2]));
    if (addr.startsWith('64:ff9b:')) {
      const dotted = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(addr);
      if (dotted) return isPublicIp(dotted[1]);
      const hx = /([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(addr);
      return hx ? isPublicIp(hexToV4(hx[1], hx[2])) : false;
    }
    if (addr === '::1' || addr === '::') return false;
    if (
      addr.startsWith('fe80') ||
      addr.startsWith('fc') ||
      addr.startsWith('fd')
    ) {
      return false;
    }
    return true;
  }

  const o = addr.split('.').map(Number);
  if (o.length !== 4 || o.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = o;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 169 && b === 254) return false; // link-local + cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  return true;
}

function hexToV4(hiHex: string, loHex: string): string {
  const hi = parseInt(hiHex, 16);
  const lo = parseInt(loHex, 16);
  return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&apos;/g, "'")
    .trim();
}
