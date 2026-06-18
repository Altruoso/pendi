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
DEFAULT_PNG="assets/ios/Pendi-Icon-iOS-Default-1024x1024@1x.png"  # for apple-touch-icon

NATIVE="apps/pendi/native"
APPLE="$NATIVE/src-tauri/gen/apple"
XCASSETS="$APPLE/Assets.xcassets"
PBX="$APPLE/app.xcodeproj/project.pbxproj"

say()  { printf '\n\033[1;36m── %s\033[0m\n' "$*"; }
ok()   { printf '   \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '   \033[33m!\033[0m %s\n' "$*"; }

for f in "$FLAT" "$DEFAULT_PNG"; do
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
rm -rf "$APPLE/AppIcon.icon"
cp -R "$DOTICON" "$APPLE/AppIcon.icon"
rm -rf "$XCASSETS/AppIcon.appiconset"     # legacy PNG set (step 1 re-creates it)
rm -rf "$NATIVE/src-tauri/icons/ios"      # tauri's unused PNG iOS set
if wire_doticon_into_pbxproj; then
	ok "AppIcon.icon synced & wired (Default · Dark · Tinted · Clear)"
else
	warn "couldn't wire AppIcon.icon into project.pbxproj — see assets/README.md"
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

# 5 ── Validate the iOS icon exactly as the Xcode build's actool would.
if command -v xcrun >/dev/null 2>&1; then
	say "validate iOS icon (actool)"
	TMP="$(mktemp -d)"
	if xcrun actool "$XCASSETS" "$APPLE/AppIcon.icon" --compile "$TMP" \
		--platform iphoneos --minimum-deployment-target 14.0 --app-icon AppIcon \
		--output-partial-info-plist "$TMP/p.plist" --errors --warnings \
		>/dev/null 2>"$TMP/err"; then
		ok "AppIcon compiles cleanly from the .icon"
	else
		warn "actool reported issues:"; sed 's/^/     /' "$TMP/err" | grep -vi CIPortrait
	fi
	rm -rf "$TMP"
fi

say "Done."
cat <<'NEXT'
   Notes (see assets/README.md):
   • iOS uses the Icon Composer .icon → all appearances incl. Clear/Liquid Glass.
   • The .icon is wired into the Xcode project (committed); this script re-wires
     it automatically if `tauri ios init` ever regenerates gen/apple.
   • watchOS export is unused (no watchOS target in this Tauri app).
NEXT
