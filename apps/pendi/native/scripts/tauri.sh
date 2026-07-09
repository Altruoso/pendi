#!/usr/bin/env bash
set -euo pipefail

# Tauri wrapper for the native app. Two ways to point the build at an API:
#
#   1. PROD mode (PROD_ENABLED=true) — bakes PROD_URL in as PUBLIC_API_URL for
#      every dev invocation (desktop + mobile). No tunnel, no local API needed;
#      the client talks straight to the hosted/production API.
#
#   2. DEV mode (PROD_ENABLED unset/false) — for `tauri android|ios dev` a
#      Cloudflare tunnel to the local dev stack starts automatically and its
#      https URL is baked in as PUBLIC_API_URL, so the phone/emulator reaches
#      your local API from anywhere. Desktop dev and every other invocation pass
#      straight through (PUBLIC_API_URL from .env).
#
#      Default is an EPHEMERAL quick tunnel (random *.trycloudflare.com host per
#      run). Set CF_TUNNEL_NAME (+ CF_TUNNEL_HOSTNAME) to reuse a STABLE named
#      tunnel instead — its config.yml ingress MUST forward to the dev nginx port
#      (PENDI_NGINX_PORT, default 8090) so the phone gets web + /api + media on
#      one origin (the same origin a Dodo/webhook endpoint would use). If that
#      tunnel is already running (e.g. for webhooks), we reuse it rather than
#      starting a duplicate, and never tear down one we didn't start.
#
# PROD_ENABLED / PROD_URL / CF_TUNNEL_* are read from the monorepo-root .env (a
# shell env var of the same name wins if set). Full tunnel setup + gotchas:
# docs/DEV_TUNNEL.md.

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
# Optional stable named tunnel (else an ephemeral quick tunnel is used).
CF_TUNNEL_NAME="${CF_TUNNEL_NAME:-$(read_env CF_TUNNEL_NAME)}"
CF_TUNNEL_HOSTNAME="${CF_TUNNEL_HOSTNAME:-$(read_env CF_TUNNEL_HOSTNAME)}"

# Portable lowercase compare (macOS ships bash 3.2 — no ${var,,}).
is_true() { [[ "$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')" =~ ^(1|true|yes|on)$ ]]; }

# On-device / local ("BYOK") mode. Drive BOTH the frontend flag
# (PUBLIC_ENABLE_LOCAL_MODE, read by src/lib/local-mode.ts) and the native Cargo
# feature (--features local-mode, which compiles in the embedded SurrealDB) from
# ONE value so they can never drift. Default: ON for `dev`, OFF for builds — so
# distribution builds ship small and without the buggy flow. Override explicitly
# with PENDI_LOCAL_MODE (a shell env var wins over .env). Placed above the PROD
# branch below, which exec's early.
PENDI_LOCAL_MODE="${PENDI_LOCAL_MODE:-$(read_env PENDI_LOCAL_MODE)}"
if [[ -z "$PENDI_LOCAL_MODE" ]]; then
	case " $* " in *" dev "*) PENDI_LOCAL_MODE=true ;; *) PENDI_LOCAL_MODE=false ;; esac
fi
export PUBLIC_ENABLE_LOCAL_MODE="$PENDI_LOCAL_MODE"
if is_true "$PENDI_LOCAL_MODE"; then
	set -- "$@" --features local-mode
fi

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

	ROOT="$(cd ../../.. && pwd)"
	NGINX_PORT="${PENDI_NGINX_PORT:-8090}"

	# We tunnel the dev NGINX (docker/dev/nginx.conf), which fronts web + api +
	# minio on ONE origin — so the phone reaches the SPA, the tree studio (needs
	# cross-origin-isolated wasm) and S3 media at a single host, like prod. Any
	# HTTP reply on the nginx port means the stack is up (`curl -f` would treat a
	# 404 as failure; connection-refused/timeout still fails here).
	if ! curl -s -o /dev/null --max-time 3 "http://localhost:${NGINX_PORT}/api"; then
		echo "✗ The dev proxy isn't answering on :${NGINX_PORT} — start the stack first (docker compose up -d)" >&2
		exit 1
	fi

	LOG="$(mktemp -t pendi-tunnel.XXXXXX)"
	TUNNEL_PID=""
	TUNNEL_URL=""

	if [[ -n "$CF_TUNNEL_NAME" ]]; then
		# Stable, named tunnel (reused across runs). Its ingress MUST forward to the
		# dev nginx port so the phone gets web + /api + media on one origin;
		# CF_TUNNEL_HOSTNAME gives us the fixed URL (named tunnels don't print one).
		[[ -n "$CF_TUNNEL_HOSTNAME" ]] || {
			echo "✗ CF_TUNNEL_NAME is set but CF_TUNNEL_HOSTNAME is empty — set both in .env" >&2
			exit 1
		}
		TUNNEL_URL="https://${CF_TUNNEL_HOSTNAME#*://}"
		TUNNEL_URL="${TUNNEL_URL%/}"
		if curl -s -o /dev/null --max-time 3 "$TUNNEL_URL/api"; then
			echo "── Reusing running named tunnel '$CF_TUNNEL_NAME' → $TUNNEL_URL ──"
		else
			echo "── Starting named tunnel '$CF_TUNNEL_NAME' → $TUNNEL_URL ──"
			cloudflared tunnel run "$CF_TUNNEL_NAME" >"$LOG" 2>&1 &
			TUNNEL_PID=$!
		fi
	else
		# Ephemeral quick tunnel — random *.trycloudflare.com host per run.
		cloudflared tunnel --url "http://localhost:${NGINX_PORT}" --no-autoupdate >"$LOG" 2>&1 &
		TUNNEL_PID=$!
	fi

	cleanup() {
		[[ -n "$TUNNEL_PID" ]] && { kill "$TUNNEL_PID" 2>/dev/null || true; wait "$TUNNEL_PID" 2>/dev/null || true; }
		rm -f "$LOG"
	}
	trap cleanup EXIT INT TERM

	if [[ -n "$CF_TUNNEL_NAME" ]]; then
		# Wait for the edge → nginx path to answer end-to-end (any HTTP reply = up).
		ready=""
		for _ in $(seq 1 30); do
			curl -s -o /dev/null --max-time 3 "$TUNNEL_URL/api" && { ready=1; break; }
			sleep 1
		done
		[[ -n "$ready" ]] || {
			echo "✗ Named tunnel '$CF_TUNNEL_NAME' ($TUNNEL_URL) never answered; cloudflared output:" >&2
			cat "$LOG" >&2
			exit 1
		}
	else
		# Quick tunnels print their assigned hostname once the edge connects.
		for _ in $(seq 1 30); do
			TUNNEL_URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | head -1 || true)"
			[[ -n "$TUNNEL_URL" ]] && break
			sleep 1
		done
		[[ -n "$TUNNEL_URL" ]] || {
			echo "✗ Tunnel never reported a URL; cloudflared output:" >&2
			cat "$LOG" >&2
			exit 1
		}
	fi

	# Point the API + web at the tunnel origin so everything the phone loads over
	# it is self-consistent: presigned S3 URLs (S3_PUBLIC_URL) resolve off-device,
	# the SPA + studio call the tunnelled API (PUBLIC_API_URL), and server-side
	# redirects use it (PUBLIC_URL). Recreates just those two containers (~10-15s);
	# the quick-tunnel host is random per run, so this can't live in .env. nginx
	# re-resolves their new IPs via Docker DNS (see nginx.conf), so it needs no
	# restart.
	echo "── Pointing api + web at the tunnel (recreating containers) ──"
	( cd "$ROOT" &&
		PUBLIC_API_URL="$TUNNEL_URL/api" \
			PUBLIC_URL="$TUNNEL_URL" \
			S3_PUBLIC_URL="$TUNNEL_URL" \
			docker compose up -d --no-deps api web )

	# Wait for the API to finish rebooting (Nest watch) before the app connects.
	for _ in $(seq 1 60); do
		curl -s -o /dev/null --max-time 3 "http://localhost:${NGINX_PORT}/api" && break
		sleep 1
	done

	# The API serves under the `/api` global prefix (see api/src/main.ts), so the
	# baked base URL must include it. The native web-origin (tree-studio handoff)
	# is derived by stripping /api → the tunnel root, which nginx serves the web at.
	export PUBLIC_API_URL="$TUNNEL_URL/api"
	export PUBLIC_URL="$TUNNEL_URL"
	echo "── Pendi mobile dev ─────────────────────────────────"
	echo "   Origin      $TUNNEL_URL  (nginx → web + /api + /pendi media)"
	echo "   API         $TUNNEL_URL/api   baked as PUBLIC_API_URL"
	echo "─────────────────────────────────────────────────────"

	# Child (not exec) so the trap still tears the tunnel down on exit.
	pnpm exec tauri "$@"
	exit $?
fi

exec pnpm exec tauri "$@"
