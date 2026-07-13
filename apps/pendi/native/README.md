# Pendi Native (Tauri)

The Pendi desktop + mobile app: a SvelteKit frontend (shared UI from the
`@pendi/*` workspace packages) wrapped in a Tauri v2 shell (Rust). Targets
desktop (macOS / Windows / Linux) and mobile (Android / iOS).

`pnpm tauri` here is a wrapper (`scripts/tauri.sh`) around the Tauri CLI that
bakes the right `PUBLIC_API_URL` into the build (a Cloudflare tunnel to your
local stack for `android|ios dev`, or a prod URL when `PROD_ENABLED=true`).
Everything after `pnpm tauri` is passed straight through to `tauri`. Full tunnel
details: [`../../../docs/DEV_TUNNEL.md`](../../../docs/DEV_TUNNEL.md).

## Dev

```bash
# desktop dev window (from repo root)
pnpm dev:native

# live on-device / emulator Android dev — auto-starts a tunnel to the local
# stack (needs `docker compose up -d` running + `cloudflared` installed).
# Run from apps/pendi/native:
pnpm android:dev
pnpm tauri ios dev
```

Point a dev run at prod instead of the local stack with `PROD_ENABLED=true` +
`PROD_URL=https://…` in the repo-root `.env`.

---

## Android builds (APK / AAB) — quick reference

Run from `apps/pendi/native`. **Prereqs:** JDK 17, Android SDK + NDK (`NDK_HOME`
set), the Rust android targets, and built workspace deps.

```bash
# one-time: Rust android targets
rustup target add aarch64-linux-android armv7-linux-androideabi \
  i686-linux-android x86_64-linux-android

# make sure the @pendi/* deps are built (or let the dev packages-watch do it)
pnpm turbo run build --filter=@pendi/native^...   # from repo root
```

`adb` isn't on `PATH` by default — it's at `"$ANDROID_HOME/platform-tools/adb"`
(or add that dir to `PATH`).

### 1. Debug APK — sideload for adb testing (fastest)

```bash
cd apps/pendi/native

# arm64 only (most phones) — quickest. Drop --target for a universal APK.
pnpm tauri android build --apk --debug --target aarch64

# → src-tauri/gen/android/app/build/outputs/apk/arm64/debug/app-arm64-debug.apk
"$ANDROID_HOME/platform-tools/adb" install -r \
  src-tauri/gen/android/app/build/outputs/apk/arm64/debug/app-arm64-debug.apk
```

- Debug builds get app id **`io.pendi.app.debug`** (installs alongside a release
  build — two icons) and allow cleartext, so they can hit a plain-http dev API.
- **API URL gotcha:** a `build` (unlike `android dev`) does **not** start a
  tunnel — it bakes `PUBLIC_API_URL` from the root `.env`. For an APK that works
  away from your machine, bake a reachable URL:

  ```bash
  PROD_ENABLED=true PROD_URL=https://<your-api> \
    pnpm tauri android build --apk --debug --target aarch64
  ```

### 2. Release APK — signed, single installable file

```bash
PROD_ENABLED=true PROD_URL=https://app.pendi.io/api \
NDK_HOME="$ANDROID_HOME/ndk/27.0.12077973" \
pnpm tauri android build --apk
# → src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk
```

```
adb install -r "$HOME/projs/altruoso/pendi/apps/pendi/native/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk"
```

Requires release signing (below). Release **disables cleartext**, so `PROD_URL`
must be `https`.

### 3. AAB — for the Play Console

```bash
PROD_ENABLED=true PROD_URL=https://<your-api> pnpm tauri android build --aab
# → src-tauri/gen/android/app/build/outputs/bundle/universalRelease/app-universal-release.aab
```

An `.aab` **cannot be sideloaded** — upload it to a Play testing track (or
extract installable APKs with `bundletool build-apks`). This is exactly what CI
does in [`.github/workflows/android-release.yml`](../../../.github/workflows/android-release.yml),
which reconstructs the keystore from repo secrets and signs the bundle.

> No `--target` builds all four ABIs (arm64-v8a, armeabi-v7a, x86, x86_64) into
> one universal bundle; Play splits it per device. Add `--split-per-abi` for
> separate per-ABI artifacts.

### 3b. AAB against your dev tunnel — for testing store billing

To test **Play Billing against your LOCAL backend** (so the purchase → RevenueCat
→ webhook → entitlement loop lands on your dev stack, not prod), the AAB must bake
your dev **tunnel** URL. Point `.env` at the tunnel and run the **plain** command —
do **not** prefix `PROD_ENABLED=true`:

```bash
# root .env:  PROD_ENABLED=false   +   PUBLIC_API_URL=https://<your-tunnel>/api
#   (a stable https cloudflared tunnel to the dev nginx — see docs/DEV_TUNNEL.md)
cd apps/pendi/native
pnpm tauri android build --aab            # PLAIN — .env drives the baked URL

# verify it baked the tunnel, NOT prod:
grep -rhoE 'https?://[a-z0-9.-]+/api' build/ | sort -u   # → your tunnel, not app.pendi.io
```

- **The trap:** `PROD_ENABLED=true PROD_URL=… pnpm tauri android build --aab` (the
  section-3 command) overrides `.env` and bakes **prod**. The app then reads _prod's_
  billing config, which has none of the store product ids you set locally, so it
  shows **"couldn't reach store."** A `build` never auto-tunnels (only `android dev`
  does), so the URL comes straight from `.env`.
- The tunnel's backend must actually serve the product id: set `PLAYSTORE_PRODUCT_ID`
  / `APPSTORE_PRODUCT_ID` in `.env` (the env seed) or a per-platform override in the
  admin dash, then confirm `curl https://<your-tunnel>/api/config/billing` shows
  `storeProductIds`.
- Install it **through Play** — upload to an internal-testing track (or Internal App
  Sharing) and install from the Play link. Real Play Billing only authorizes a
  Play-distributed, Google-signed build; a sideloaded/`bundletool` APK returns no
  products. Bump `version` + `android.versionCode` in `tauri.conf.json` per upload.

### Release signing (needed for `--aab` and release `--apk`)

`app/build.gradle.kts` reads `src-tauri/gen/android/keystore.properties`:

```properties
keyAlias=<alias>
password=<store + key password>
storeFile=<absolute path to your .jks>
```

Without that file, release signing is skipped (debug builds still work). Create a
keystore once:

```bash
keytool -genkey -v -keystore pendi.jks -keyalg RSA -keysize 2048 \
  -validity 10000 -alias pendi
```

### Versioning

Each Play upload needs a **higher** `versionCode`. Bump `version` +
`android.versionCode` in `src-tauri/tauri.conf.json` (currently `0.1.4` /
`1004`). `gen/android/app/tauri.properties` is autogenerated from it — don't edit
it directly.

### Push (FCM)

Android push needs `gen/android/app/google-services.json` (Firebase console, app
`io.pendi.app`); without it, builds succeed without push. `pnpm android:dev`
generates a debug one automatically. See
[`../../../docs/NOTIFICATIONS_SETUP.md`](../../../docs/NOTIFICATIONS_SETUP.md).

## See also

- [`SHARE_TARGET_SETUP.md`](SHARE_TARGET_SETUP.md) — Pendi as a share target.
- [`../../../docs/DEV_TUNNEL.md`](../../../docs/DEV_TUNNEL.md) — mobile dev tunnel.
- [`../../../docs/ARCHITECTURE.md`](../../../docs/ARCHITECTURE.md) — monorepo layout.
