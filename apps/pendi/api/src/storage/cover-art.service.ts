import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable } from '@nestjs/common';
import {
  COVER_ART_MAX_BYTES,
  COVER_ART_MIME,
  type PresignUploadRequest,
  type PresignedUpload,
} from '@pendi/types';
import { StorageService } from './storage.service';

/** Presigned-GET lifetime for covers (SigV4's 7-day max) — cover objects are
 *  immutable (a replace mints a NEW key), so the SAME signed url is reused
 *  across reads and the browser serves the body from cache. Mirrors the
 *  library `media` pattern. */
const COVER_GET_TTL = 7 * 24 * 60 * 60; // 7d
const COVER_CACHE_CONTROL = 'private, max-age=518400, immutable'; // 6d
/** Re-sign a memoized url once it has under this long left, so a stable url
 *  is always returned without ever handing back a near-expired one. */
const COVER_URL_REFRESH_MS = 2 * 24 * 60 * 60 * 1000; // 2d

const ALLOWED_COVER_MIME: readonly string[] = COVER_ART_MIME;

/**
 * User-managed cover art (pursuits + tracked media) — the shared storage half
 * of both features, mirroring the circle-photo lifecycle: presigned PUT under
 * a per-user prefix (`covers/{userId}/{uuid}`), a finalize HEAD + size
 * re-check, swap-delete of the replaced object, and a memoized long-lived
 * presigned GET at read. The entity side (which row the key lands on, the
 * override semantics) stays in PursuitsService / MediaController; this
 * service never sees a row.
 */
@Injectable()
export class CoverArtService {
  /** Stable presigned-GET urls per cover key (browser-cacheable; re-signed
   *  when stale, dropped on delete). */
  private readonly urlCache = new Map<
    string,
    { url: string; expiresAtMs: number }
  >();

  constructor(private readonly storage: StorageService) {}

  /** Does this key belong to this user's cover prefix? Guards finalize. */
  ownsKey(userId: string, key: string): boolean {
    return key.startsWith(`covers/${userId}/`);
  }

  /** Step 1: validate + mint the presigned PUT. The key is not recorded
   *  anywhere yet — an abandoned upload is swept with the user's prefix. */
  async presign(
    userId: string,
    req: PresignUploadRequest,
  ): Promise<PresignedUpload> {
    const mime = req.contentType.split(';')[0].trim().toLowerCase();
    if (!ALLOWED_COVER_MIME.includes(mime)) {
      throw new BadRequestException(
        'A cover must be a PNG, JPEG, WebP or GIF image',
      );
    }
    if (req.size > COVER_ART_MAX_BYTES) {
      throw new BadRequestException('Image must be 5 MB or smaller');
    }
    const key = `covers/${userId}/${randomUUID()}`;
    const presigned = await this.storage.presignPut(key, mime, {
      sha256Hex: req.sha256,
    });
    return {
      key,
      uploadUrl: presigned.url,
      requiredHeaders: presigned.requiredHeaders,
      expiresAt: presigned.expiresAt,
    };
  }

  /** Step 2: confirm the bytes landed (HEAD + size re-check). The caller then
   *  records the key on its row and discards any replaced key. */
  async finalize(userId: string, key: string): Promise<void> {
    if (!this.ownsKey(userId, key)) {
      throw new BadRequestException('Key does not belong to you');
    }
    const head = await this.storage.headObjectAfterUpload(key);
    if (!head) throw new BadRequestException('Upload not found');
    if (head.size > COVER_ART_MAX_BYTES) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw new BadRequestException('Image must be 5 MB or smaller');
    }
  }

  /** A stable, long-lived, browser-cacheable presigned GET for a cover key.
   *  Undefined when signing fails — the caller falls back to provider art. */
  async resolveUrl(key: string): Promise<string | undefined> {
    const now = Date.now();
    const cached = this.urlCache.get(key);
    if (cached && cached.expiresAtMs - now > COVER_URL_REFRESH_MS) {
      return cached.url;
    }
    try {
      const signed = await this.storage.presignGet(key, COVER_GET_TTL, {
        cacheControl: COVER_CACHE_CONTROL,
      });
      this.urlCache.set(key, {
        url: signed.url,
        expiresAtMs: Date.parse(signed.expiresAt),
      });
      return signed.url;
    } catch {
      return undefined;
    }
  }

  /** Drop a cover object + its memoized url (replace/remove/entity-delete).
   *  Best-effort — a storage hiccup never fails the row mutation. */
  async discard(key: string | undefined): Promise<void> {
    if (!key) return;
    this.urlCache.delete(key);
    await this.storage.deleteObject(key).catch(() => undefined);
  }

  /**
   * The one wire rule: a row with a custom cover serves it AS `imageUrl`
   * (presigned), leaving the stored provider url untouched underneath — every
   * rendering surface keeps working unchanged, and removing the cover simply
   * reveals the provider art again.
   */
  async withCover<T extends { imageKey?: string; imageUrl?: string }>(
    row: T,
  ): Promise<T> {
    if (!row.imageKey) return row;
    const url = await this.resolveUrl(row.imageKey);
    return url ? { ...row, imageUrl: url } : row;
  }

  /** {@link withCover} across a list (covers resolve from the memo, so a
   *  shelf read stays one signature per distinct key). */
  withCovers<T extends { imageKey?: string; imageUrl?: string }>(
    rows: T[],
  ): Promise<T[]> {
    return Promise.all(rows.map((r) => this.withCover(r)));
  }
}
