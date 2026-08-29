# Push Notifications — Setup (Dev, Prod & CI/CD)

Pendi delivers notifications over three independent transports. Each is optional
and gated by server env — a missing one self-disables (the app still works and
the settings page hides what isn't available).

| Transport    | Platform | Client                                 | Server library   | Credentials needed                                                       |
| ------------ | -------- | -------------------------------------- | ---------------- | ------------------------------------------------------------------------ |
| **FCM**      | Android  | spicavi push plugin → FCM token        | `firebase-admin` | `google-services.json` (client) + service account (server)               |
| **APNs**     | iOS      | spicavi push plugin → APNs token       | `apn`            | App ID w/ Push + provisioning profile (client) + `.p8` auth key (server) |
| **Web Push** | Browser  | service worker + `PushManager` (VAPID) | `web-push`       | VAPID keypair (server)                                                   |

One user can register **many devices**; a notification broadcasts to all of
them, honors the per-category toggle in **Settings → Notifications**, excludes
the actor, filters blocks, and prunes dead tokens. Triggers: new messages,
friend requests, circle invites, new stories.

> The native client uses `@spicavi/tauri-plugin-push-notifications` +
> `tauri-plugin-push-notifications`. `registerForPush()` returns an FCM token on
> Android and an APNs token on iOS, sent server-side through `firebase-admin` /
> `apn` respectively.

There are **two distinct credential planes**, don't confuse them:

- **Client build** (the app binary): `google-services.json` (Android), the Apple
  signing cert + provisioning profile with Push capability (iOS). These go into
  the **app build** (locally or in CI).
- **Server send** (the API): the FCM service account, the APNs `.p8` auth key,
  and the VAPID keypair. These are **API env**, never in the app.

---

## 1. Dev setup

### Web Push (no external account — start here)

The only transport needing nothing third-party.

```bash
npx web-push generate-vapid-keys
```

Put the pair in your root `.env`:

```
VAPID_PUBLIC_KEY=...
VAPID_PRIVATE_KEY=...
VAPID_SUBJECT=mailto:hello@pendi.app
```

Restart the API. Enable it from **Settings → Notifications → "Notifications in
this browser"**. The service worker is `apps/pendi/web/static/service-worker.js`
(served at `/service-worker.js`); only the **public** key reaches the client
(`GET /notifications/vapid`). Works on Chrome/Firefox/Edge desktop + Android;
iOS Safari needs the PWA installed (Add to Home Screen — the manifest is wired).

> MinIO (avatar/story media) is unrelated and already runs via `docker compose`
> — see `docs/S3_SETUP.md`.

### Android (FCM)

1. Firebase console → create a project → add an **Android app**, package
   `io.pendi.app`. Download **`google-services.json`**.
2. Drop it at `apps/pendi/native/src-tauri/gen/android/app/google-services.json`.
   It's **gitignored** (provide it per-environment; CI injects it from a secret).
   The Gradle build applies the `google-services` plugin **only when the file is
   present** (`gen/android/app/build.gradle.kts`), so builds without it still
   compile — they just won't get FCM tokens.
3. Server side: Firebase → Project Settings → **Service Accounts** → _Generate
   new private key_. In `.env`:
   ```
   FCM_SERVICE_ACCOUNT_PATH=/absolute/path/firebase-adminsdk.json
   # or inline (raw or base64) — handy for containers:
   # FCM_SERVICE_ACCOUNT_JSON=...
   ```
4. Start the dev build with **`pnpm --filter @pendi/native android:dev`** (not the
   bare `pnpm tauri android dev`). The debug build carries
   `applicationIdSuffix = ".debug"` (`tauri.conf.json` →
   `bundle.android.debugApplicationIdSuffix`, so a dev build can sit beside a Play
   release on one device), making its id `io.pendi.app.debug`. The google-services
   plugin matches the **running** applicationId, so it rejects a `google-services.json`
   that only declares `io.pendi.app` ("No matching client found for package name
   'io.pendi.app.debug'"). `android:dev` first runs
   `scripts/gen-debug-google-services.mjs`, which derives
   `gen/android/app/src/debug/google-services.json` — a `.debug`-packaged copy of your
   supplied file (the plugin reads `src/<buildType>/google-services.json` in preference
   to the app root for that build type) — then launches `tauri android dev`. The clone
   reuses the release app's Firebase App ID, which is fine for receiving FCM in dev. No
   second Firebase app needed; both generated files are gitignored.
   _(Prefer a distinct debug App ID? Register an `io.pendi.app.debug` Android app in the
   same Firebase project and re-download `google-services.json` instead — the generator
   then finds the client already present and is a no-op.)_
5. Grant the notification prompt, sign in. The device registers automatically; send
   yourself a DM from another account. `POST_NOTIFICATIONS` is already declared
   (requested at runtime on Android 13+).

### Apple (APNs)

1. Apple Developer → **Identifiers** → your App ID (`io.pendi.app`) → enable the
   **Push Notifications** capability. Regenerate the provisioning profile.
2. The push entitlement resolves from the build configuration:
   `gen/apple/app_iOS/app_iOS.entitlements` sets
   `aps-environment = $(APS_ENVIRONMENT)`, which `project.yml` defines as
   `development` for debug and `production` for release. CI also asserts it —
   see §3.
3. Apple Developer → **Keys** → create a key with **Apple Push Notifications
   service (APNs)** enabled; note the **Key ID** and your **Team ID**. Choose
   **Sandbox & Production** for the environment so one key serves both gateways
   — that choice is irreversible. Server `.env`:
   ```
   APNS_KEY_PATH=/absolute/path/AuthKey_XXXXXXXXXX.p8
   # or inline, which is what containers want — see §2:
   # APNS_KEY_VAL=<base64 of the .p8>
   APNS_KEY_ID=XXXXXXXXXX
   APNS_TEAM_ID=XXXXXXXXXX
   APNS_BUNDLE_ID=io.pendi.app
   APNS_PRODUCTION=false
   ```
   `APNS_PRODUCTION` picks the **gateway** and must match the build's
   `aps-environment`. A token minted in the other environment comes back as
   `BadDeviceToken`, which prunes the device row — so a mismatch looks exactly
   like "push silently does nothing", forever.
4. Run `pnpm tauri ios dev` on a real device (the simulator can't receive push).

---

## 2. Production setup (Dokploy Compose)

The API runs from `docker-compose.prod.yml`, which already passes every
`FCM_*` / `APNS_*` / `VAPID_*` var through to the container. Set them on the
**Compose service's Environment** (Dokploy), per `.env.prod.example`:

- **Web Push** — paste the same VAPID keypair as dev (or a dedicated prod pair).
  ⚠️ Rotating VAPID keys invalidates **all** existing browser subscriptions.
  ```
  VAPID_PUBLIC_KEY=...   VAPID_PRIVATE_KEY=...   VAPID_SUBJECT=mailto:hello@pendi.app
  ```
- **FCM** — two options:
  - _Inline (simplest for Compose):_ base64 the service-account JSON and set
    `FCM_SERVICE_ACCOUNT_JSON` (the reader decodes raw or base64).
    ```bash
    base64 -i firebase-adminsdk.json   # paste into FCM_SERVICE_ACCOUNT_JSON
    ```
  - _Mounted file:_ add a Docker secret / bind mount and set
    `FCM_SERVICE_ACCOUNT_PATH=/run/secrets/firebase-adminsdk.json`.
- **APNs** — paste the key itself into `APNS_KEY_VAL`:

  ```bash
  base64 -i AuthKey_XXXXXXXXXX.p8 | tr -d '\n'
  ```

  Raw or `\n`-escaped PEM work too. Then `APNS_KEY_ID`, `APNS_TEAM_ID`,
  `APNS_BUNDLE_ID=io.pendi.app`, **`APNS_PRODUCTION=true`** (TestFlight + App
  Store use the production APNs gateway).

  `APNS_KEY_PATH` also still works, but this stack mounts nothing into the API
  container, so a path is only meaningful where you have arranged the file
  yourself. `APNS_KEY_VAL` wins when both are set.

Everything is opt-in: leave a transport's vars empty and that transport stays
off without affecting the others. See `docs/DEPLOY.md` for the broader Dokploy
topology.

---

## 3. CI/CD

Server push secrets live on the **runtime host** (Dokploy env above), **not** in
CI. CI only handles the **app builds** (which embed the client config) — via two
GitHub Actions workflows. All are manual-dispatch or tag-triggered.

### Android — `.github/workflows/android-release.yml`

Builds a signed AAB for the Play Console. Add the FCM client config as a repo
secret so the build embeds it:

```bash
base64 -i apps/pendi/native/src-tauri/gen/android/app/google-services.json
```

→ GitHub repo **Settings → Secrets → Actions** → `ANDROID_GOOGLE_SERVICES_JSON_BASE64`.

The workflow's _"Setup FCM (google-services.json)"_ step decodes it before the
build (skipped if the secret is unset → the AAB still builds, just without push).
Existing secrets it also needs: `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`,
`ANDROID_KEY_BASE64`, `TURBO_TOKEN`; repo vars `TURBO_TEAM`, `PROD_URL`.

### iOS — `.github/workflows/ios-release.yml`

Builds a signed IPA for TestFlight/App Store on a macOS runner. For **push** to
work the App ID must have Push enabled and the **provisioning profile must
include it**; the workflow flips `aps-environment` to `production` for the build.
Repo secrets:

| Secret                              | What                                                    |
| ----------------------------------- | ------------------------------------------------------- |
| `APPLE_CERTIFICATE_BASE64`          | base64 of the Apple **distribution** cert (`.p12`)      |
| `APPLE_CERTIFICATE_PASSWORD`        | the `.p12` password                                     |
| `APPLE_PROVISIONING_PROFILE_BASE64` | base64 of the `.mobileprovision` (App ID **with Push**) |
| `APPLE_TEAM_ID`                     | your Apple Developer Team ID                            |

Optional TestFlight auto-upload (commented in the workflow):
`APP_STORE_CONNECT_API_KEY_ID`, `APP_STORE_CONNECT_API_ISSUER_ID`,
`APP_STORE_CONNECT_API_KEY_BASE64`.

```bash
base64 -i dist-cert.p12                 # → APPLE_CERTIFICATE_BASE64
base64 -i pendi.mobileprovision         # → APPLE_PROVISIONING_PROFILE_BASE64
```

### Server (the API)

No CI step — set the `FCM_*` / `APNS_*` / `VAPID_*` env on the Dokploy Compose
service (§2). If you build the API image in CI, do **not** bake these in; inject
at deploy/run time.

---

## 4. How it fits together

1. Client registers its token after sign-in (native: automatic via the bridge;
   web: opt-in toggle) → `POST /notifications/devices`. Dropped on logout.
2. A domain event calls `NotificationsService.notifyUsers(...)`, which checks each
   recipient's category pref, excludes the actor, filters blocks, fans out to
   every device, and prunes permanently-dead tokens.
3. Tapping a notification deep-links into the app (`/social` — conversations,
   requests and story rings all live there).

## 5. Env reference

| Var                                                                                                            | Plane     | Notes                                                         |
| -------------------------------------------------------------------------------------------------------------- | --------- | ------------------------------------------------------------- |
| `FCM_SERVICE_ACCOUNT_PATH` / `FCM_SERVICE_ACCOUNT_JSON`                                                        | Server    | One or the other. JSON may be raw or base64.                  |
| `APNS_KEY_VAL` _or_ `APNS_KEY_PATH`, plus `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`, `APNS_PRODUCTION`   | Server    | All required to enable APNs; `APNS_PRODUCTION=true` in prod.  |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`                                                       | Server    | Public key is exposed to clients; private key is server-only. |
| `ANDROID_GOOGLE_SERVICES_JSON_BASE64`                                                                          | CI secret | Android client FCM config.                                    |
| `APPLE_CERTIFICATE_BASE64`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_PROVISIONING_PROFILE_BASE64`, `APPLE_TEAM_ID` | CI secret | iOS signing (profile must include Push).                      |

## 6. Troubleshooting

The API logs which transports came up at boot — `Push transports: fcm=on
apns=OFF webpush=on`. An `OFF` transport drops every send for its platform
silently, so check that line before suspecting the client.

- **No Android token / push silently absent** → `google-services.json` missing at
  build time, so the Gradle plugin didn't apply. Confirm the file (dev) or the CI
  secret (release), then rebuild.
- **iOS push works in dev but not TestFlight** → `aps-environment` must be
  `production` for TestFlight/App Store (the CI workflow handles this).
- **`GET /notifications/vapid` returns `null`** → no VAPID env on the API, so the
  web toggle stays hidden. Set the keypair and restart.
- **Tokens accumulate / send failures** → expected; permanently-failed tokens
  (unregistered / 410 / bad-token) are pruned automatically on the next send.
