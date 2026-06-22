import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import {
  LibraryRepository,
  UserRepository,
  type LibraryItemRow,
} from '@pendi/data';
import {
  LIBRARY_MAX_BYTES,
  LIBRARY_UPLOAD_MIME,
  type CreateLibraryItemRequest,
  type EmojiCatalog,
  type EmojiCatalogEntry,
  type LibraryItem,
  type LibraryItemKind,
  type LibraryPresignRequest,
  type LibraryPresignResponse,
  type SaveClipToLibraryRequest,
  type SaveEmojiToLibraryRequest,
} from '@pendi/types';
import { StorageService } from '../storage/storage.service';
import { ClipsService } from '../clips/clips.service';
import { WEBP_BOX, toWebp, type TranscodeResult } from './image';

/** Strip undefined keys so the schemaless row / wire never carries nulls. */
function clean<T>(obj: Record<string, unknown>): T {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined),
  ) as T;
}

/** Presigned-GET lifetime for library media — short; the client re-mints. */
const LIBRARY_GET_TTL = 60 * 60; // 1h

/**
 * The personal (+ admin-curated `global`) media library: custom emoji, stickers,
 * and saved gifs. Uploaded assets are transcoded to WebP server-side (the one
 * thing syr/syren never did); saved Klipy gifs keep their CDN url. Mirrors the
 * StoriesService upload lifecycle (presign → finalize) with a transcode step
 * folded into finalize. Global writes are gated by the SAME admin signal as the
 * admin console (the ADMIN_EMAILS allowlist) since Pendi has no per-user role;
 * reads merge global for everyone.
 */
@Injectable()
export class LibraryService {
  private readonly adminEmails: ReadonlySet<string>;

  constructor(
    private readonly library: LibraryRepository,
    private readonly storage: StorageService,
    private readonly users: UserRepository,
    config: ConfigService,
    @Optional() private readonly clips?: ClipsService,
  ) {
    // Mirror apps/admin AdminGuard: a comma-separated email allowlist, lowercased.
    // Empty = no admins, so global items can't be created (safe default).
    this.adminEmails = new Set(
      (config.get<string>('ADMIN_EMAILS') ?? '')
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    );
  }

  private async isAdmin(userId: string): Promise<boolean> {
    if (this.adminEmails.size === 0) return false;
    const email = (await this.users.publicById(userId))?.email?.toLowerCase();
    return !!email && this.adminEmails.has(email);
  }

  // ── Upload lifecycle ─────────────────────────────────────────────────────────

  async presign(
    userId: string,
    req: LibraryPresignRequest,
  ): Promise<LibraryPresignResponse> {
    if (!LIBRARY_UPLOAD_MIME.has(req.contentType)) {
      throw new BadRequestException('Unsupported file type');
    }
    if (req.size > LIBRARY_MAX_BYTES) {
      throw new BadRequestException('File is too large');
    }
    const rawKey = `library/${userId}/raw/${randomUUID()}`;
    const signed = await this.storage.presignPut(
      rawKey,
      req.contentType,
      req.sha256 ? { sha256Hex: req.sha256 } : undefined,
    );
    return {
      rawKey,
      uploadUrl: signed.url,
      requiredHeaders: signed.requiredHeaders,
      expiresAt: signed.expiresAt,
    };
  }

  /** Finalize an uploaded asset: transcode to WebP, persist, return the item. */
  async create(
    userId: string,
    req: CreateLibraryItemRequest,
  ): Promise<LibraryItem> {
    if (!req.rawKey.startsWith(`library/${userId}/raw/`)) {
      throw new BadRequestException('Invalid upload key');
    }
    const scope = req.scope ?? 'user';
    if (scope === 'global' && !(await this.isAdmin(userId))) {
      throw new ForbiddenException('Only an admin can publish global items');
    }
    if (req.kind !== 'gif' && req.shortcode) {
      const existing = await this.library.findByShortcode(
        userId,
        req.shortcode,
      );
      if (existing) {
        throw new BadRequestException('That shortcode is already taken');
      }
    }

    const head = await this.storage.headObjectAfterUpload(req.rawKey);
    if (!head) {
      throw new BadRequestException('Upload not found');
    }
    if (head.size > LIBRARY_MAX_BYTES) {
      await this.storage.deleteObject(req.rawKey).catch(() => undefined);
      throw new BadRequestException('File is too large');
    }

    const raw = await this.storage.getObjectBytes(req.rawKey);
    const box = req.kind === 'gif' ? WEBP_BOX.gif : WEBP_BOX.emoji;
    let transcoded: TranscodeResult;
    try {
      transcoded = await toWebp(raw, box);
    } catch {
      await this.storage.deleteObject(req.rawKey).catch(() => undefined);
      throw new BadRequestException('That file could not be processed');
    }

    const id = randomUUID();
    const finalKey = `library/${scope === 'global' ? 'global' : userId}/${id}.webp`;
    await this.storage.putObjectBytes(finalKey, transcoded.webp, 'image/webp');
    await this.storage.deleteObject(req.rawKey).catch(() => undefined);

    const row = await this.library.createItem(id, {
      user: userId,
      scope,
      kind: req.kind,
      ...(req.shortcode ? { shortcode: req.shortcode } : {}),
      keywords: req.keywords ?? [],
      source: 'upload',
      key: finalKey,
      mimeType: 'image/webp',
      width: transcoded.width,
      height: transcoded.height,
      size: transcoded.webp.length,
      createdAt: new Date().toISOString(),
    });
    const item = await this.toWire(row, userId);
    if (!item) throw new ServiceUnavailableException('Could not store item');
    return item;
  }

  /** Save a Klipy pick into the library as a reusable gif (no transcode). */
  async saveClip(
    userId: string,
    req: SaveClipToLibraryRequest,
  ): Promise<LibraryItem> {
    const scope = req.scope ?? 'user';
    if (scope === 'global' && !(await this.isAdmin(userId))) {
      throw new ForbiddenException('Only an admin can publish global items');
    }
    const ok = (u?: string): boolean =>
      !u || !!this.clips?.isAllowedMediaUrl(u);
    if (!ok(req.url) || !ok(req.previewUrl) || !ok(req.mp4Url)) {
      throw new BadRequestException('Unrecognized media url');
    }
    const id = randomUUID();
    const row = await this.library.createItem(id, {
      user: userId,
      scope,
      kind: 'gif',
      keywords: req.keywords ?? [],
      source: 'klipy',
      url: req.url,
      ...(req.previewUrl ? { previewUrl: req.previewUrl } : {}),
      ...(req.mp4Url ? { mp4Url: req.mp4Url } : {}),
      ...(req.blurPreview ? { blurPreview: req.blurPreview } : {}),
      ...(req.width ? { width: req.width } : {}),
      ...(req.height ? { height: req.height } : {}),
      ...(req.sourceId ? { sourceId: req.sourceId } : {}),
      mimeType: 'image/webp',
      createdAt: new Date().toISOString(),
    });
    const item = await this.toWire(row, userId);
    if (!item) throw new ServiceUnavailableException('Could not save gif');
    return item;
  }

  /** Quick-add another user's custom emoji/sticker into the viewer's library by
   *  copying their (already-WebP) asset. `kind` is the viewer's choice. */
  async saveEmoji(
    userId: string,
    req: SaveEmojiToLibraryRequest,
  ): Promise<LibraryItem> {
    const src = await this.library.findByShortcode(
      req.fromUserId,
      req.shortcode,
    );
    if (!src || src.source !== 'upload' || !src.key) {
      throw new BadRequestException('That emoji is unavailable');
    }
    const existing = await this.library.findByShortcode(userId, req.shortcode);
    if (existing) {
      throw new BadRequestException(
        `:${req.shortcode}: is already in your library`,
      );
    }
    const bytes = await this.storage.getObjectBytes(src.key);
    const id = randomUUID();
    const key = `library/${userId}/${id}.webp`;
    await this.storage.putObjectBytes(key, bytes, 'image/webp');
    const row = await this.library.createItem(id, {
      user: userId,
      scope: 'user',
      kind: req.kind,
      shortcode: req.shortcode,
      keywords: src.keywords ?? [],
      source: 'upload',
      key,
      mimeType: 'image/webp',
      ...(src.width ? { width: src.width } : {}),
      ...(src.height ? { height: src.height } : {}),
      size: bytes.length,
      createdAt: new Date().toISOString(),
    });
    const item = await this.toWire(row, userId);
    if (!item) throw new ServiceUnavailableException('Could not save emoji');
    return item;
  }

  // ── Reads ──────────────────────────────────────────────────────────────────

  async list(
    userId: string,
    kinds?: LibraryItemKind[],
  ): Promise<LibraryItem[]> {
    const rows = kinds?.length
      ? await this.library.listByKinds(userId, kinds)
      : await this.library.listForUser(userId);
    const out = await Promise.all(rows.map((r) => this.toWire(r, userId)));
    return out.filter((x): x is LibraryItem => !!x);
  }

  /** The lightweight emoji+sticker catalog the composer + renderer consume. */
  async catalog(userId: string): Promise<EmojiCatalog> {
    const rows = await this.library.listByKinds(userId, ['emoji', 'sticker']);
    const out: EmojiCatalogEntry[] = [];
    for (const r of rows) {
      if (!r.shortcode) continue;
      const url = await this.resolveUrl(r);
      if (!url) continue;
      out.push(
        clean<EmojiCatalogEntry>({
          shortcode: r.shortcode,
          url,
          isSticker: r.kind === 'sticker',
          keywords: r.keywords ?? [],
          width: r.width,
          height: r.height,
        }),
      );
    }
    return out;
  }

  async remove(userId: string, id: string): Promise<void> {
    const row = await this.library.byId(id);
    if (!row) return;
    const canDelete =
      row.user === userId ||
      (row.scope === 'global' && (await this.isAdmin(userId)));
    if (!canDelete) throw new ForbiddenException('Not your item');
    await this.library.removeById(id);
    if (row.source === 'upload' && row.key) {
      await this.storage.deleteObject(row.key).catch(() => undefined);
    }
  }

  // ── Wire mapping ─────────────────────────────────────────────────────────────

  private async resolveUrl(row: LibraryItemRow): Promise<string | undefined> {
    if (row.source === 'upload' && row.key) {
      try {
        return (await this.storage.presignGet(row.key, LIBRARY_GET_TTL)).url;
      } catch {
        return undefined;
      }
    }
    return row.url;
  }

  private async toWire(
    row: LibraryItemRow,
    viewerId: string,
  ): Promise<LibraryItem | null> {
    const url = await this.resolveUrl(row);
    if (!url) return null;
    return clean<LibraryItem>({
      id: row.id,
      kind: row.kind,
      scope: row.scope,
      owned: row.user === viewerId,
      shortcode: row.shortcode,
      keywords: row.keywords ?? [],
      source: row.source,
      key: row.source === 'upload' ? row.key : undefined,
      url,
      previewUrl: row.previewUrl,
      mp4Url: row.mp4Url,
      blurPreview: row.blurPreview,
      mimeType: row.mimeType,
      width: row.width,
      height: row.height,
      size: row.size,
      sourceId: row.sourceId,
      createdAt: row.createdAt,
    });
  }
}
