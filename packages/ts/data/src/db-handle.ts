import type { Surreal } from 'surrealdb';

/**
 * The one seam between repositories and whoever owns the connection.
 *
 * The API's Nest `DbService` implements this structurally (lazy `getDb()` so
 * providers can be constructed before the connection exists); the native app
 * passes `{ getDb: () => db }` over an embedded @surrealdb/wasm instance.
 */
export interface DbHandle {
  /** Return the live connection; implementations may throw until connected. */
  getDb(): Surreal;
  /**
   * True when SurrealDB file buckets are usable (the server's experimental
   * `files` capability). When false/absent, avatars store inline base64.
   */
  readonly avatarsEnabled?: boolean;
}
