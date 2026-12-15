# S3 / Object Storage Setup

Pendi stores **all user-uploaded media** — profile avatars, story photos/videos, chat
attachments, and library items (custom emoji/stickers) — in S3-compatible object
storage. Two rules shape the whole design:

1. **Everything is private.** There is no public bucket and no public-read policy.
   Clients upload **directly to S3** with a short-lived presigned `PUT` URL, and
   download via a short-lived presigned `GET` URL that the API mints **only after an
   authorization check** (you can only fetch an avatar/story you're allowed to see).
2. **The same code targets three backends** via `S3_PROVIDER`:
   - `minio` — local dev (brought up by `docker compose`).
   - `aws` — real AWS S3 in production.
   - `seaweedfs` — a self-hosted S3-compatible alternative.

The implementation lives in `apps/pendi/api/src/storage/` (`StorageService` +
`object-store.ts` adapters). Keys are namespaced by user, one prefix per media type:
`avatars/{userId}/…`, `stories/{userId}/…`, `messages/{userId}/…` (chat attachments),
and `library/{userId}/…` (custom emoji/stickers). **Any new media type adds a new
prefix — the prod IAM policy below must cover it, or its uploads 403** (see step 3).

---

## Dev — MinIO (default, zero config)

`docker compose up` starts a `minio` service (the `pgsty/minio` community build of
MinIO, since upstream no longer publishes images; pinned by digest in
`docker-compose.yml`):

- S3 API: `http://localhost:9000`
- Console: `http://localhost:9001` (login with `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`)
- Data persists under `./db/minio`.

On API startup the bucket (`S3_BUCKET`, default `pendi`) is created automatically.
**CORS** is handled by MinIO's `MINIO_API_CORS_ALLOW_ORIGIN` env var (community MinIO
does not support per-bucket CORS rules), wired in `docker-compose.yml` to
`S3_CORS_ORIGINS` (falling back to the web/admin/Tauri origins).

Inside compose the API talks to MinIO at `http://minio:9000` (`S3_ENDPOINT` is
overridden in the compose file), while `S3_PUBLIC_URL=http://localhost:9000` is what
presigned URLs are signed against — it must be reachable by the browser. Nothing else
to configure; the defaults in `.env.example` line up with the `minio` service.

Verify:

```bash
docker compose up
# Upload an avatar in the app, then in the MinIO console confirm an object exists
# under  pendi/avatars/<userId>/...  and that GET /profile/avatar returns a working URL.
```

---

## Production — real AWS S3

1. **Create a private bucket** (e.g. `pendi-media`) in your region. Keep **Block Public
   Access ON** and **ACLs disabled** (Bucket owner enforced). No public policy is needed
   — presigned URLs work against a fully private bucket.

2. **Set env** (see `.env.prod.example`): `S3_PROVIDER=aws`, `S3_BUCKET`, `S3_REGION`,
   `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`. **Leave `S3_ENDPOINT` and `S3_PUBLIC_URL`
   empty** — the client uses the regional AWS endpoint and virtual-hosted-style URLs.

3. **IAM policy** for the API's access key. Object actions are granted on the **whole
   bucket** (`/*`) so every media prefix — `avatars/`, `stories/`, `messages/`,
   `library/`, `circles/`, and any added later — works without revisiting this policy. The bucket
   is fully private (Block Public Access ON, step 1) and the API is the only writer, so
   a bucket-wide object grant is still least-privilege at the account level:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Sid": "PendiMediaObjects",
         "Effect": "Allow",
         "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
         "Resource": "arn:aws:s3:::pendi-media/*"
       },
       {
         "Sid": "PendiMediaList",
         "Effect": "Allow",
         "Action": ["s3:ListBucket"],
         "Resource": "arn:aws:s3:::pendi-media",
         "Condition": {
           "StringLike": {
             "s3:prefix": [
               "avatars/*",
               "stories/*",
               "messages/*",
               "library/*",
               "circles/*"
             ]
           }
         }
       }
     ]
   }
   ```

   > **Why bucket-wide.** A presigned PUT is authorized by _this_ access key, so any
   > prefix the policy omits returns **403 AccessDenied** on upload — not a 4xx from the
   > API. The earlier per-prefix form (`avatars/*` + `stories/*` only) silently broke
   > chat-attachment and sticker uploads once those prefixes were added. If you must
   > pin per-prefix instead, list all five object prefixes above. Dev MinIO uses the
   > root user (full access), so this class of gap only shows on real AWS.

   `ListBucket` is needed for prefix cleanup on account deletion **and circle deletion**
   (the API lists then deletes the `circles/{id}/` photos), so its `s3:prefix` allowlist
   must include every object prefix above — a missing `circles/*` there silently skips
   icon cleanup on real AWS. The API never
   creates the bucket or sets CORS in `aws` mode (so it needs no `CreateBucket`/
   `PutBucketCors` rights) — do those once, by hand, in step 1 and 4.

4. **Bucket CORS** — required so the browser and the Tauri webview can `PUT`/`GET`
   directly. In the bucket's _Permissions → CORS_ set:

   ```json
   [
     {
       "AllowedOrigins": [
         "https://app.pendi.io",
         "tauri://localhost",
         "http://tauri.localhost"
       ],
       "AllowedMethods": ["GET", "PUT", "HEAD"],
       "AllowedHeaders": ["*"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

   List every origin that uploads/views media (production web origin, admin if used,
   and the Tauri origins for the native app). Native requests via `tauri-plugin-http`
   carry no `Origin` header and bypass CORS, but the iOS/macOS webview `fetch` may send
   one — including the Tauri origins is safe.

> Presigned uploads pin `Content-Type` (and an optional SHA-256 checksum) in the
> signature, so the client must send exactly the `requiredHeaders` returned by the
> presign call. Object **size** is enforced server-side at finalize via `HeadObject`.

---

## Self-hosted — SeaweedFS

Set `S3_PROVIDER=seaweedfs`, `S3_ENDPOINT` (the SeaweedFS S3 gateway), `S3_PUBLIC_URL`
(browser-reachable host), and the access keys. The API creates the bucket and applies
CORS via the S3 API on startup. SeaweedFS is eventually consistent, so the finalize
step retries `HeadObject` a few times before giving up (handled automatically).

---

## Environment reference

| Var                    | Required        | Notes                                                                      |
| ---------------------- | --------------- | -------------------------------------------------------------------------- |
| `S3_PROVIDER`          | yes             | `minio` (dev) \| `aws` \| `seaweedfs`                                      |
| `S3_ENDPOINT`          | minio/seaweedfs | S3 API the **server** talks to. Empty for AWS.                             |
| `S3_PUBLIC_URL`        | minio/seaweedfs | Host presigned URLs are signed against (browser-reachable). Empty for AWS. |
| `S3_ACCESS_KEY_ID`     | yes             | API credential.                                                            |
| `S3_SECRET_ACCESS_KEY` | yes             | API credential.                                                            |
| `S3_BUCKET`            | yes             | Bucket name.                                                               |
| `S3_REGION`            | yes             | `us-east-1` for MinIO/SeaweedFS.                                           |
| `S3_PRESIGN_TTL`       | no              | Presigned URL lifetime in seconds (default `3600`).                        |
| `S3_CORS_ORIGINS`      | no              | Comma-separated. Empty = fall back to `CORS_ORIGIN`.                       |
