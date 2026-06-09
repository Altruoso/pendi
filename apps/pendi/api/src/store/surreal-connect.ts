import { Surreal } from 'surrealdb';

export interface SurrealConnectConfig {
  url: string;
  namespace: string;
  database: string;
  username: string;
  password: string;
}

function ident(value: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) {
    throw new Error(`Unsafe SurrealDB identifier: ${value}`);
  }
  return value;
}

/**
 * Connect to SurrealDB v3 (SDK 2.x), ensuring the namespace/database exist and
 * are selected. Shared by the app store and Better Auth so they hit one DB.
 */
export async function connectSurreal(
  cfg: SurrealConnectConfig,
): Promise<Surreal> {
  const db = new Surreal();
  // Connect as root WITHOUT selecting ns/db — they may not exist yet (v3 rejects
  // selecting a missing namespace).
  await db.connect(new URL(cfg.url), {
    authentication: { username: cfg.username, password: cfg.password },
  });
  const ns = ident(cfg.namespace);
  const database = ident(cfg.database);
  await db.query(`DEFINE NAMESPACE IF NOT EXISTS ${ns};`);
  await db.use({ namespace: ns });
  await db.query(`DEFINE DATABASE IF NOT EXISTS ${database};`);
  await db.use({ namespace: ns, database });
  return db;
}
