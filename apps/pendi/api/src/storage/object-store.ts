import {
  S3Client,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
  CreateBucketCommand,
  PutBucketCorsCommand,
  type BucketLocationConstraint,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { NodeHttpHandler } from '@smithy/node-http-handler';

/**
 * Object storage for ALL user-uploaded media (avatars, story photos/videos).
 * Everything is PRIVATE — objects are never publicly readable; the API mints
 * short-lived presigned GET URLs only after an authorization check. This file
 * mirrors the proven adapter shape from the sibling `syr` project but drops its
 * public-read bucket policy and adds a first-class `aws` provider.
 *
 * Provider matrix:
 *   - aws        → real AWS S3 (no endpoint override; virtual-hosted style).
 *   - minio      → dev default via docker compose; strongly consistent.
 *   - seaweedfs  → self-host alternative; eventually consistent (finalize retries).
 */

export type S3Provider = 'aws' | 'minio' | 'seaweedfs';

export interface S3Config {
  provider: S3Provider;
  /** S3 API endpoint the server talks to. Undefined for real AWS. */
  endpoint?: string;
  /** Browser/native-reachable host used to SIGN presigned URLs. Falls back to endpoint. */
  publicUrl?: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  region: string;
  presignTtl: number;
  corsOrigins: string[];
}

export interface PresignedUpload {
  url: string;
  /** Headers the client MUST send on the PUT for the signature to validate. */
  requiredHeaders: Record<string, string>;
  expiresAt: string;
}

export interface PresignedGet {
  url: string;
  expiresAt: string;
}

export interface ObjectHead {
  size: number;
  sha256?: string;
}

/** AWS SDK wants the SHA-256 checksum base64-encoded; clients send it as hex. */
function hexToBase64(hex: string): string {
  return Buffer.from(hex, 'hex').toString('base64');
}

function isoIn(seconds: number): string {
  return new Date(Date.now() + seconds * 1000).toISOString();
}

// ── Abstract store ──────────────────────────────────────────────────────────

export abstract class ObjectStore {
  abstract readonly name: S3Provider;
  protected abstract get client(): S3Client;
  /** Signs presigned URLs against the browser-reachable host. */
  protected abstract get publicClient(): S3Client;
  abstract initialize(): Promise<void>;
  /** True when HeadObject can lag a successful PUT (eventual consistency). */
  abstract get requiresFinalizationRetry(): boolean;

  constructor(protected readonly config: S3Config) {}

  get bucket(): string {
    return this.config.bucket;
  }

  async presignPut(
    key: string,
    contentType: string,
    expiresIn: number,
    opts?: { sha256Hex?: string },
  ): Promise<PresignedUpload> {
    const checksum = opts?.sha256Hex ? hexToBase64(opts.sha256Hex) : undefined;
    const cmd = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
      ...(checksum ? { ChecksumSHA256: checksum } : {}),
    });
    const url = await getSignedUrl(this.publicClient, cmd, { expiresIn });
    const requiredHeaders: Record<string, string> = {
      'Content-Type': contentType,
    };
    if (checksum) requiredHeaders['x-amz-checksum-sha256'] = checksum;
    return { url, requiredHeaders, expiresAt: isoIn(expiresIn) };
  }

  async presignGet(
    key: string,
    expiresIn: number,
    opts?: { cacheControl?: string },
  ): Promise<PresignedGet> {
    // `response-cache-control` is a signed query param S3 echoes back as the
    // response's Cache-Control header — lets a heavy, immutable object (e.g. a
    // Showcase-widget video) be browser-cached without a re-upload.
    const url = await getSignedUrl(
      this.publicClient,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ...(opts?.cacheControl
          ? { ResponseCacheControl: opts.cacheControl }
          : {}),
      }),
      { expiresIn },
    );
    return { url, expiresAt: isoIn(expiresIn) };
  }

  async headObject(key: string): Promise<ObjectHead | null> {
    try {
      const r = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return {
        size: r.ContentLength ?? 0,
        sha256: r.ChecksumSHA256 ?? undefined,
      };
    } catch (err) {
      if (this.isNotFound(err)) return null;
      throw err;
    }
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }

  /** Read an object's full bytes (server-side transcode of small library assets). */
  async getObjectBytes(key: string): Promise<Buffer> {
    const r = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    if (!r.Body) throw new Error(`Empty object body for ${key}`);
    const bytes = await r.Body.transformToByteArray();
    return Buffer.from(bytes);
  }

  /** Write bytes directly (the transcoded WebP rendition). */
  async putObjectBytes(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  /** Delete every object under a prefix (account deletion / media cleanup). */
  async deleteByPrefix(prefix: string): Promise<void> {
    let token: string | undefined;
    do {
      const out = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ContinuationToken: token,
        }),
      );
      const keys = (out.Contents ?? [])
        .map((o) => o.Key)
        .filter((k): k is string => !!k);
      if (keys.length) {
        await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            Delete: { Objects: keys.map((Key) => ({ Key })) },
          }),
        );
      }
      token = out.IsTruncated ? out.NextContinuationToken : undefined;
    } while (token);
  }

  protected isNotFound(err: unknown): boolean {
    const e = err as {
      name?: string;
      Code?: string;
      $metadata?: { httpStatusCode?: number };
    };
    return (
      e?.$metadata?.httpStatusCode === 404 ||
      e?.name === 'NotFound' ||
      e?.Code === 'NotFound' ||
      e?.name === 'NoSuchKey' ||
      e?.Code === 'NoSuchKey'
    );
  }

  protected async ensureBucket(client: S3Client): Promise<void> {
    const { bucket, region } = this.config;
    try {
      await client.send(new HeadBucketCommand({ Bucket: bucket }));
    } catch (err) {
      const e = err as {
        name?: string;
        Code?: string;
        $metadata?: { httpStatusCode?: number };
      };
      const missing =
        e?.$metadata?.httpStatusCode === 404 ||
        e?.name === 'NotFound' ||
        e?.Code === 'NotFound' ||
        e?.name === 'NoSuchBucket' ||
        e?.Code === 'NoSuchBucket';
      if (!missing) throw err;
      try {
        await client.send(
          new CreateBucketCommand({
            Bucket: bucket,
            CreateBucketConfiguration:
              region !== 'us-east-1'
                ? { LocationConstraint: region as BucketLocationConstraint }
                : undefined,
          }),
        );
      } catch (createErr) {
        const ce = createErr as {
          name?: string;
          Code?: string;
          $metadata?: { httpStatusCode?: number };
        };
        const owned =
          ce?.$metadata?.httpStatusCode === 409 ||
          ce?.name === 'BucketAlreadyOwnedByYou' ||
          ce?.Code === 'BucketAlreadyOwnedByYou';
        if (!owned) throw createErr;
      }
    }
  }

  protected async ensureCors(client: S3Client): Promise<void> {
    await client.send(
      new PutBucketCorsCommand({
        Bucket: this.config.bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              ID: 'pendi-media',
              AllowedOrigins: this.config.corsOrigins,
              AllowedMethods: ['GET', 'PUT', 'HEAD'],
              AllowedHeaders: ['*'],
              ExposeHeaders: [
                'ETag',
                'Content-Length',
                'Content-Range',
                'Accept-Ranges',
              ],
              MaxAgeSeconds: 3600,
            },
          ],
        },
      }),
    );
  }
}

// ── AWS S3 ───────────────────────────────────────────────────────────────────

class AwsStore extends ObjectStore {
  readonly name = 'aws' as const;
  private readonly _client: S3Client;

  constructor(config: S3Config) {
    super(config);
    this._client = new S3Client({
      region: config.region,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      // Only attach a checksum when one is explicitly set. Otherwise the SDK
      // bakes an x-amz-checksum-* header into the SIGNED presigned PUT that the
      // browser's direct upload won't send → SignatureDoesNotMatch.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      // Honor a custom endpoint if one is set (S3-compatible gateways); real
      // AWS leaves it undefined and uses virtual-hosted-style addressing.
      ...(config.endpoint
        ? { endpoint: config.endpoint, forcePathStyle: false }
        : {}),
    });
  }

  protected get client(): S3Client {
    return this._client;
  }
  protected get publicClient(): S3Client {
    return this._client;
  }
  get requiresFinalizationRetry(): boolean {
    return false;
  }

  // Bucket creation + CORS for real AWS are provisioned out-of-band (IaC /
  // console) so the API key can keep least-privilege rights. See docs/S3_SETUP.md.
  async initialize(): Promise<void> {}
}

// ── MinIO (dev default) ───────────────────────────────────────────────────────

class MinioStore extends ObjectStore {
  readonly name = 'minio' as const;
  private readonly _client: S3Client;
  private readonly _publicClient: S3Client;

  constructor(config: S3Config) {
    super(config);
    // MinIO rejects AWS SDK v3's automatic checksum headers (x-amz-checksum-crc32
    // etc.) on several operations — only compute checksums when explicitly set.
    const base = {
      region: config.region,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED' as const,
      responseChecksumValidation: 'WHEN_REQUIRED' as const,
    };
    this._client = new S3Client({ ...base, endpoint: config.endpoint });
    this._publicClient = new S3Client({
      ...base,
      endpoint: config.publicUrl ?? config.endpoint,
    });
  }

  protected get client(): S3Client {
    return this._client;
  }
  protected get publicClient(): S3Client {
    return this._publicClient;
  }
  get requiresFinalizationRetry(): boolean {
    return false;
  }

  async initialize(): Promise<void> {
    // Admin ops via the native MinIO client — AWS SDK v3 checksum headers are
    // rejected here. CORS is configured on the container (MINIO_API_CORS_ALLOW_ORIGIN).
    // No bucket policy: all objects stay private (presigned access only).
    const Minio = await import('minio');
    const endpoint = new URL(this.config.endpoint ?? 'http://localhost:9000');
    const mc = new Minio.Client({
      endPoint: endpoint.hostname,
      port:
        Number(endpoint.port) || (endpoint.protocol === 'https:' ? 443 : 9000),
      useSSL: endpoint.protocol === 'https:',
      accessKey: this.config.accessKeyId,
      secretKey: this.config.secretAccessKey,
    });
    const exists = await mc.bucketExists(this.config.bucket);
    if (!exists) await mc.makeBucket(this.config.bucket, this.config.region);
  }
}

// ── SeaweedFS ─────────────────────────────────────────────────────────────────

class SeaweedFsStore extends ObjectStore {
  readonly name = 'seaweedfs' as const;
  private readonly _client: S3Client;
  private readonly _publicClient: S3Client;

  constructor(config: S3Config) {
    super(config);
    const credentials = {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    };
    // As with AWS/MinIO: don't auto-embed a checksum into signed presigned PUTs.
    const checksum = {
      requestChecksumCalculation: 'WHEN_REQUIRED' as const,
      responseChecksumValidation: 'WHEN_REQUIRED' as const,
    };
    this._client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      credentials,
      forcePathStyle: true,
      ...checksum,
      requestHandler: new NodeHttpHandler({
        connectionTimeout: 5000,
        requestTimeout: 5000,
      }),
    });
    this._publicClient = new S3Client({
      region: config.region,
      endpoint: config.publicUrl ?? config.endpoint,
      credentials,
      forcePathStyle: true,
      ...checksum,
    });
  }

  protected get client(): S3Client {
    return this._client;
  }
  protected get publicClient(): S3Client {
    return this._publicClient;
  }
  get requiresFinalizationRetry(): boolean {
    return true;
  }

  async initialize(): Promise<void> {
    await this.ensureBucket(this._client);
    await this.ensureCors(this._client);
  }
}

export function createObjectStore(config: S3Config): ObjectStore {
  switch (config.provider) {
    case 'aws':
      return new AwsStore(config);
    case 'seaweedfs':
      return new SeaweedFsStore(config);
    case 'minio':
    default:
      return new MinioStore(config);
  }
}
