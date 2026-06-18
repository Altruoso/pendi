# Pendi icons & favicons

Everything that renders the Pendi mark — desktop app icon, iOS/Android app
icons, and the web favicons — is generated from the master art in this folder
by a single command:

```bash
pnpm icons          # from the repo root  (→ scripts/icons.sh)
```

Run it whenever the icon changes. It is idempotent and safe to re-run.

---

## What lives here

```
assets/
├── flat.svg              ← canonical, FULL-BLEED 2D mark. Source of every
│                           tauri-generated icon and of the web favicons.
├── Pendi-Icon.icon/      ← macOS Icon Composer source (a bundle). Drives the
│   ├── icon.json           whole iOS app icon, every appearance:
│   └── Assets/*.svg        Default · Dark · Tinted · Clear (Liquid Glass).
├── ios/                  ← flat PNG renders Icon Composer also exports, 1024².
│   ├── …-Default…png        Only -Default- is used (→ web apple-touch-icon).
│   ├── …-Dark / -Tinted… …  The rest are kept as design reference; the live
│   ├── …-Clear… …           iOS appearances come from Pendi-Icon.icon, not here.
│   └── …-watchOS…png        watchOS export — unused (no watchOS target).
└── raw/                  ← the SVG components the icon is drawn from
                            (bg-* stripes, bob/bar pendulum, eyes/mouth/teeth,
                            motion). Same set the .icon embeds in its Assets/.
```

Keep the **`Pendi-Icon.icon`** name and the `ios/Pendi-Icon-iOS-Default-…png`
name — `pnpm icons` looks them up by name, so a fresh Icon Composer export just
drops in and re-runs cleanly.

---

## The design → ship workflow

Two faces of the same mark, from two tools:

| Face                    | Tool                                      | Output                   | Used for                                                                    |
| ----------------------- | ----------------------------------------- | ------------------------ | --------------------------------------------------------------------------- |
| **Flat** (2D, no bevel) | Affinity → export SVG                     | `assets/flat.svg`        | favicons + every `tauri icon` target (desktop/Windows/Android + iOS _base_) |
| **3D / appearances**    | Affinity sketch → **macOS Icon Composer** | `assets/Pendi-Icon.icon` | the iOS app icon (Default · Dark · Tinted · Clear)                          |

### To update the icon

1. **Edit the drawing in Affinity.** The pieces in `raw/` are the components.
2. **Export `flat.svg`** straight from Affinity (full canvas, no rounded
   corners) and overwrite `assets/flat.svg`.
3. **Save the macOS Icon Composer project** over `assets/Pendi-Icon.icon`
   (and, if you want fresh reference PNGs, export the 1024² appearances into
   `assets/ios/`).
4. **Run `pnpm icons`.** Done — including Clear/Liquid Glass on iOS.

---

## What `pnpm icons` does

1. **`tauri icon assets/flat.svg`** → regenerates desktop (`.icns`/`.ico`/png),
   Windows `Square*Logo`, Android mipmaps (incl. adaptive `mipmap-anydpi-v26`),
   and a base iOS set. All into `apps/pendi/native/src-tauri/`.
2. **iOS app icon ← `Pendi-Icon.icon`.** Copies the Icon Composer bundle into the
   Xcode project as `gen/apple/AppIcon.icon`, drops the legacy PNG
   `AppIcon.appiconset` that step 1 re-creates, and makes sure the project
   references the `.icon`. iOS renders every appearance — **Default, Dark,
   Tinted, and Clear (Liquid Glass)** — straight from it.
3. **Copies `flat.svg`** to the three web favicons (`web`, `landing`,
   `showcase`).
4. **Generates `apple-touch-icon.png`** (180², from the colored Default export)
   in each web app's `static/` — auto-discovered by iOS Safari for "Add to
   Home Screen".
5. **Validates** the iOS icon with `actool` (the same compiler the Xcode build
   uses), so you know it'll build before you ever open Xcode.

### Where each icon ends up

| Target                  | Path                                                            | Source             |
| ----------------------- | --------------------------------------------------------------- | ------------------ |
| macOS / Windows / Linux | `…/src-tauri/icons/`                                            | `flat.svg`         |
| Android                 | `…/gen/android/app/src/main/res/mipmap-*`                       | `flat.svg`         |
| iOS (all appearances)   | `…/gen/apple/AppIcon.icon`                                      | `Pendi-Icon.icon`  |
| web favicon             | `apps/pendi/web/src/lib/assets/favicon.svg`                     | `flat.svg`         |
| landing favicon         | `apps/pendi/landing/static/favicon.svg`                         | `flat.svg`         |
| showcase favicon        | `apps/pendi/showcase/static/favicon.svg`                        | `flat.svg`         |
| apple-touch-icon        | `apps/pendi/{web,landing,showcase}/static/apple-touch-icon.png` | `ios/…Default…png` |

---

## Two things worth understanding

### Why `flat.svg` (not the 3D icon) feeds `tauri icon`

`tauri icon` and the OS pipelines apply their **own** rounded-corner mask. The
Icon Composer renders are already final squircles with transparent corners, so
feeding one to `tauri icon` gets it **double-masked** — `tauri` flattens the
transparent corners to white, then iOS/macOS rounds again, leaving a white,
inset, framed icon. `flat.svg` is **full-bleed and un-rounded**, so every
platform masks it cleanly. That's why the flat art is the cross-platform base.

### How the `.icon` is wired into Xcode (one-time, in git)

Tauri doesn't natively know about `.icon` files, so the Xcode project was taught
to compile one, once:

- `gen/apple/AppIcon.icon` is added to `project.pbxproj` as a
  `folder.iconcomposer.icon` file reference + a Resources build-file.
- The build setting `ASSETCATALOG_COMPILER_APPICON_NAME` is already `AppIcon`,
  so naming the bundle `AppIcon.icon` means no build-setting change.

This wiring is committed. `pnpm icons` **self-heals** it: if a `tauri ios init`
ever regenerates `gen/apple` and wipes the reference, the next run re-adds it
(or `git restore` the pbxproj). You normally never touch this.

## Verifying a change

- `pnpm icons` runs `actool` at the end — a green check means the iOS icon
  compiles.
- To eyeball the masked iOS render without a full build:
  ```bash
  xcrun actool apps/pendi/native/src-tauri/gen/apple/Assets.xcassets \
    apps/pendi/native/src-tauri/gen/apple/AppIcon.icon \
    --compile /tmp/icons --platform iphoneos --minimum-deployment-target 14.0 \
    --app-icon AppIcon --output-partial-info-plist /tmp/p.plist
  open /tmp/icons/AppIcon60x60@2x.png        # the real iOS-masked render
  ```
  (A `CIPortraitEffectSpillCorrection … not implemented` line is harmless
  simulator-CoreImage noise, not an error.)
- Desktop/web: just run the app (`pnpm dev:native` / `pnpm dev:web`).
