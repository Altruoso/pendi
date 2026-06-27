#!/usr/bin/env bash
set -euo pipefail

# ─────────────────────────────────────────────────────────────────────────────
# Pendi icon sync — regenerates every app icon & favicon from the master art
# in assets/. Run this whenever the icon changes. See assets/README.md for the
# full design→export workflow (Affinity → SVG / macOS Icon Composer).
#
#   Usage:  pnpm icons            (from repo root)
#       or  bash scripts/icons.sh
#
# What it touches:
#   • Desktop / Windows / Android / iOS *base* icons  ← tauri icon (from flat.svg)
#   • iOS app icon (Default/Dark/Tinted/Clear)         ← Icon Composer .icon file
#   • Web / landing / showcase favicons                ← flat.svg
#   • apple-touch-icon.png for each web app            ← colored export @180px
# ─────────────────────────────────────────────────────────────────────────────

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

FLAT="assets/flat.svg"                 # full-bleed 2D mark — the tauri/favicon source
DOTICON="assets/Pendi-Icon.icon"       # Icon Composer source (all iOS appearances)
IOS_PNG_DIR="assets/ios"               # 1024² appearance exports (Default/Dark/Tinted/…)
DEFAULT_PNG="$IOS_PNG_DIR/Pendi-Icon-iOS-Default-1024x1024@1x.png"  # for apple-touch-icon

NATIVE="apps/pendi/native"
APPLE="$NATIVE/src-tauri/gen/apple"
XCASSETS="$APPLE/Assets.xcassets"
PBX="$APPLE/app.xcodeproj/project.pbxproj"

say()  { printf '\n\033[1;36m── %s\033[0m\n' "$*"; }
ok()   { printf '   \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '   \033[33m!\033[0m %s\n' "$*"; }

for f in \
	"$FLAT" \
	"$DEFAULT_PNG" \
	"$IOS_PNG_DIR/Pendi-Icon-iOS-Dark-1024x1024@1x.png" \
	"$IOS_PNG_DIR/Pendi-Icon-iOS-TintedDark-1024x1024@1x.png"; do
	[[ -f "$f" ]] || { echo "✗ missing source: $f" >&2; exit 1; }
done
[[ -d "$DOTICON" ]] || { echo "✗ missing source: $DOTICON" >&2; exit 1; }

# Make sure the iOS Xcode project references AppIcon.icon (one-time wiring that
# lives in git). Self-heals if a `tauri ios init` ever regenerated the project.
wire_doticon_into_pbxproj() {
	grep -q "AppIcon.icon" "$PBX" && return 0
	perl -i -ne '
		print;
		print "\t\t1C0B1C0B1C0B1C0B1C0B1C0B /* AppIcon.icon in Resources */ = {isa = PBXBuildFile; fileRef = 1C0A1C0A1C0A1C0A1C0A1C0A /* AppIcon.icon */; };\n"
			if /^\t\tC6BD59C055C986EA4A77FDA2 \/\* Assets\.xcassets in Resources \*\/ = \{isa = PBXBuildFile;/;
		print "\t\t1C0A1C0A1C0A1C0A1C0A1C0A /* AppIcon.icon */ = {isa = PBXFileReference; lastKnownFileType = folder.iconcomposer.icon; path = AppIcon.icon; sourceTree = \"<group>\"; };\n"
			if /^\t\tAF1DE57E7D9CF13BB2E0E038 \/\* Assets\.xcassets \*\/ = \{isa = PBXFileReference;/;
		print "\t\t\t\t1C0A1C0A1C0A1C0A1C0A1C0A /* AppIcon.icon */,\n"
			if /^\t\t\t\tAF1DE57E7D9CF13BB2E0E038 \/\* Assets\.xcassets \*\/,$/;
		print "\t\t\t\t1C0B1C0B1C0B1C0B1C0B1C0B /* AppIcon.icon in Resources */,\n"
			if /^\t\t\t\tC6BD59C055C986EA4A77FDA2 \/\* Assets\.xcassets in Resources \*\/,$/;
	' "$PBX"
	grep -q "AppIcon.icon" "$PBX"
}

# Major Xcode version (e.g. 16, 26). Icon Composer .icon app icons are an
# Xcode 26 / iOS 26 SDK feature; older Xcode's actool can't compile a .icon and
# needs a classic PNG AppIcon.appiconset instead.
xcode_major() {
	xcodebuild -version 2>/dev/null | sed -n '1s/^Xcode \([0-9][0-9]*\).*/\1/p'
}

# The Icon Composer "Default" 1024 export is a squircle with transparent corners.
# App Store Connect rejects the marketing icon if it's transparent or carries an
# alpha channel — it must be a full, opaque square (iOS applies its own mask).
# Flatten the export onto the .icon's solid base fill (read from icon.json so it
# tracks the master art) and drop alpha. Dark/Tinted may keep alpha, so only the
# Default is flattened.
flatten_default_icon() {  # <src.png> <dst.png>
	python3 - "$1" "$2" "$DOTICON/icon.json" <<'PY'
import json, sys
from PIL import Image

src, dst, iconjson = sys.argv[1], sys.argv[2], sys.argv[3]

def p3_to_srgb8(r, g, b):
    # Display P3 shares sRGB's transfer function: linearize, convert linear-P3 →
    # linear-sRGB, re-encode, clamp to 8-bit.
    def lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    def enc(c):
        c = max(0.0, min(1.0, c))
        return c * 12.92 if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055
    R, G, B = lin(r), lin(g), lin(b)
    sr = 1.2249401 * R - 0.2249404 * G
    sg = -0.0420569 * R + 1.0420571 * G
    sb = -0.0196376 * R - 0.0786361 * G + 1.0982735 * B
    return tuple(round(enc(c) * 255) for c in (sr, sg, sb))

fill = json.load(open(iconjson))["fill"]["solid"]   # "display-p3:r,g,b,a"
nums = [float(x) for x in fill.split(":", 1)[1].split(",")]
bg = p3_to_srgb8(*nums[:3])

icon = Image.open(src).convert("RGBA")
flat = Image.new("RGB", icon.size, bg)              # opaque, no alpha channel
flat.paste(icon, (0, 0), icon)                      # composite squircle over fill
flat.save(dst)
PY
}

# Build a classic appearance-aware AppIcon.appiconset from the 1024² Icon
# Composer exports in assets/ios/ — the Xcode < 26 fallback. A single 1024 image
# per appearance is enough; actool synthesizes every smaller size (Xcode 12+).
# Default · Dark · Tinted (Clear/Liquid Glass is 26-only, so it's omitted here).
write_appiconset() {
	local set_dir="$XCASSETS/AppIcon.appiconset"
	rm -rf "$set_dir"
	mkdir -p "$set_dir"
	flatten_default_icon "$IOS_PNG_DIR/Pendi-Icon-iOS-Default-1024x1024@1x.png" "$set_dir/icon-default-1024.png"
	cp "$IOS_PNG_DIR/Pendi-Icon-iOS-Dark-1024x1024@1x.png" "$set_dir/icon-dark-1024.png"
	cp "$IOS_PNG_DIR/Pendi-Icon-iOS-TintedDark-1024x1024@1x.png" "$set_dir/icon-tinted-1024.png"
	cat >"$set_dir/Contents.json" <<'JSON'
{
  "images" : [
    { "filename" : "icon-default-1024.png", "idiom" : "universal", "platform" : "ios", "size" : "1024x1024" },
    { "appearances" : [ { "appearance" : "luminosity", "value" : "dark" } ], "filename" : "icon-dark-1024.png", "idiom" : "universal", "platform" : "ios", "size" : "1024x1024" },
    { "appearances" : [ { "appearance" : "luminosity", "value" : "tinted" } ], "filename" : "icon-tinted-1024.png", "idiom" : "universal", "platform" : "ios", "size" : "1024x1024" }
  ],
  "info" : { "author" : "pendi-icons", "version" : 1 }
}
JSON
}

# 1 ── Generate the cross-platform base icons from the FULL-BLEED flat art.
#      flat.svg has no baked rounded corners, so each OS applies its own mask
#      cleanly. (Feeding the rounded Icon Composer squircle here would get
#      double-masked into a white-framed, inset icon — see assets/README.md.)
say "tauri icon  ← $FLAT"
( cd "$NATIVE" && pnpm exec tauri icon "$ROOT/$FLAT" >/dev/null )
ok "desktop (.icns/.ico/png), Windows Square*Logo, Android mipmaps, iOS base"

# 2 ── iOS app icon: drive it straight from the Icon Composer .icon file, which
#      carries every appearance (Default · Dark · Tinted · Clear/Liquid Glass).
#      tauri icon (step 1) re-creates a legacy PNG AppIcon.appiconset — we drop
#      it so "AppIcon" resolves unambiguously to the .icon.
say "iOS app icon  ← $DOTICON"
# The .icon is the committed master; keep it copied + wired in every case so the
# Xcode project's resource reference always resolves (its CpResource build step
# copies AppIcon.icon into the bundle even when actool can't read it).
rm -rf "$APPLE/AppIcon.icon"
cp -R "$DOTICON" "$APPLE/AppIcon.icon"
rm -rf "$NATIVE/src-tauri/icons/ios"      # tauri's unused PNG iOS set
wire_doticon_into_pbxproj || warn "couldn't wire AppIcon.icon into project.pbxproj — see assets/README.md"

# Which AppIcon the build actually compiles depends on the toolchain: Xcode 26+
# reads the .icon directly (every appearance incl. Clear/Liquid Glass); older
# Xcode can't, so we emit a classic PNG appiconset from the same exports.
XMAJ="$(xcode_major)"
if [[ -n "$XMAJ" && "$XMAJ" -ge 26 ]]; then
	rm -rf "$XCASSETS/AppIcon.appiconset"   # a PNG set would only shadow the .icon
	ok "AppIcon.icon drives the icon — Xcode $XMAJ (Default · Dark · Tinted · Clear)"
else
	write_appiconset                        # what the build's --app-icon AppIcon binds
	ok "AppIcon.appiconset generated — Xcode ${XMAJ:-<unknown>} (Default · Dark · Tinted)"
fi

# 3 ── Favicons: the flat mark for every web surface.
say "favicons  ← $FLAT"
for dst in \
	apps/pendi/web/src/lib/assets/favicon.svg \
	apps/pendi/landing/static/favicon.svg \
	apps/pendi/showcase/static/favicon.svg; do
	cp "$FLAT" "$dst"
	ok "$dst"
done

# 4 ── apple-touch-icon (auto-discovered at /apple-touch-icon.png by iOS Safari).
if command -v sips >/dev/null 2>&1; then
	say "apple-touch-icon (180²)  ← Default export"
	for app in web landing showcase; do
		cp "$DEFAULT_PNG" "apps/pendi/$app/static/apple-touch-icon.png"
		sips -z 180 180 "apps/pendi/$app/static/apple-touch-icon.png" >/dev/null 2>&1
		ok "apps/pendi/$app/static/apple-touch-icon.png"
	done
else
	warn "sips not found — skipped apple-touch-icon regeneration"
fi

# 5 ── Validate the iOS icon exactly as the Xcode build's actool would. Feed the
#      .icon as an input only on Xcode 26+ — older actool errors on that type, so
#      there we validate just the catalog (where the appiconset now lives).
if command -v xcrun >/dev/null 2>&1; then
	say "validate iOS icon (actool)"
	TMP="$(mktemp -d)"
	if [[ -n "$XMAJ" && "$XMAJ" -ge 26 ]]; then
		ACTOOL_INPUTS=("$XCASSETS" "$APPLE/AppIcon.icon")
		SRC_DESC="the .icon"
	else
		ACTOOL_INPUTS=("$XCASSETS")
		SRC_DESC="the appiconset"
	fi
	if xcrun actool "${ACTOOL_INPUTS[@]}" --compile "$TMP" \
		--platform iphoneos --minimum-deployment-target 14.0 --app-icon AppIcon \
		--output-partial-info-plist "$TMP/p.plist" --errors --warnings \
		>/dev/null 2>"$TMP/err"; then
		ok "AppIcon compiles cleanly from $SRC_DESC"
	else
		warn "actool reported issues:"; sed 's/^/     /' "$TMP/err" | grep -vi CIPortrait
	fi
	rm -rf "$TMP"
fi

say "Done."
cat <<'NEXT'
   Notes (see assets/README.md):
   • Xcode 26+ : iOS uses the Icon Composer .icon → every appearance incl.
     Clear/Liquid Glass.
   • Xcode < 26: actool can't read a .icon, so a classic AppIcon.appiconset is
     generated from the assets/ios exports (Default · Dark · Tinted). The .icon
     stays the master; it's still copied + wired so the project resolves.
   • The .icon wiring is committed; this script re-wires it automatically if
     `tauri ios init` ever regenerates gen/apple.
   • watchOS export is unused (no watchOS target in this Tauri app).
NEXT
