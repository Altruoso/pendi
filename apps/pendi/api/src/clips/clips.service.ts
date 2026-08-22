import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import type {
  ClipCategoriesResponse,
  ClipFeedMode,
  ClipFeedResponse,
  ClipKind,
  ClipTrackRequest,
} from '@pendi/types';
import { KlipyProvider, type AdProfile } from './providers/klipy.provider';

/**
 * The server-proxied gif/sticker/meme picker. This service owns the per-user
 * identity handed upstream — stable and derived, so recents and ad
 * frequency-capping persist without the raw internal id ever leaving Pendi.
 *
 * Availability is reported IN each response rather than through a capability
 * call, so a deployment with no key degrades to a teach panel instead of
 * erroring.
 */
@Injectable()
export class ClipsService {
  /** Upstream injects 2 ads per page at fixed slots whatever the size, so the
   *  page size IS the ad density. */
  private static readonly PER_PAGE = 12;

  private readonly logger = new Logger(ClipsService.name);
  private readonly salt: string;
  private readonly mediaHosts: string[];

  constructor(
    private readonly klipy: KlipyProvider,
    config: ConfigService,
  ) {
    // trim + `||`, never `??`: prod compose forwards these optional vars as
    // `${VAR:-}`, an empty string, which `??` would not replace. An empty
    // KLIPY_MEDIA_HOSTS empties the allowlist and rejects every attachment url.
    const salt = config.get<string>('KLIPY_CUSTOMER_SALT')?.trim();
    this.salt = salt || 'pendi-klipy';
    if (this.klipy.available && !salt) {
      this.logger.warn(
        'KLIPY_CUSTOMER_SALT is unset — using a public default salt. Set a random value so the per-user Klipy id/ad-id cannot be precomputed from a userId.',
      );
    }
    this.mediaHosts = (
      config.get<string>('KLIPY_MEDIA_HOSTS')?.trim() || 'static.klipy.com'
    )
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
  }

  get available(): boolean {
    return this.klipy.available;
  }

  async feed(
    userId: string,
    opts: { kind: ClipKind; mode: ClipFeedMode; q?: string; page: number },
    ad: AdProfile,
  ): Promise<ClipFeedResponse> {
    const page = Math.min(Math.max(1, Math.floor(opts.page) || 1), 100);
    if (!this.klipy.available) {
      return { entries: [], page, hasNext: false, available: false };
    }
    const aliveKinds = await this.klipy.aliveKinds(this.customerId(userId));
    const raw = await this.klipy.feed({
      kind: opts.kind,
      mode: opts.mode,
      q: opts.q,
      page,
      perPage: ClipsService.PER_PAGE,
      customerId: this.customerId(userId),
      ad: { ...ad, ifa: ad.ifa ?? this.advertisingId(userId) },
    });
    if (!raw) {
      // Still `available`: a transient upstream failure must show "try again",
      // not the missing-key teach panel.
      return { entries: [], page, hasNext: false, available: true, aliveKinds };
    }
    return {
      entries: raw.entries,
      page,
      hasNext: raw.hasNext,
      ...(raw.gridMinWidth ? { gridMinWidth: raw.gridMinWidth } : {}),
      ...(raw.adMaxResizePercent != null
        ? { adMaxResizePercent: raw.adMaxResizePercent }
        : {}),
      available: true,
      aliveKinds,
    };
  }

  async categories(
    userId: string,
    kind: ClipKind,
  ): Promise<ClipCategoriesResponse> {
    if (!this.klipy.available) return { categories: [], available: false };
    const categories =
      (await this.klipy.categories(kind, this.customerId(userId))) ?? [];
    return { categories, available: true };
  }

  async track(userId: string, req: ClipTrackRequest): Promise<void> {
    await this.klipy.track(
      req.kind,
      req.slug,
      req.action,
      this.customerId(userId),
      req.reason,
    );
  }

  async removeRecent(
    userId: string,
    kind: ClipKind,
    slug: string,
  ): Promise<void> {
    await this.klipy.removeRecent(kind, slug, this.customerId(userId));
  }

  /**
   * The messages layer's guard against a client smuggling an arbitrary URL in
   * under the provider's source tag.
   */
  isAllowedMediaUrl(url: string): boolean {
    try {
      const u = new URL(url);
      // https only: a cleartext CDN url is MITM-substitutable on render.
      if (u.protocol !== 'https:') return false;
      const host = u.hostname.toLowerCase();
      return this.mediaHosts.some((h) => host === h || host.endsWith(`.${h}`));
    } catch {
      return false;
    }
  }

  // The two ids below are salted hashes precisely so the raw internal id never
  // reaches the provider, and so neither can be precomputed from a userId.

  private customerId(userId: string): string {
    return this.uuidFrom(`${userId}:${this.salt}:customer`);
  }

  private advertisingId(userId: string): string {
    return this.uuidFrom(`${userId}:${this.salt}:ifa`);
  }

  private uuidFrom(seed: string): string {
    const h = createHash('sha256').update(seed).digest('hex');
    return [
      h.slice(0, 8),
      h.slice(8, 12),
      h.slice(12, 16),
      h.slice(16, 20),
      h.slice(20, 32),
    ].join('-');
  }
}
