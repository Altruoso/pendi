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
  LIBRARY_MEDIA_MAX_BYTES,
  LIBRARY_MEDIA_UPLOAD_MIME,
  LIBRARY_TREE_BLOB_MIME,
  LIBRARY_TREE_MAX_BYTES,
  LIBRARY_UPLOAD_MIME,
  libraryMediaExt,
  libraryTreeExt,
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

/** Presigned-GET lifetime for emoji/sticker/gif — short; the client re-mints. */
const LIBRARY_GET_TTL = 60 * 60; // 1h

// Showcase `media` is heavy (up to 25 MB, incl. video) and content-immutable
// per item id, so it is served very differently from the small emoji renditions:
// a long-lived presigned GET (SigV4's 7-day max) carrying a long, `immutable`
// browser Cache-Control, and the SAME signed URL is reused across reads (memoized
// per key) so the browser actually caches the body instead of re-downloading on
// every render/reload. A media swap creates a NEW item id → new key → new url, so
// cache-busting on change is automatic (the old object's cache is simply dropped).
const LIBRARY_MEDIA_GET_TTL = 7 * 24 * 60 * 60; // 7d (presigned-URL lifetime)
const LIBRARY_MEDIA_CACHE_CONTROL = 'private, max-age=518400, immutable'; // 6d
/** Re-sign a memoized media url once it has under this long left, so a stable
 *  url is always returned without ever handing back a near-expired one. */
const LIBRARY_MEDIA_URL_REFRESH_MS = 2 * 24 * 60 * 60 * 1000; // 2d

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
  /** Stable presigned-GET urls for `media` keys, so repeated reads return the
   *  SAME url (browser-cacheable). One entry per item key; re-signed when stale. */
  private readonly mediaUrlCache = new Map<
    string,
    { url: string; expiresAtMs: number }
  >();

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
    // `media` is stored as-is (no transcode), so it presigns straight to its
    // FINAL key — `create` just verifies it. Everything else stages a raw upload
    // under `raw/` that `create` transcodes to WebP.
    if (req.kind === 'media') {
      if (!LIBRARY_MEDIA_UPLOAD_MIME.has(req.contentType)) {
        throw new BadRequestException('Unsupported file type');
      }
      if (req.size > LIBRARY_MEDIA_MAX_BYTES) {
        throw new BadRequestException('File is too large');
      }
      const ext = libraryMediaExt(req.contentType);
      const key = `library/${userId}/media/${randomUUID()}.${ext}`;
      const signed = await this.storage.presignPut(
        key,
        req.contentType,
        req.sha256 ? { sha256Hex: req.sha256 } : undefined,
      );
      return {
        rawKey: key,
        uploadUrl: signed.url,
        requiredHeaders: signed.requiredHeaders,
        expiresAt: signed.expiresAt,
      };
    }

    // `tree` (baked-geometry blob + PNG thumbnail) is also stored as-is, each
    // object presigned straight to its final key. The client presigns twice: once
    // for the blob (octet-stream) and once for the thumbnail (image/png).
    if (req.kind === 'tree') {
      const isThumb = req.contentType === 'image/png';
      if (!isThumb && req.contentType !== LIBRARY_TREE_BLOB_MIME) {
        throw new BadRequestException('Unsupported file type');
      }
      if (req.size > LIBRARY_TREE_MAX_BYTES) {
        throw new BadRequestException('File is too large');
      }
      const ext = libraryTreeExt(req.contentType);
      const key = `library/${userId}/tree/${randomUUID()}.${ext}`;
      const signed = await this.storage.presignPut(
        key,
        req.contentType,
        req.sha256 ? { sha256Hex: req.sha256 } : undefined,
      );
      return {
        rawKey: key,
        uploadUrl: signed.url,
        requiredHeaders: signed.requiredHeaders,
        expiresAt: signed.expiresAt,
      };
    }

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
    if (req.kind === 'media') return this.createMedia(userId, req);
    if (req.kind === 'tree') return this.createTree(userId, req);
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

  /** Finalize a Showcase `media` item: the bytes are ALREADY at their final key
   *  (presigned straight there) and stored as-is — no transcode, no copy, no
   *  round-trip of the 25 MB through the API. We just verify + record the row. */
  private async createMedia(
    userId: string,
    req: CreateLibraryItemRequest,
  ): Promise<LibraryItem> {
    if ((req.scope ?? 'user') !== 'user') {
      throw new BadRequestException('Showcase media is personal');
    }
    if (!req.rawKey.startsWith(`library/${userId}/media/`)) {
      throw new BadRequestException('Invalid upload key');
    }
    const head = await this.storage.headObjectAfterUpload(req.rawKey);
    if (!head) {
      throw new BadRequestException('Upload not found');
    }
    if (head.size > LIBRARY_MEDIA_MAX_BYTES) {
      await this.storage.deleteObject(req.rawKey).catch(() => undefined);
      throw new BadRequestException('File is too large');
    }
    const id = randomUUID();
    const row = await this.library.createItem(id, {
      user: userId,
      scope: 'user',
      kind: 'media',
      keywords: req.keywords ?? [],
      source: 'upload',
      key: req.rawKey,
      // The object was stored with this content-type at PUT; the client echoes
      // it so the row knows image-vs-video without the server decoding bytes.
      mimeType: req.mimeType ?? 'application/octet-stream',
      ...(req.width ? { width: req.width } : {}),
      ...(req.height ? { height: req.height } : {}),
      ...(req.durationMs != null ? { durationMs: req.durationMs } : {}),
      size: head.size,
      createdAt: new Date().toISOString(),
    });
    const item = await this.toWire(row, userId);
    if (!item) throw new ServiceUnavailableException('Could not store media');
    return item;
  }

  /** Finalize a `tree`: the baked-geometry blob and the PNG thumbnail were each
   *  presigned straight to their final keys under `library/{userId}/tree/`. We
   *  verify both, then record the row (key = blob, previewKey = thumb, plus the
   *  re-bakeable recipe). Nothing is decoded server-side. */
  private async createTree(
    userId: string,
    req: CreateLibraryItemRequest,
  ): Promise<LibraryItem> {
    if ((req.scope ?? 'user') !== 'user') {
      throw new BadRequestException('Trees are personal');
    }
    const prefix = `library/${userId}/tree/`;
    if (
      !req.rawKey.startsWith(prefix) ||
      !req.thumbRawKey?.startsWith(prefix)
    ) {
      throw new BadRequestException('Invalid upload key');
    }
    if (!req.treeSpec) {
      throw new BadRequestException('A tree needs its recipe');
    }
    const [blob, thumb] = await Promise.all([
      this.storage.headObjectAfterUpload(req.rawKey),
      this.storage.headObjectAfterUpload(req.thumbRawKey),
    ]);
    if (!blob || !thumb) {
      throw new BadRequestException('Upload not found');
    }
    if (blob.size > LIBRARY_TREE_MAX_BYTES) {
      await this.storage.deleteObject(req.rawKey).catch(() => undefined);
      await this.storage.deleteObject(req.thumbRawKey).catch(() => undefined);
      throw new BadRequestException('Tree is too large');
    }
    const id = randomUUID();
    const row = await this.library.createItem(id, {
      user: userId,
      scope: 'user',
      kind: 'tree',
      keywords: req.keywords ?? [],
      source: 'upload',
      key: req.rawKey,
      previewKey: req.thumbRawKey,
      treeSpec: req.treeSpec,
      mimeType: LIBRARY_TREE_BLOB_MIME,
      size: blob.size,
      createdAt: new Date().toISOString(),
    });
    const item = await this.toWire(row, userId);
    if (!item) throw new ServiceUnavailableException('Could not store tree');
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

  /** Resolve a single visible item by id (the Showcase widget re-resolves its
   *  stored item id to a fresh, cacheable url at render). Null if not visible. */
  async get(userId: string, id: string): Promise<LibraryItem | null> {
    const row = await this.library.byId(id);
    if (!row) return null;
    if (row.user !== userId && row.scope !== 'global') return null;
    return this.toWire(row, userId);
  }

  // ── Cover links (pursuits + tracked media) ─────────────────────────────
  // A custom cover is a LINK to an image `media` item the user owns — their
  // asset, managed from the library page. The link lives on the pursuit /
  // tracked row (`coverItemId`); nothing here ever deletes the item.

  /** The item, iff it can back a cover link: an image `media` upload the
   *  user OWNS (global/klipy items are not theirs to pin). */
  private async coverRow(
    userId: string,
    itemId: string,
  ): Promise<LibraryItemRow | null> {
    const row = await this.library.byId(itemId);
    if (!row || row.user !== userId || row.scope !== 'user') return null;
    if (row.kind !== 'media' || row.source !== 'upload' || !row.key) {
      return null;
    }
    if (!row.mimeType.startsWith('image/')) return null;
    return row;
  }

  /** Can this item be linked as a cover? (Validation for the set endpoint.) */
  async canLinkAsCover(userId: string, itemId: string): Promise<boolean> {
    return (await this.coverRow(userId, itemId)) != null;
  }

  /** The stable, cacheable url for a linked cover item — undefined when the
   *  item is gone / foreign / not an image, so callers fall back gracefully
   *  to provider art instead of serving a broken cover. */
  async coverUrl(userId: string, itemId: string): Promise<string | undefined> {
    const row = await this.coverRow(userId, itemId);
    if (!row?.key) return undefined;
    return this.resolveMediaUrl(row.key);
  }

  /** The one wire rule for covers: a row with a linked cover serves the
   *  item's cacheable url AS `imageUrl` (the stored provider art stays
   *  untouched underneath), so every rendering surface keeps working
   *  unchanged; a dangling link falls back to provider art. */
  async withCover<T extends { coverItemId?: string; imageUrl?: string }>(
    userId: string,
    row: T,
  ): Promise<T> {
    if (!row.coverItemId) return row;
    const url = await this.coverUrl(userId, row.coverItemId);
    return url ? { ...row, imageUrl: url } : row;
  }

  /** {@link withCover} across a list — urls resolve from the per-key memo,
   *  so a shelf read stays one signature per distinct cover. */
  withCovers<T extends { coverItemId?: string; imageUrl?: string }>(
    userId: string,
    rows: T[],
  ): Promise<T[]> {
    return Promise.all(rows.map((r) => this.withCover(userId, r)));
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

  /** Replace a tree's mutable state blob (growth + settings + daily tally). The
   *  client owns the whole merged object, so this stores it wholesale. Owner-guarded
   *  and tree-only — the state lives on the tree entity, shared by every placement. */
  async updateTreeState(
    userId: string,
    id: string,
    state: Record<string, unknown>,
  ): Promise<LibraryItem | null> {
    const row = await this.library.byId(id);
    if (!row || row.user !== userId || row.kind !== 'tree') return null;
    const updated = await this.library.patch(id, userId, { state });
    if (!updated) return null;
    return this.toWire(updated, userId);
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
      this.mediaUrlCache.delete(row.key);
      await this.storage.deleteObject(row.key).catch(() => undefined);
    }
    // A tree also owns its thumbnail object.
    if (row.kind === 'tree' && row.previewKey) {
      this.mediaUrlCache.delete(row.previewKey);
      await this.storage.deleteObject(row.previewKey).catch(() => undefined);
    }
  }

  // ── Wire mapping ─────────────────────────────────────────────────────────────

  private async resolveUrl(row: LibraryItemRow): Promise<string | undefined> {
    if (row.source === 'upload' && row.key) {
      // media + the tree blob are heavy and immutable — long-lived cacheable url.
      if (row.kind === 'media' || row.kind === 'tree') {
        return this.resolveMediaUrl(row.key);
      }
      try {
        return (await this.storage.presignGet(row.key, LIBRARY_GET_TTL)).url;
      } catch {
        return undefined;
      }
    }
    return row.url;
  }

  /** A stable, long-lived, browser-cacheable presigned GET for a `media` key.
   *  Memoized per key so repeated reads hand back the SAME url (the browser then
   *  serves the heavy body from cache instead of re-downloading each render). */
  private async resolveMediaUrl(key: string): Promise<string | undefined> {
    const now = Date.now();
    const cached = this.mediaUrlCache.get(key);
    if (cached && cached.expiresAtMs - now > LIBRARY_MEDIA_URL_REFRESH_MS) {
      return cached.url;
    }
    try {
      const signed = await this.storage.presignGet(key, LIBRARY_MEDIA_GET_TTL, {
        cacheControl: LIBRARY_MEDIA_CACHE_CONTROL,
      });
      this.mediaUrlCache.set(key, {
        url: signed.url,
        expiresAtMs: Date.parse(signed.expiresAt),
      });
      return signed.url;
    } catch {
      return undefined;
    }
  }

  private async toWire(
    row: LibraryItemRow,
    viewerId: string,
  ): Promise<LibraryItem | null> {
    const url = await this.resolveUrl(row);
    if (!url) return null;
    // A tree's thumbnail lives at its own key — mint the same cacheable GET.
    const previewUrl =
      row.kind === 'tree' && row.previewKey
        ? await this.resolveMediaUrl(row.previewKey)
        : row.previewUrl;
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
      previewUrl,
      treeSpec: row.treeSpec,
      state: row.state,
      mp4Url: row.mp4Url,
      blurPreview: row.blurPreview,
      mimeType: row.mimeType,
      width: row.width,
      height: row.height,
      size: row.size,
      durationMs: row.durationMs,
      sourceId: row.sourceId,
      createdAt: row.createdAt,
    });
  }
}
