#!/usr/bin/env bash
set -euo pipefail

# Tauri wrapper for the native app. `pnpm tauri android dev` / `pnpm tauri ios
# dev` gain a mobile testing pipeline: a Cloudflare quick tunnel to the dev API
# container starts automatically and its https URL is baked into the build as
# PUBLIC_API_URL — so the phone/emulator talks to your local API from anywhere.
# Every other invocation (desktop dev, build, init, …) passes straight through.

cd "$(dirname "$0")/.."

if [[ "${1:-}" =~ ^(android|ios)$ && "${2:-}" == "dev" ]]; then
	command -v cloudflared >/dev/null 2>&1 || {
		echo "✗ cloudflared is not installed (brew install cloudflared)" >&2
		exit 1
	}

	if ! curl -sf -o /dev/null --max-time 3 http://localhost:3000/; then
		echo "✗ The API isn't answering on :3000 — start it first (docker compose up -d)" >&2
		exit 1
	fi

	LOG="$(mktemp -t pendi-tunnel.XXXXXX)"
	cloudflared tunnel --url http://localhost:3000 --no-autoupdate >"$LOG" 2>&1 &
	TUNNEL_PID=$!
	cleanup() {
		kill "$TUNNEL_PID" 2>/dev/null || true
		wait "$TUNNEL_PID" 2>/dev/null || true
		rm -f "$LOG"
	}
	trap cleanup EXIT INT TERM

	# Quick tunnels print their assigned hostname once the edge connects.
	TUNNEL_URL=""
	for _ in $(seq 1 30); do
		TUNNEL_URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | head -1 || true)"
		[[ -n "$TUNNEL_URL" ]] && break
		sleep 1
	done
	if [[ -z "$TUNNEL_URL" ]]; then
		echo "✗ Tunnel never reported a URL; cloudflared output:" >&2
		cat "$LOG" >&2
		exit 1
	fi

	echo "── Pendi mobile dev ─────────────────────────────────"
	echo "   API tunnel  $TUNNEL_URL → http://localhost:3000"
	echo "   Baked in as PUBLIC_API_URL for this run."
	echo "─────────────────────────────────────────────────────"
	export PUBLIC_API_URL="$TUNNEL_URL"

	# Child (not exec) so the trap still tears the tunnel down on exit.
	pnpm exec tauri "$@"
	exit $?
fi

exec pnpm exec tauri "$@"
