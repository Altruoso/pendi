import { RecordId } from 'surrealdb';

/** A SurrealDB record-id key part as it survives a JSON round-trip. */
export type RecordKey = string | number | Array<string | number>;

/**
 * Recursively converts SurrealDB's wire types (RecordId, Date) into plain
 * JSON-safe values so responses are clean and stable for the web client.
 * RecordIds become their canonical `table:id` string; Dates become ISO strings.
 */
export function plainify(value: unknown): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (value instanceof RecordId) return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((v) => plainify(v));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = plainify(v);
    }
    return out;
  }
  return value;
}

/**
 * Rebuild a SurrealDB RecordId from a table name and the key returned by
 * `meta::id(id)` (which the list/get queries expose as `_key`). The SDK encodes
 * the RecordId exactly — covering simple string/number keys and the composite
 * array keys used by friendship/circle_member/override — so it round-trips
 * without any fragile string parsing.
 */
export function recordIdFor(table: string, key: RecordKey): RecordId {
  return new RecordId(table, key as never);
}
