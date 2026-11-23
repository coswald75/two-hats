// A local stand-in for Supabase: the real migrations and demo seed in PGlite, behind just enough of
// PostgREST and GoTrue for supabase-js. It runs as service_role and refuses anything outside the
// twohats schema, so a query aimed at the wrong schema fails here as it would in the shared project.
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { PGlite } from "@electric-sql/pglite";

const SUPABASE = new URL("../supabase/", import.meta.url);
const sql = (path) => readFileSync(new URL(path, SUPABASE), "utf8");
const IDENT = /^[a-z_]+$/;

export const SUPABASE_STANDINS = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claims', true)::json->>'sub', '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
  create publication supabase_realtime;
`;

/** A fresh database with the migrations and demo seed applied. */
export async function loadDatabase() {
  const db = new PGlite();
  await db.exec(SUPABASE_STANDINS);
  for (const file of readdirSync(new URL("migrations/", SUPABASE)).sort()) await db.exec(sql(`migrations/${file}`));
  await db.exec(sql("seed/demo.sql"));
  return db;
}

function where(url) {
  const clauses = [];
  const params = [];
  const add = (column, op, value) => {
    params.push(value);
    clauses.push(`"${column}" ${op} $${params.length}`);
  };
  for (const [column, filter] of url.searchParams) {
    if (["select", "order", "limit", "columns", "on_conflict"].includes(column)) continue;
    if (!IDENT.test(column)) throw new Error(`unsupported filter column ${column}`);
    const at = filter.indexOf(".");
    const op = filter.slice(0, at);
    const value = filter.slice(at + 1);
    if (op === "eq") add(column, "=", value);
    else if (op === "gte") add(column, ">=", value);
    else if (op === "lte") add(column, "<=", value);
    else if (op === "is" && value === "null") clauses.push(`"${column}" is null`);
    else if (op === "not" && value === "is.null") clauses.push(`"${column}" is not null`);
    else if (op === "ilike") add(column, "ilike", value.replace(/\*/g, "%"));
    else if (op === "in") {
      const list = value.slice(1, -1).split(",").map((v) => v.replace(/^"|"$/g, ""));
      const marks = list.map((v) => {
        params.push(v);
        return `$${params.length}`;
      });
      clauses.push(`"${column}" in (${marks.join(",")})`);
    } else throw new Error(`unsupported filter ${filter}`);
  }
  return { text: clauses.length ? ` where ${clauses.join(" and ")}` : "", params };
}

function columns(url) {
  const select = url.searchParams.get("select") ?? "*";
  if (select === "*") return "*";
  return select.split(",").map((c) => {
    if (!IDENT.test(c)) throw new Error(`unsupported select ${c}`);
    return `"${c}"`;
  }).join(", ");
}

async function asServiceRole(db, text, params) {
  let out;
  await db.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    out = await tx.query(text, params);
  });
  return out.rows;
}

async function rest(db, method, url, table, body) {
  const filter = where(url);
  if (method === "GET") {
    const [order, direction] = (url.searchParams.get("order") ?? "").split(".");
    const orderBy = order && IDENT.test(order) ? ` order by "${order}" ${direction === "desc" ? "desc" : "asc"}` : "";
    const limit = Number(url.searchParams.get("limit"));
    return asServiceRole(db, `select ${columns(url)} from twohats."${table}"${filter.text}${orderBy}${limit ? ` limit ${limit}` : ""}`, filter.params);
  }
  if (method === "DELETE") return asServiceRole(db, `delete from twohats."${table}"${filter.text} returning *`, filter.params);
  if (method === "PATCH") {
    const keys = Object.keys(body);
    const set = keys.map((k, i) => `"${k}" = $${filter.params.length + i + 1}`).join(", ");
    return asServiceRole(db, `update twohats."${table}" set ${set}${filter.text} returning ${columns(url)}`, [...filter.params, ...keys.map((k) => body[k])]);
  }
  if (method === "POST") {
    const rows = [];
    for (const row of Array.isArray(body) ? body : [body]) {
      const keys = Object.keys(row);
      const marks = keys.map((_, i) => `$${i + 1}`).join(", ");
      const names = keys.map((k) => `"${k}"`).join(", ");
      // Upsert, as supabase-js sends it: ?on_conflict=a,b with merge-duplicates.
      const conflict = (url.searchParams.get("on_conflict") ?? "").split(",").filter((c) => IDENT.test(c));
      const merge = conflict.length ? ` on conflict (${conflict.map((c) => `"${c}"`).join(", ")}) do update set ${keys.filter((k) => !conflict.includes(k)).map((k) => `"${k}" = excluded."${k}"`).join(", ")}` : "";
      rows.push(...(await asServiceRole(db, `insert into twohats."${table}" (${names}) values (${marks})${merge} returning ${columns(url)}`, keys.map((k) => row[k]))));
    }
    return rows;
  }
  throw new Error(`unsupported method ${method}`);
}

/** `users` maps a lowercase email to the auth user id that verifying a code returns. */
export async function startFakeSupabase({ port, key, code = "123456", users = {} }) {
  const db = await loadDatabase();
  const state = { users, code, otpRequests: [], requests: [], failOtp: false, failTable: null };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      const url = new URL(req.url, "http://fake");
      const send = (status, json) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(json === undefined ? undefined : JSON.stringify(json));
      };
      try {
        if (req.headers.apikey !== key) return send(401, { message: "Invalid API key" });
        const body = raw ? JSON.parse(raw) : undefined;
        if (url.pathname === "/auth/v1/otp") {
          state.otpRequests.push(body);
          if (state.failOtp) return send(429, { code: "over_email_send_rate_limit", msg: "email rate limit exceeded" });
          return send(200, {});
        }
        if (url.pathname === "/auth/v1/verify") {
          if (body.token !== state.code) return send(403, { code: "otp_expired", msg: "Token has expired or is invalid" });
          const user = { id: state.users[body.email], aud: "authenticated", email: body.email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
          return send(200, { access_token: "fake", token_type: "bearer", expires_in: 3600, refresh_token: "fake", user });
        }
        if (url.pathname === "/auth/v1/admin/users" && req.method === "GET") {
          const page = Number(url.searchParams.get("page") ?? 1);
          const list = page === 1 ? Object.entries(state.users).map(([email, id]) => ({ id, email, aud: "authenticated" })) : [];
          return send(200, { aud: "authenticated", users: list });
        }
        const match = url.pathname.match(/^\/rest\/v1\/([a-z_]+)$/);
        if (!match) return send(404, {});
        const profile = ["GET", "HEAD"].includes(req.method) ? req.headers["accept-profile"] : req.headers["content-profile"];
        state.requests.push({ method: req.method, table: match[1], query: url.searchParams, body, profile });
        if (profile !== "twohats") return send(406, { code: "PGRST106", message: "The schema must be one of the following: twohats" });
        if (state.failTable === match[1]) return send(500, { code: "XX000", message: "secret detail about the database" });
        const rows = await rest(db, req.method, url, match[1], body);
        const wantsRows = req.method === "GET" || (req.headers.prefer ?? "").includes("return=representation");
        return wantsRows ? send(req.method === "POST" ? 201 : 200, rows) : send(req.method === "POST" ? 201 : 204);
      } catch (error) {
        send(400, { code: error.code ?? "fake", message: error.message });
      }
    });
  });
  await new Promise((resolve) => server.listen(port, resolve));
  return { db, state, url: `http://localhost:${port}`, close: () => server.close() };
}
