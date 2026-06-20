#!/usr/bin/env bash
set -euo pipefail

# Tauri wrapper for the native app. Two ways to point the build at an API:
#
#   1. PROD mode (PROD_ENABLED=true) — bakes PROD_URL in as PUBLIC_API_URL for
#      every dev invocation (desktop + mobile). No tunnel, no local API needed;
#      the client talks straight to the hosted/production API.
#
#   2. DEV mode (PROD_ENABLED unset/false) — for `tauri android|ios dev` a
#      Cloudflare quick tunnel to the local dev API container starts
#      automatically and its https URL is baked in as PUBLIC_API_URL, so the
#      phone/emulator reaches your local API from anywhere. Desktop dev and
#      every other invocation pass straight through (PUBLIC_API_URL from .env).
#
# PROD_ENABLED / PROD_URL are read from the monorepo-root .env (a shell env var
# of the same name wins if set).

cd "$(dirname "$0")/.."

ROOT_ENV="$(cd ../../.. && pwd)/.env"

# Read a single KEY=value from the root .env without sourcing it (values like
# MAIL_FROM contain shell metacharacters, so a blanket `source` is unsafe).
read_env() {
	[[ -f "$ROOT_ENV" ]] || return 0
	grep -E "^${1}=" "$ROOT_ENV" 2>/dev/null | tail -1 | cut -d= -f2- || true
}

PROD_ENABLED="${PROD_ENABLED:-$(read_env PROD_ENABLED)}"
PROD_URL="${PROD_URL:-$(read_env PROD_URL)}"

# Portable lowercase compare (macOS ships bash 3.2 — no ${var,,}).
is_true() { [[ "$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')" =~ ^(1|true|yes|on)$ ]]; }

if is_true "${PROD_ENABLED:-}"; then
	if [[ -z "$PROD_URL" ]]; then
		echo "✗ PROD_ENABLED is set but PROD_URL is empty — set PROD_URL in .env" >&2
		exit 1
	fi
	echo "── Pendi prod-target dev ────────────────────────────"
	echo "   API         $PROD_URL"
	echo "   Baked in as PUBLIC_API_URL for this run (no tunnel)."
	echo "─────────────────────────────────────────────────────"
	export PUBLIC_API_URL="$PROD_URL"
	exec pnpm exec tauri "$@"
fi

if [[ "${1:-}" =~ ^(android|ios)$ && "${2:-}" == "dev" ]]; then
	command -v cloudflared >/dev/null 2>&1 || {
		echo "✗ cloudflared is not installed (brew install cloudflared)" >&2
		exit 1
	}

	# Any HTTP reply means the API is alive — `/` is unmapped and returns a Nest
	# 404, which is fine. Don't use `curl -f` (it treats that 404 as a failure);
	# a truly-down port gives connection-refused/timeout, which still fails here.
	if ! curl -s -o /dev/null --max-time 3 http://localhost:3000/; then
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

	# The API serves under the `/api` global prefix (see api/src/main.ts), so the
	# baked base URL must include it — exactly like the root .env PUBLIC_API_URL
	# (http://localhost:3000/api). Without it every call 404s (e.g. /oauth/providers).
	export PUBLIC_API_URL="$TUNNEL_URL/api"
	echo "── Pendi mobile dev ─────────────────────────────────"
	echo "   API tunnel  $TUNNEL_URL/api → http://localhost:3000/api"
	echo "   Baked in as PUBLIC_API_URL for this run."
	echo "─────────────────────────────────────────────────────"

	# Child (not exec) so the trap still tears the tunnel down on exit.
	pnpm exec tauri "$@"
	exit $?
fi

exec pnpm exec tauri "$@"
