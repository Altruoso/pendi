import { Surreal, type Engines } from "surrealdb";
import { ensureNsDb } from "./connect";
import { defineAvatarBucket, defineCoreSchema } from "./schema";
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
  /** True if the embedded engine accepted the avatar bucket (else inline). */
  avatarsEnabled: boolean;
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

  // Buckets are a server-side experimental capability; try anyway (per
  // preference) and fall back to inline base64 avatar storage.
  let avatarsEnabled = false;
  try {
    await defineAvatarBucket(db, { backend: "memory" });
    avatarsEnabled = true;
  } catch {
    avatarsEnabled = false;
  }

  const handle: DbHandle = { getDb: () => db, avatarsEnabled };
  return {
    db,
    repos: createRepositories(handle),
    avatarsEnabled,
    close: async () => {
      await db.close();
    },
  };
}
