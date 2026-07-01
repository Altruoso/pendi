import { invoke } from '@tauri-apps/api/core';
import { RecordId } from 'surrealdb';

/**
 * A minimal `Surreal`-shaped adapter over the native embedded SurrealDB that
 * runs in the Tauri Rust backend (an on-disk SurrealKV file — see
 * `src-tauri/src/db.rs`). It replaces `@surrealdb/wasm` for on-device mode,
 * whose `indxdb://` engine is broken in 3.0.x (the whole package is archived).
 *
 * Only the surface `@pendi/data`'s repositories actually use is implemented —
 * `query` (by far the most), `use`, `delete`, `connect`, `close` — so the
 * repositories, schema and engine stay 100% unchanged; this is a transport, not
 * a reimplementation. The Rust side is table-agnostic: it runs whatever
 * SurrealQL it is handed.
 *
 * `RecordId` is the one SurrealDB-native value that must survive the JSON IPC
 * boundary (repos read `row.id instanceof RecordId` / `String(id.id)` and bind
 * record ids on writes). It is tagged symmetrically as `{ $rid: [table, id] }`
 * on the way out and revived back into a `RecordId` on the way in, so the
 * repositories see exactly what the SDK gave them before. Everything else Pendi
 * stores is plain JSON (dates are ISO strings), so no other type bridging is
 * needed.
 */

interface RidTag {
	$rid: [string, unknown];
}
function isRidTag(v: unknown): v is RidTag {
	if (!v || typeof v !== 'object') return false;
	const keys = Object.keys(v);
	return (
		keys.length === 1 &&
		keys[0] === '$rid' &&
		Array.isArray((v as RidTag).$rid) &&
		(v as RidTag).$rid.length === 2
	);
}

/** Replace every `RecordId` with a `{ $rid: [table, id] }` tag (deep). */
function tag(value: unknown): unknown {
	if (value instanceof RecordId) return { $rid: [value.table, value.id] };
	if (Array.isArray(value)) return value.map(tag);
	if (value && typeof value === 'object') {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) out[k] = tag(v);
		return out;
	}
	return value;
}

/** Revive every `{ $rid: [table, id] }` tag back into a `RecordId` (deep). */
function revive(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(revive);
	if (isRidTag(value)) {
		const [table, id] = value.$rid;
		return new RecordId(table, id as never);
	}
	if (value && typeof value === 'object') {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) out[k] = revive(v);
		return out;
	}
	return value;
}

export class TauriSurreal {
	/** Open the on-disk database (idempotent in Rust). `url` is ignored — the
	 *  Rust side owns the appData path. */
	async connect(_url?: unknown): Promise<true> {
		await invoke('db_open');
		return true;
	}

	async use(opts: { namespace?: string | null; database?: string | null }): Promise<void> {
		await invoke('db_use', {
			ns: opts.namespace ?? null,
			db: opts.database ?? null
		});
	}

	/** Run SurrealQL. Returns the per-statement results array, exactly like the
	 *  SDK — `const [rows] = await db.query(...)`. */
	async query<T = unknown>(sql: string, vars?: Record<string, unknown>): Promise<T> {
		const res = await invoke<unknown>('db_query', {
			sql,
			vars: tag(vars ?? {})
		});
		return revive(res) as T;
	}

	/** Base repositories call `db.delete(recordId)`; route it through query so the
	 *  Rust side needs no extra command. */
	async delete(thing: RecordId | string): Promise<void> {
		await this.query('DELETE $__thing;', { __thing: thing });
	}

	async close(): Promise<void> {
		await invoke('db_close');
	}
}
