/**
 * Build-time flag: is on-device / local ("BYOK") mode available in this build?
 *
 * Local mode embeds SurrealDB in the native binary (~60MB/ABI) and is gated out
 * of distribution builds — it's both a size cost and, for now, buggy. This flag
 * hides every user-facing entry point; the matching native `local-mode` Cargo
 * feature compiles the `db_*` IPC + SurrealDB out. Both are driven from one
 * signal in `scripts/tauri.sh` (`PENDI_LOCAL_MODE`) so they can't drift.
 *
 * Read via `import.meta.env` (not `$env/static/public`, which throws when the
 * var is unset). Default: on in `dev`, off in production builds unless the env
 * var explicitly turns it on. Mirrors the `PUBLIC_NATIVE_FETCH` pattern.
 */
export const LOCAL_MODE_ENABLED: boolean = (() => {
	const raw = String(import.meta.env.PUBLIC_ENABLE_LOCAL_MODE ?? '').toLowerCase();
	if (raw === 'true' || raw === '1') return true;
	if (raw === 'false' || raw === '0') return false;
	return !!import.meta.env.DEV;
})();
