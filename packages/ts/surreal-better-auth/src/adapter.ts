import { randomUUID } from "node:crypto";
import { createAdapter } from "better-auth/adapters";
import type { Where } from "better-auth/types";
import type { Surreal } from "surrealdb";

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

/**
 * Map a SurrealDB row back to a plain Better Auth record. We store Better Auth's
 * string id in a `bid` field (so all queries stay plain-string and don't need
 * RecordId conversion); the SurrealDB record `id` is dropped and replaced by it.
 */
function toPlain(row: Row | null | undefined): Row | null {
  if (!row) return null;
  const { bid, id: _id, ...rest } = row as Row & { bid?: string; id?: unknown };
  return { ...rest, id: bid };
}

/**
 * Pre-create the Better Auth tables as schemaless (so the very first read of an
 * empty table doesn't error on SurrealDB v3). Call once after connecting. The
 * default models cover core email/password auth.
 */
export async function defineSchema(
  db: Surreal,
  models: string[] = ["user", "session", "account", "verification"],
): Promise<void> {
  const defs = models
    .filter((m) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(m))
    .map((m) => `DEFINE TABLE IF NOT EXISTS ${m} SCHEMALESS;`)
    .join("\n");
  if (defs) await db.query(defs);
}

/**
 * A SurrealDB v3 adapter for Better Auth, built on the surrealdb 2.x query API.
 * Schemaless tables; one table per Better Auth model (`user`, `session`,
 * `account`, `verification`, …). Pass a connected `Surreal` instance.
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
        const vars: Row = {};
        const parts: string[] = [];
        where.forEach((w, i) => {
          const field =
            w.field === "id" ? "bid" : getFieldName({ model, field: w.field });
          const op = w.operator ?? "eq";
          const p = `w${i}`;
          const conn = i === 0 ? "" : ` ${w.connector ?? "AND"} `;
          let cond: string;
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
          content.bid = id;
          const rows = await run(
            `CREATE type::table($t) CONTENT $content RETURN AFTER;`,
            { t, content },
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
                ? "bid"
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
