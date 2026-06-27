import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createObjectStore,
  type ObjectHead,
  type ObjectStore,
  type PresignedGet,
  type PresignedUpload,
  type S3Config,
  type S3Provider,
} from './object-store';

/**
 * Injectable façade over the active {@link ObjectStore}. Holds the singleton
 * S3 client(s), bootstraps the bucket once on startup (lazily retried on first
 * use if that fails so a transient MinIO/SeaweedFS hiccup doesn't wedge the
 * whole API), and exposes the small surface the media/story features need.
 *
 * All keys are private. Avatars live under `avatars/{userId}/{id}`, story media
 * under `stories/{userId}/{id}`. Downloads go through {@link presignGet} after
 * the caller has done its own authorization check.
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private readonly config: S3Config;
  private store: ObjectStore | null = null;
  private initPromise: Promise<void> | null = null;

  constructor(cfg: ConfigService) {
    this.config = StorageService.readConfig(cfg);
  }

  static readConfig(cfg: ConfigService): S3Config {
    const provider = (cfg.get<string>('S3_PROVIDER') ?? 'minio') as S3Provider;
    const endpoint = cfg.get<string>('S3_ENDPOINT') || undefined;
    const corsRaw =
      cfg.get<string>('S3_CORS_ORIGINS') ||
      cfg.get<string>('CORS_ORIGIN') ||
      '';
    return {
      provider,
      endpoint,
      publicUrl: cfg.get<string>('S3_PUBLIC_URL') || endpoint,
      accessKeyId: cfg.get<string>('S3_ACCESS_KEY_ID') ?? 'pendi-access-key',
      secretAccessKey:
        cfg.get<string>('S3_SECRET_ACCESS_KEY') ?? 'pendi-secret-key',
      bucket: cfg.get<string>('S3_BUCKET') ?? 'pendi',
      region: cfg.get<string>('S3_REGION') ?? 'us-east-1',
      presignTtl: Number(cfg.get<string>('S3_PRESIGN_TTL')) || 3600,
      corsOrigins: corsRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    };
  }

  async onModuleInit(): Promise<void> {
    await this.ensureReady().catch((err) =>
      this.logger.error(
        `S3 storage init failed (${(err as Error).message}); will retry on first use. ` +
          `Provider=${this.config.provider}, bucket=${this.config.bucket}.`,
      ),
    );
  }

  /** Default presigned-GET TTL (seconds). */
  get presignTtl(): number {
    return this.config.presignTtl;
  }

  get bucket(): string {
    return this.config.bucket;
  }

  private async ensureReady(): Promise<ObjectStore> {
    if (this.store) return this.store;
    if (!this.initPromise) {
      const store = createObjectStore(this.config);
      this.initPromise = store
        .initialize()
        .then(() => {
          this.store = store;
          this.logger.log(
            `S3 storage ready (${store.name}, bucket "${this.config.bucket}").`,
          );
        })
        .catch((err) => {
          this.initPromise = null;
          throw err;
        });
    }
    await this.initPromise;
    if (!this.store) throw new Error('S3 storage unavailable');
    return this.store;
  }

  async presignPut(
    key: string,
    contentType: string,
    opts?: { sha256Hex?: string; ttl?: number },
  ): Promise<PresignedUpload> {
    const store = await this.ensureReady();
    return store.presignPut(
      key,
      contentType,
      opts?.ttl ?? this.config.presignTtl,
      {
        sha256Hex: opts?.sha256Hex,
      },
    );
  }

  async presignGet(
    key: string,
    ttl?: number,
    opts?: { cacheControl?: string },
  ): Promise<PresignedGet> {
    const store = await this.ensureReady();
    return store.presignGet(key, ttl ?? this.config.presignTtl, opts);
  }

  async headObject(key: string): Promise<ObjectHead | null> {
    const store = await this.ensureReady();
    return store.headObject(key);
  }

  /**
   * HeadObject with bounded retry for eventually-consistent backends
   * (SeaweedFS). Returns null if the object never materializes in time.
   */
  async headObjectAfterUpload(key: string): Promise<ObjectHead | null> {
    const store = await this.ensureReady();
    const head = await store.headObject(key);
    if (head || !store.requiresFinalizationRetry) return head;
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const retry = await store.headObject(key);
      if (retry) return retry;
    }
    return null;
  }

  async deleteObject(key: string): Promise<void> {
    const store = await this.ensureReady();
    await store.deleteObject(key);
  }

  /** Read an object's full bytes (e.g. to transcode an uploaded library asset). */
  async getObjectBytes(key: string): Promise<Buffer> {
    const store = await this.ensureReady();
    return store.getObjectBytes(key);
  }

  /** Write bytes directly (e.g. the transcoded WebP rendition). */
  async putObjectBytes(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    const store = await this.ensureReady();
    await store.putObjectBytes(key, body, contentType);
  }

  async deleteByPrefix(prefix: string): Promise<void> {
    const store = await this.ensureReady();
    await store.deleteByPrefix(prefix);
  }
}
