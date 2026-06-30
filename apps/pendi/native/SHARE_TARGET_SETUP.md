# Pendi as a share target (sharehub IN)

Pendi receives text / links / images / files shared **into** it from other apps via
`tauri-plugin-sharehub`. The flow:

```
Other app -> Share -> Pendi
  iOS:     Share Extension writes the items into App Group group.io.pendi.app,
           opens pendi://share
  Android: SEND / SEND_MULTIPLE intent -> MainActivity -> the plugin copies the
           streams into filesDir and queues them
deep-link.ts catches pendi://share -> goto('/share')
/share reads the queue (getPendingShares), uploads each blob once, fans out to the
  picked friends/circles (<=5), then clears the queue
```

## Android — already wired

`gen/android/.../AndroidManifest.xml` has the `SEND` / `SEND_MULTIPLE` intent-filters on
`MainActivity`. Nothing else to do: build and share an image/text from another app, pick
Pendi, and it lands on `/share`.

## iOS — manual wiring (needs your Apple account)

iOS only delivers system shares to a **Share Extension app-extension target**, which can't
live in a plugin. The pieces are committed here, but wiring them into the Xcode project and
provisioning the App Group is a manual, device-bound step:

1. **The target is defined** in `gen/apple/project.yml` (`share_iOS`, type `app-extension`,
   bundle id `io.pendi.app.share`, embedded into `app_iOS`). The source is committed at
   `gen/apple/ShareExt/{ShareViewController.swift, Info.plist, ShareExt.entitlements}`.

2. **Regenerate the Xcode project so the target lands in the pbxproj.** From `gen/apple`:

   ```sh
   xcodegen generate
   ```

   > ⚠️ Bare `xcodegen generate` rewrites `app_iOS/Info.plist` from `project.yml` and will
   > drop the release-injected keys (usage descriptions, `CFBundleURLTypes` for `pendi://`,
   > version). After regenerating, restore those Info.plist keys (re-run your normal
   > `tauri ios` flow / release script, or `git checkout` the Info.plist and re-add only the
   > extension target to the pbxproj by hand). The entitlement files are hand-maintained and
   > referenced by path, so they survive.

3. **App Group** `group.io.pendi.app` is in both `app_iOS/app_iOS.entitlements` and
   `ShareExt/ShareExt.entitlements`. Register it on the Apple Developer account and make sure
   both targets' provisioning profiles include it. A mismatch / unregistered group yields an
   empty container at runtime (the #1 "nothing shows up" bug). The same group id is also set as
   `SharehubAppGroup` in `ShareExt/Info.plist` (iOS gives the extension no runtime API to read
   its own entitlement; the Swift also carries a hardcoded `group.io.pendi.app` fallback).

4. **After any `tauri ios init`** (which regenerates `project.yml` from scratch): re-apply the
   `share_iOS` target, the `- target: share_iOS / embed: true` dependency under `app_iOS`, and
   the App Group line in `app_iOS/app_iOS.entitlements`.

The extension reads its App Group from its `Info.plist` (`SharehubAppGroup`) and opens
`pendi://share`; the app's `deep-link.ts` routes that to `/share`. The scheme is `pendi` (from
`tauri.conf.json`).

## How navigation to /share works (and a known limitation)

- **iOS** opens `pendi://share`, caught by `deep-link.ts`.
- **Android** has no such URL (it delivers `ACTION_SEND` straight to the activity), so
  `initShareInbox()` (`deep-link.ts`, called from the native `+layout.svelte` after the app is
  ready) drives navigation off the plugin queue instead: a fresh share fires the `onShare` nudge
  → `/share`, and a cold-launch or unfinished share is caught by a launch-time `getPendingShares()`
  check → `/share`. The queue is only non-empty when a share is unhandled (both Send and the
  Cancel/Back button drain it), so a normal launch is never hijacked; an app kill mid-pick
  re-surfaces the share next launch.
- **Known limitation (low):** `clearPendingShares()` drains the whole queue, not just the ids that
  were sent. If a _second_ share arrives in the brief window between tapping Send and the queue
  being cleared, it can be dropped. On Android the `onShare` nudge usually folds a second share
  into the open `/share` view before Send; the race is narrow. The proper fix is an id-scoped clear
  (`clearPendingShares(ids)`) threaded through Swift/Kotlin/Rust — a follow-up.
