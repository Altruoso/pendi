//! Native embedded SurrealDB for on-device (BYOK / local) mode.
//!
//! `@surrealdb/wasm`'s `indxdb://` engine is broken in 3.0.x (write transactions
//! throw `idb error`) and the package is archived, so on-device mode runs
//! SurrealDB *natively* here: an on-disk SurrealKV database in the app-data dir,
//! reached from the WebView over three generic, table-agnostic IPC commands
//! (`db_query`, `db_use`, `db_open`). This is only a transport — the role
//! `@surrealdb/wasm` used to play — so it holds NO schema or business logic; the
//! `@pendi/data` repositories, schema and engine stay entirely in TypeScript and
//! run unchanged. This file never sees a table name except as an opaque string
//! inside a query it is handed.
//!
//! The one SurrealDB-native value that must survive the JSON IPC boundary is a
//! record id (repos read `row.id instanceof RecordId` / `String(id.id)` and bind
//! record ids on writes). It is tagged symmetrically as `{"$rid":[table,key]}`
//! on the way out and revived into a real `RecordId` on the way in, so the
//! repositories see exactly what the SDK gave them. Everything else Pendi stores
//! is plain JSON (dates are ISO strings), needing no other type bridging.

use serde_json::{Number as JsonNumber, Value as JsonValue};
use surrealdb::engine::local::{Db, SurrealKv};
use surrealdb::types::{Array, Number, Object, RecordId, RecordIdKey, Value, Variables};
use surrealdb::Surreal;
use tauri::{AppHandle, Manager};
use tokio::sync::OnceCell;

/// The one embedded connection, opened lazily on first use and kept for the
/// process lifetime (SurrealKV is a single on-disk store; the app is one user).
static DB: OnceCell<Surreal<Db>> = OnceCell::const_new();

async fn handle(app: &AppHandle) -> Result<&'static Surreal<Db>, String> {
    DB.get_or_try_init(|| async {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let path = dir.join("pendi-db");
        let db = Surreal::new::<SurrealKv>(path.to_str().ok_or("bad app-data path")?)
            .await
            .map_err(|e| e.to_string())?;
        Ok::<Surreal<Db>, String>(db)
    })
    .await
}

// ── surreal Value <-> JSON, with RecordId tagged as {"$rid":[table,key]} ──────

fn rid_key_to_json(k: RecordIdKey) -> JsonValue {
    match k {
        RecordIdKey::Number(i) => JsonValue::Number(JsonNumber::from(i)),
        RecordIdKey::String(s) => JsonValue::String(s),
        RecordIdKey::Uuid(u) => JsonValue::String(u.to_string()),
        RecordIdKey::Array(a) => {
            JsonValue::Array(a.into_inner().into_iter().map(value_to_json).collect())
        }
        RecordIdKey::Object(o) => {
            JsonValue::Object(o.into_iter().map(|(k, v)| (k, value_to_json(v))).collect())
        }
        RecordIdKey::Range(_) => JsonValue::Null,
    }
}

fn value_to_json(v: Value) -> JsonValue {
    match v {
        Value::None | Value::Null => JsonValue::Null,
        Value::Bool(b) => JsonValue::Bool(b),
        Value::Number(Number::Int(i)) => JsonValue::Number(JsonNumber::from(i)),
        Value::Number(Number::Float(f)) => JsonNumber::from_f64(f)
            .map(JsonValue::Number)
            .unwrap_or(JsonValue::Null),
        Value::Number(Number::Decimal(d)) => JsonValue::String(d.to_string()),
        Value::String(s) => JsonValue::String(s),
        Value::Array(a) => {
            JsonValue::Array(a.into_inner().into_iter().map(value_to_json).collect())
        }
        Value::Object(o) => {
            JsonValue::Object(o.into_iter().map(|(k, v)| (k, value_to_json(v))).collect())
        }
        Value::RecordId(rid) => {
            let tb = JsonValue::String(rid.table.into_string());
            serde_json::json!({ "$rid": [tb, rid_key_to_json(rid.key)] })
        }
        // datetime / duration / uuid / bytes / geometry / set / range / etc. —
        // Pendi stores these as plain JSON, so the SDK's own renderer suffices.
        other => other.into_json_value(),
    }
}

fn json_to_rid_key(j: JsonValue) -> RecordIdKey {
    match j {
        JsonValue::String(s) => RecordIdKey::from(s),
        JsonValue::Number(n) => n
            .as_i64()
            .map(RecordIdKey::from)
            .unwrap_or_else(|| RecordIdKey::from(n.to_string())),
        JsonValue::Array(a) => {
            RecordIdKey::from(a.into_iter().map(json_to_value).collect::<Array>())
        }
        JsonValue::Object(o) => RecordIdKey::from(
            o.into_iter()
                .map(|(k, v)| (k, json_to_value(v)))
                .collect::<Object>(),
        ),
        other => RecordIdKey::from(other.to_string()),
    }
}

fn json_to_value(j: JsonValue) -> Value {
    match j {
        JsonValue::Null => Value::Null,
        JsonValue::Bool(b) => Value::Bool(b),
        JsonValue::Number(n) => {
            if let Some(i) = n.as_i64() {
                Value::Number(Number::Int(i))
            } else if let Some(f) = n.as_f64() {
                Value::Number(Number::Float(f))
            } else {
                Value::Null
            }
        }
        JsonValue::String(s) => Value::String(s),
        JsonValue::Array(a) => Value::Array(a.into_iter().map(json_to_value).collect()),
        JsonValue::Object(map) => {
            // `{ "$rid": [table, key] }` -> a real RecordId (see module docs).
            if map.len() == 1 {
                if let Some(JsonValue::Array(pair)) = map.get("$rid") {
                    if pair.len() == 2 {
                        let table = pair[0].as_str().unwrap_or_default().to_string();
                        let key = json_to_rid_key(pair[1].clone());
                        return Value::RecordId(RecordId::new(table, key));
                    }
                }
            }
            Value::Object(
                map.into_iter()
                    .map(|(k, v)| (k, json_to_value(v)))
                    .collect(),
            )
        }
    }
}

fn vars_to_variables(vars: JsonValue) -> Variables {
    match vars {
        JsonValue::Object(map) => map
            .into_iter()
            .map(|(k, v)| (k, json_to_value(v)))
            .collect::<Variables>(),
        _ => Variables::new(),
    }
}

/// Run SurrealQL and return the per-statement results array (exactly the SDK's
/// `db.query()` shape, so `const [rows] = await db.query(...)` works unchanged).
async fn run_query(db: &Surreal<Db>, sql: &str, vars: JsonValue) -> Result<JsonValue, String> {
    let mut resp = db
        .query(sql)
        .bind(vars_to_variables(vars))
        .await
        .map_err(|e| e.to_string())?
        .check()
        .map_err(|e| e.to_string())?;
    let n = resp.num_statements();
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let v: Value = resp.take(i).map_err(|e| e.to_string())?;
        out.push(value_to_json(v));
    }
    Ok(JsonValue::Array(out))
}

// ── Tauri commands (the transport the WebView's tauri-surreal shim calls) ─────

/// Open the on-disk database (idempotent). Lets the boot fail fast + visibly.
#[tauri::command]
pub async fn db_open(app: AppHandle) -> Result<(), String> {
    handle(&app).await?;
    Ok(())
}

/// Select the namespace and/or database on the connection.
#[tauri::command]
pub async fn db_use(app: AppHandle, ns: Option<String>, db: Option<String>) -> Result<(), String> {
    let h = handle(&app).await?;
    if let Some(ns) = ns {
        h.use_ns(ns).await.map_err(|e| e.to_string())?;
    }
    if let Some(db) = db {
        h.use_db(db).await.map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Execute one or more SurrealQL statements with bound variables.
#[tauri::command]
pub async fn db_query(app: AppHandle, sql: String, vars: JsonValue) -> Result<JsonValue, String> {
    let h = handle(&app).await?;
    run_query(h, &sql, vars).await
}

/// No-op: the embedded store is closed when the process exits. Present so the
/// shim's `close()` has a target.
#[tauri::command]
pub async fn db_close() -> Result<(), String> {
    Ok(())
}
