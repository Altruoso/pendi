import { RecordId, Value } from 'surrealdb';

/** A SurrealDB record-id key part as it survives a JSON round-trip. */
export type RecordKey = string | number | Array<string | number>;

/**
 * SurrealDB's wire types, made JSON-safe. A RecordId becomes its canonical
 * `table:id` string; every other wire type takes its `toJSON()` form.
 */
export function plainify(value: unknown): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (value instanceof RecordId) return value.toString();
  // `Value` subclasses keep their payload in #private fields, so the generic
  // object branch below would recurse into zero enumerable keys and yield `{}`.
  // Must stay above it.
  if (value instanceof Value) return value.toJSON();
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
 * `key` is what `meta::id(id)` returned, which the list/get queries expose as
 * `_key`. Letting the SDK encode it covers the composite ARRAY keys as well as
 * simple ones, with no string parsing to get wrong.
 */
export function recordIdFor(table: string, key: RecordKey): RecordId {
  return new RecordId(table, key as never);
}
