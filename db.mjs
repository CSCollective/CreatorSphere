// Database viewer helpers with production guardrails.
//  - Reads go through Supabase's read-only endpoint (runs as supabase_read_only_user).
//  - Anything that changes data needs an unlock (typed project name), is limited to
//    INSERT / UPDATE / DELETE with a WHERE clause, and must be previewed with EXPLAIN first.
//  - DDL (DROP, TRUNCATE, ALTER, GRANT, CREATE ...) is always blocked here.
//  - Every statement is written to ~/ClaudeWorkbench/audit.log.

import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { sbQuery } from "./integrations.mjs";

const AUDIT = path.join(os.homedir(), "ClaudeWorkbench", "audit.log");
const err = (status, message) => Object.assign(new Error(message), { status });

export async function audit(entry) {
  try { await fs.appendFile(AUDIT, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n"); } catch {}
}

// Remove comments and string/quoted-identifier contents so keywords inside them can't fool the checks.
export function strip(sql) {
  let out = "", i = 0;
  while (i < sql.length) {
    const c = sql[i], n = sql[i + 1];
    if (c === "-" && n === "-") { while (i < sql.length && sql[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") { const e = sql.indexOf("*/", i + 2); i = e < 0 ? sql.length : e + 2; out += " "; continue; }
    if (c === "'" || c === '"') {
      const q = c; i++;
      while (i < sql.length) { if (sql[i] === q) { if (sql[i + 1] === q) { i += 2; continue; } break; } i++; }
      i++; out += q + q; continue;
    }
    if (c === "$") { // dollar-quoted strings
      const m = sql.slice(i).match(/^\$([A-Za-z_]*)\$/);
      if (m) { const e = sql.indexOf(m[0], i + m[0].length); i = e < 0 ? sql.length : e + m[0].length; out += "''"; continue; }
    }
    out += c; i++;
  }
  return out;
}

// -> { kind: "read" | "write", sql } or throws a plain-language error.
export function classify(raw) {
  const sql = String(raw || "").trim().replace(/;+\s*$/, "");
  if (!sql) throw err(400, "Write a query first");
  const s = strip(sql).toLowerCase();
  if (s.includes(";")) throw err(400, "One statement at a time. Remove the extra semicolon.");
  const first = s.match(/^\s*\(?\s*([a-z]+)/)?.[1];
  const blocked = /\b(drop|truncate|alter|grant|revoke|create|copy|vacuum|reindex|cluster|comment|security|reset|set|listen|notify|lock|do|call|execute|prepare|refresh|import)\b/;
  const modifies = /\b(insert|update|delete|merge)\b/;
  if (first === "select" || first === "with" || first === "show" || first === "table" || first === "values") {
    if (modifies.test(s)) return finishWrite(sql, s);
    if (/\b(pg_sleep|pg_terminate_backend|pg_cancel_backend|lo_import|lo_export|nextval|setval|dblink)\b/.test(s)) throw err(400, "That function is blocked in the workbench.");
    return { kind: "read", sql };
  }
  if (first === "explain") {
    const inner = s.replace(/^\s*explain\s*(\([^)]*\)|analyze|verbose)*\s*/, "");
    if (/\banalyze\b/.test(s) && (modifies.test(inner) || blocked.test(inner))) throw err(400, "EXPLAIN ANALYZE would run this statement. Use plain EXPLAIN.");
    if (modifies.test(inner)) return { kind: "read-explain-write", sql };
    return { kind: "read", sql };
  }
  if (first === "insert" || first === "update" || first === "delete") return finishWrite(sql, s);
  if (blocked.test(first || "")) throw err(400, `“${first}” statements are blocked here. Use migrations in your repo for schema changes.`);
  throw err(400, "Only SELECT queries are allowed unless changes are unlocked.");

  function finishWrite(sql2, s2) {
    if (/\b(drop|truncate|alter|grant|revoke|create|copy|vacuum|call|execute)\b/.test(s2)) throw err(400, "That statement contains blocked commands.");
    if ((first === "update" || first === "delete" || /\b(update|delete)\b/.test(s2)) && !/\bwhere\b/.test(s2)) throw err(400, "UPDATE and DELETE need a WHERE clause.");
    return { kind: "write", sql: sql2 };
  }
}

const SENSITIVE = /(^|_)(email|phone|mobile|password|passwd|hash|token|secret|api_?key|ssn|dob|birth|address|ip|card|iban)(_|$)/i;
export function mask(rows) {
  return rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v != null && SENSITIVE.test(k) ? "[hidden]" : v])));
}

// ---- identifiers ----
const ident = (s) => { if (typeof s !== "string" || !/^[A-Za-z_][A-Za-z0-9_$ -]{0,62}$/.test(s)) throw err(400, "Bad table or column name"); return '"' + s.replace(/"/g, '""') + '"'; };
const lit = (s) => "'" + String(s).replace(/'/g, "''") + "'";

// ---- unlock state (memory only, 15 minutes) ----
const unlocks = new Map();
export const isUnlocked = (project) => (unlocks.get(project) || 0) > Date.now();
export function unlock(project, typed, expected) {
  if (!expected || typed !== expected) throw err(400, "That doesn't match the project name.");
  unlocks.set(project, Date.now() + 15 * 60_000);
}
export const lock = (project) => unlocks.delete(project);

// ---- viewer queries (all read-only) ----
export async function tables(ref, schema = "public") {
  return sbQuery(ref, `select n.nspname as schema, c.relname as name, case when c.reltuples < 0 then null else c.reltuples::bigint end as est, c.relrowsecurity as rls
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where c.relkind in ('r','p') and n.nspname = ${lit(schema)} order by 2`);
}
export async function schemas(ref) {
  return (await sbQuery(ref, `select nspname as name from pg_namespace where nspname not like 'pg\\_%' and nspname <> 'information_schema' order by 1`)).map((r) => r.name);
}
export async function rows(ref, { schema = "public", table, filter, sort, dir, limit, offset }, doMask) {
  const lim = Math.min(Math.max(parseInt(limit) || 50, 1), 200), off = Math.max(parseInt(offset) || 0, 0);
  let sql = `select * from ${ident(schema)}.${ident(table)}`;
  if (filter && String(filter).trim()) sql += ` where ${String(filter).trim()}`;
  if (sort) sql += ` order by ${ident(sort)} ${dir === "desc" ? "desc" : "asc"}`;
  sql += ` limit ${lim} offset ${off}`;
  const { kind, sql: ok } = classify(sql);
  if (kind !== "read") throw err(400, "Filter must be a plain condition");
  const r = await sbQuery(ref, ok);
  return doMask ? mask(r) : r;
}
export async function structure(ref, schema, table) {
  const rel = `${ident(schema)}.${ident(table)}`.replace(/'/g, "''");
  const [cols, cons, idx] = await Promise.all([
    sbQuery(ref, `select column_name as name, data_type as type, is_nullable = 'YES' as nullable, column_default as "default" from information_schema.columns where table_schema=${lit(schema)} and table_name=${lit(table)} order by ordinal_position`),
    sbQuery(ref, `select conname as name, contype as kind, pg_get_constraintdef(oid) as def from pg_constraint where conrelid='${rel}'::regclass order by 2,1`),
    sbQuery(ref, `select indexname as name, indexdef as def from pg_indexes where schemaname=${lit(schema)} and tablename=${lit(table)} order by 1`),
  ]);
  return { cols, cons, idx };
}
export async function policies(ref, schema, table) {
  const rls = await sbQuery(ref, `select relrowsecurity as enabled from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname=${lit(schema)} and c.relname=${lit(table)}`);
  const pol = await sbQuery(ref, `select policyname as name, cmd, roles::text as roles, qual as using, with_check as "check" from pg_policies where schemaname=${lit(schema)} and tablename=${lit(table)} order by 1`);
  return { enabled: !!rls[0]?.enabled, policies: pol };
}
export async function migrations(ref) {
  try { return await sbQuery(ref, `select version, name from supabase_migrations.schema_migrations order by version desc limit 50`); } catch { return []; }
}
export async function foreignKeys(ref, schema = "public") {
  return sbQuery(ref, `select conrelid::regclass::text as src, confrelid::regclass::text as dst, conname as name from pg_constraint where contype='f' and connamespace = ${lit(schema)}::regnamespace order by 1`);
}

// ---- running user SQL ----
export async function runRead(ref, project, rawSql, doMask) {
  const { kind, sql } = classify(rawSql);
  if (kind === "write") throw err(403, "That statement changes data. Unlock changes first, then use “preview change”.");
  await audit({ project, ref, kind: "read", sql: sql.slice(0, 400) });
  const r = await sbQuery(ref, kind === "read-explain-write" ? sql : sql);
  return doMask ? mask(r) : r;
}
export async function previewWrite(ref, project, rawSql) {
  if (!isUnlocked(project)) throw err(403, "Changes are locked. Type the project name to unlock.");
  const { kind, sql } = classify(rawSql);
  if (kind !== "write") throw err(400, "That is a read query. Use run.");
  const plan = await sbQuery(ref, "explain " + sql, { write: false }).catch(async () => sbQuery(ref, "explain " + sql, { write: true }));
  await audit({ project, ref, kind: "preview", sql: sql.slice(0, 400) });
  return { sql, plan: plan.map((r) => Object.values(r)[0]) };
}
export async function runWrite(ref, project, rawSql, confirm) {
  if (!isUnlocked(project)) throw err(403, "Changes are locked. Type the project name to unlock.");
  if (confirm !== true) throw err(400, "Preview the change and confirm it first.");
  const { kind, sql } = classify(rawSql);
  if (kind !== "write") throw err(400, "Not a data-changing statement");
  await audit({ project, ref, kind: "WRITE", sql: sql.slice(0, 1000) });
  return sbQuery(ref, sql, { write: true });
}
