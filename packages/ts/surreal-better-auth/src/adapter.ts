import { randomUUID } from "node:crypto";
import { createAdapter } from "better-auth/adapters";
import type { Where } from "better-auth/types";
import { RecordId, type Surreal } from "surrealdb";

export interface SurrealAdapterOptions {
  /** Log generated queries (handy while developing). */
  debugLogs?: boolean;
}

type Row = Record<string, unknown>;

const COMPARE: Record<string, string> = {
  eq: "=",
  ne: "!=",
  lt: "<",
  lte: "<=",
  gt: ">",
  gte: ">=",
};

/** The string id part of a SurrealDB record id (`user:⟨abc⟩` → `"abc"`). */
function idPart(id: unknown): string {
  if (id instanceof RecordId) return String(id.id);
  if (id && typeof id === "object" && "id" in (id as Row))
    return String((id as Row).id);
  return String(id);
}

/**
 * Map a SurrealDB row back to a plain Better Auth record. Better Auth's string
 * id IS the SurrealDB record id (e.g. `user:⟨abc⟩`), so reads are point lookups
 * and there's no extra id field; we just project the record id back to a string.
 */
function toPlain(row: Row | null | undefined): Row | null {
  if (!row) return null;
  const { id, ...rest } = row as Row & { id?: unknown };
  return { ...rest, id: idPart(id) };
}

/** Indexes for the core Better Auth models — turn field lookups into index hits. */
const INDEXES: Record<string, string[]> = {
  user: [
    "DEFINE INDEX IF NOT EXISTS user_email ON user FIELDS email UNIQUE",
    // Every Dodo webhook resolves our userId from the payload's customer id via
    // `WHERE dodoCustomerId = $cid`; without this it is a full-table scan on the
    // hot billing path.
    "DEFINE INDEX IF NOT EXISTS user_dodo_customer ON user FIELDS dodoCustomerId",
  ],
  session: [
    "DEFINE INDEX IF NOT EXISTS session_token ON session FIELDS token UNIQUE",
    "DEFINE INDEX IF NOT EXISTS session_user ON session FIELDS userId",
  ],
  account: [
    "DEFINE INDEX IF NOT EXISTS account_user ON account FIELDS userId",
    "DEFINE INDEX IF NOT EXISTS account_lookup ON account FIELDS providerId, accountId",
    // accountId-only equality (the admin's search-by-provider-account-id) —
    // the composite account_lookup index can't serve it.
    "DEFINE INDEX IF NOT EXISTS account_account_id ON account FIELDS accountId",
  ],
  verification: [
    "DEFINE INDEX IF NOT EXISTS verification_identifier ON verification FIELDS identifier",
  ],
  deviceCode: [
    "DEFINE INDEX IF NOT EXISTS device_code_device ON deviceCode FIELDS deviceCode UNIQUE",
    "DEFINE INDEX IF NOT EXISTS device_code_user ON deviceCode FIELDS userCode UNIQUE",
  ],
};

/**
 * Pre-create the Better Auth tables (schemaless) and their lookup indexes, so
 * the first read of an empty table doesn't error on SurrealDB v3 and the hot
 * paths (session-by-token, user-by-email) are index hits rather than scans.
 */
export async function defineSchema(
  db: Surreal,
  models: string[] = ["user", "session", "account", "verification"],
): Promise<void> {
  const stmts: string[] = [];
  for (const m of models) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(m)) continue;
    stmts.push(`DEFINE TABLE IF NOT EXISTS ${m} SCHEMALESS;`);
    for (const idx of INDEXES[m] ?? []) stmts.push(`${idx};`);
  }
  if (stmts.length) await db.query(stmts.join("\n"));
}

/**
 * A SurrealDB v3 adapter for Better Auth, built on the surrealdb 2.x query API.
 * Schemaless tables; one per Better Auth model. The model's string id is stored
 * as the SurrealDB record id (`type::record(table, id)`), so id lookups are
 * native point reads. Pass a connected `Surreal` instance.
 */
export const surrealAdapter = (
  db: Surreal,
  options: SurrealAdapterOptions = {},
) =>
  createAdapter({
    config: {
      adapterId: "surrealdb",
      adapterName: "SurrealDB",
      supportsNumericIds: false,
      supportsBooleans: true,
      supportsDates: true,
      supportsJSON: true,
      debugLogs: options.debugLogs ?? false,
    },
    adapter: ({ getFieldName, getModelName }) => {
      const run = async (sql: string, vars: Row): Promise<Row[]> => {
        const [rows] = await db.query<[Row[]]>(sql, vars);
        return rows ?? [];
      };
      // Reads tolerate a not-yet-created table (SurrealDB v3 errors otherwise).
      const read = async (sql: string, vars: Row): Promise<Row[]> => {
        try {
          return await run(sql, vars);
        } catch (err) {
          if (/does not exist/i.test(String((err as Error)?.message ?? err)))
            return [];
          throw err;
        }
      };

      const buildWhere = (
        model: string,
        where?: Where[],
      ): { clause: string; vars: Row } => {
        if (!where || where.length === 0) return { clause: "", vars: {} };
        const t = getModelName(model);
        const vars: Row = {};
        const parts: string[] = [];
        where.forEach((w, i) => {
          const op = w.operator ?? "eq";
          const p = `w${i}`;
          const conn = i === 0 ? "" : ` ${w.connector ?? "AND"} `;
          let cond: string;

          // `id` is the SurrealDB record id — compare against RecordId values.
          if (w.field === "id") {
            if (op === "in" || op === "not_in") {
              const vals = (Array.isArray(w.value) ? w.value : [w.value]).map(
                (v) => new RecordId(t, v as string),
              );
              cond = `id ${op === "not_in" ? "NOT IN" : "IN"} $${p}`;
              vars[p] = vals;
            } else {
              cond = `id ${COMPARE[op] ?? "="} $${p}`;
              vars[p] = new RecordId(t, w.value as string);
            }
            parts.push(conn + cond);
            return;
          }

          const field = getFieldName({ model, field: w.field });
          if (op === "in") {
            cond = `${field} IN $${p}`;
            vars[p] = Array.isArray(w.value) ? w.value : [w.value];
          } else if (op === "not_in") {
            cond = `${field} NOT IN $${p}`;
            vars[p] = Array.isArray(w.value) ? w.value : [w.value];
          } else if (op === "contains") {
            cond = `${field} CONTAINS $${p}`;
            vars[p] = w.value;
          } else if (op === "starts_with") {
            cond = `string::starts_with(${field}, $${p})`;
            vars[p] = w.value;
          } else if (op === "ends_with") {
            cond = `string::ends_with(${field}, $${p})`;
            vars[p] = w.value;
          } else {
            cond = `${field} ${COMPARE[op] ?? "="} $${p}`;
            vars[p] = w.value;
          }
          parts.push(conn + cond);
        });
        return { clause: `WHERE ${parts.join("")}`, vars };
      };

      return {
        async create({ model, data }) {
          const t = getModelName(model);
          const content = { ...(data as Row) };
          const id = (content.id as string | undefined) ?? randomUUID();
          delete content.id;
          const rows = await run(
            `CREATE type::record($t, $id) CONTENT $content RETURN AFTER;`,
            { t, id, content },
          );
          return toPlain(rows[0]) as never;
        },

        async findOne({ model, where }) {
          const t = getModelName(model);
          const { clause, vars } = buildWhere(model, where);
          const rows = await read(
            `SELECT * FROM type::table($t) ${clause} LIMIT 1;`,
            { t, ...vars },
          );
          return toPlain(rows[0]) as never;
        },

        async findMany({ model, where, limit, offset, sortBy }) {
          const t = getModelName(model);
          const { clause, vars } = buildWhere(model, where);
          let suffix = "";
          if (sortBy) {
            const f =
              sortBy.field === "id"
                ? "id"
                : getFieldName({ model, field: sortBy.field });
            suffix += ` ORDER BY ${f} ${sortBy.direction === "desc" ? "DESC" : "ASC"}`;
          }
          if (typeof limit === "number")
            suffix += ` LIMIT ${Math.trunc(limit)}`;
          if (typeof offset === "number")
            suffix += ` START ${Math.trunc(offset)}`;
          const rows = await read(
            `SELECT * FROM type::table($t) ${clause}${suffix};`,
            { t, ...vars },
          );
          return rows.map((r) => toPlain(r)) as never;
        },

        async count({ model, where }) {
          const t = getModelName(model);
          const { clause, vars } = buildWhere(model, where);
          const rows = await read(
            `SELECT count() FROM type::table($t) ${clause} GROUP ALL;`,
            { t, ...vars },
          );
          return (rows[0]?.count as number) ?? 0;
        },

        async update({ model, where, update }) {
          const t = getModelName(model);
          const { clause, vars } = buildWhere(model, where);
          const rows = await run(
            `UPDATE type::table($t) MERGE $vals ${clause} RETURN AFTER;`,
            { t, vals: update as Row, ...vars },
          );
          return toPlain(rows[0]) as never;
        },

        async updateMany({ model, where, update }) {
          const t = getModelName(model);
          const { clause, vars } = buildWhere(model, where);
          const rows = await run(
            `UPDATE type::table($t) MERGE $vals ${clause} RETURN AFTER;`,
            { t, vals: update as Row, ...vars },
          );
          return rows.length;
        },

        async delete({ model, where }) {
          const t = getModelName(model);
          const { clause, vars } = buildWhere(model, where);
          await run(`DELETE type::table($t) ${clause};`, { t, ...vars });
        },

        async deleteMany({ model, where }) {
          const t = getModelName(model);
          const { clause, vars } = buildWhere(model, where);
          const rows = await run(
            `DELETE type::table($t) ${clause} RETURN BEFORE;`,
            { t, ...vars },
          );
          return rows.length;
        },
      };
    },
  });
