import { Surreal, type Engines } from "surrealdb";
import { ensureNsDb } from "./connect";
import { defineCoreSchema } from "./schema";
import {
  createRepositories,
  type PendiRepositories,
} from "./create-repositories";
import type { DbHandle } from "./db-handle";

export interface LocalDbOptions {
  /**
   * Embedded engines, injected so this package never depends on
   * @surrealdb/wasm: `{ engines: { ...createWasmEngines() } }`.
   */
  engines: Engines;
  /** `indxdb://pendi` (persistent) by default; `mem://` for throwaways. */
  url?: string;
  namespace?: string;
  database?: string;
}

export interface LocalDb {
  db: Surreal;
  repos: PendiRepositories;
  close(): Promise<void>;
}

/**
 * Boot an embedded SurrealDB (wasm engine) for local-only profiles: connect,
 * select ns/db, define the core schema, and hand back the repository set.
 */
export async function createLocalDb(opts: LocalDbOptions): Promise<LocalDb> {
  const db = new Surreal({ engines: opts.engines });
  await db.connect(opts.url ?? "indxdb://pendi");
  await ensureNsDb(db, opts.namespace ?? "pendi", opts.database ?? "pendi");
  await defineCoreSchema(db);

  // On-device avatars store inline base64 (no S3, no buckets) — single-user
  // local volume, so the bytes live right on the `avatar` row.
  const handle: DbHandle = { getDb: () => db };
  return {
    db,
    repos: createRepositories(handle),
    close: async () => {
      await db.close();
    },
  };
}
