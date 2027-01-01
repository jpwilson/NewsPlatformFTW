/**
 * An in-memory stand-in for the parts of Supabase the API uses, for offline
 * tests: PostgREST (select with embeds, filters, order, limit, single, count,
 * insert, update, delete), database functions (RPC below), Auth
 * (GET /auth/v1/user) and Storage uploads.
 *
 * It is deliberately small. It knows the foreign keys of the tables the
 * article routes touch (see FK below) and emulates the sync_article_status
 * trigger (status -> published, published_at, last_edited).
 *
 * Like production it caps every read at `maxRows` rows (1,000 by default,
 * PostgREST's max-rows), whatever `limit` asks for, so offline tests meet the
 * same cap. It also understands the query shapes the feed uses (each is
 * listed as unverified against real PostgREST in the round 2 handover, and
 * proven on a preview by scripts/check-live.mjs):
 *   - `alias:table!inner(cols)` with filters on the embedded table
 *     (`alias.col=in.(1,2)`): the parent row is kept only if a matching
 *     embedded row exists, and is never duplicated;
 *   - `or=(a.lt."v",and(a.eq."v",id.lt.5),a.is.null)`: nested and()/or()
 *     and double-quoted values;
 *   - timestamps compared by value, not as text (`…57.4+00:00` = `…57.400Z`);
 *   - NULLS FIRST for descending order and NULLS LAST for ascending, as in
 *     Postgres, unless `.nullsfirst`/`.nullslast` is given;
 *   - RPCs: the reaction functions and `search_articles` (round 2 SQL file).
 * `state.unique` ({ table: [["col", ...], ...] }) refuses rows that repeat those
 * columns (23505), like a unique index.
 * `state.missingRpc` / `state.missingTables` make functions or tables answer
 * like missing ones (PGRST202 / PGRST205), to test fallbacks.
 *
 *   const sb = await startStubSupabase({ tables: { articles: [...] }, tokens: { tok: "uid-1" } });
 *   process.env.SUPABASE_URL = sb.url;
 *   ...
 *   sb.close();
 */

import http from "node:http";

/** Foreign keys: table -> { column: referenced table }. */
const FK = {
  articles: { channel_id: "channels", user_id: "users", location_id: "locations" },
  article_categories: { article_id: "articles", category_id: "categories" },
  article_images: { article_id: "articles" },
  article_views: { article_id: "articles", user_id: "users" },
  comments: { article_id: "articles", user_id: "users" },
  reactions: { article_id: "articles" },
  channels: { user_id: "users" },
  subscriptions: { channel_id: "channels", user_id: "users" },
  categories: { parent_id: "categories" },
  api_keys: { user_id: "users" },
};

/* --------------------------------------------------------- select parser */

function splitTop(s) {
  const out = [];
  let depth = 0;
  let cur = "";
  let quoted = false;
  for (const ch of s) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === "(") depth++;
    if (!quoted && ch === ")") depth--;
    if (!quoted && ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

const unquote = (s) => s.replace(/"/g, "").trim();

/** "*,channel:channel_id(id,name)" -> [{ kind, ... }] */
function parseSelect(sel) {
  const clean = String(sel || "*").replace(/\s+(?=(?:[^"]*"[^"]*")*[^"]*$)/g, "");
  return splitTop(clean).map((item) => {
    const m = item.match(/^(?:([^:(]+):)?([^(!]+)(?:!([a-z_]+))?\((.*)\)$/s);
    if (m) return { kind: "embed", alias: unquote(m[1] || m[2]), rel: unquote(m[2]), inner: m[3] === "inner", sub: parseSelect(m[4]) };
    const c = item.match(/^(?:([^:]+):)?(.+)$/);
    const col = unquote(c[2]).replace(/::\w+$/, "");
    return col === "*" ? { kind: "star" } : { kind: "col", alias: unquote(c[1] || col), col };
  });
}

/**
 * Database functions (POST /rest/v1/rpc/<name>), as defined in
 * supabase/migrations/20250403213550_remote_schema.sql. Return null = void.
 */
const RPC = {
  increment_article_view: ({ article_id }, table) => {
    const row = table("articles").find((r) => same(r.id, article_id));
    if (row) row.view_count = (row.view_count || 0) + 1;
    return null;
  },
  add_article_reaction: ({ article_id, user_id, is_like }, table, nextId) => {
    table("reactions").push({ id: nextId("reactions"), article_id, user_id, is_like });
    return null;
  },
  update_article_reaction: ({ reaction_id, new_is_like }, table) => {
    const row = table("reactions").find((r) => same(r.id, reaction_id));
    if (row) row.is_like = new_is_like;
    return null;
  },
  remove_article_reaction: ({ reaction_id }, table, _nextId, db) => {
    db.reactions = table("reactions").filter((r) => !same(r.id, reaction_id));
    return null;
  },
  search_articles: (args, table) => searchArticles(args, table("articles")),
};

/* ------------------------------------------- search_articles emulation */

const plain = (html) =>
  String(html || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
/** A crude English stem, enough for tests ("strikes" finds "strike"). */
const stem = (w) => w.toLowerCase().replace(/(ing|ed|es|s)$/, "") || w.toLowerCase();
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Emulates public.search_articles(q, lim, off) from
 * supabase/migrations/20261129000000_round2_search_and_indexes.sql closely
 * enough for offline tests: websearch syntax ("phrase", -word), every term
 * required, title weighted above body, a recency boost, `[[ ]]` markers in
 * the snippet and `total` on every row. Not the real ranking.
 */
function searchArticles({ q = "", lim = 20, off = 0 }, articles) {
  const phrases = [];
  const text = String(q).replace(/"([^"]*)"/g, (_, p) => (phrases.push(p.trim()), " "));
  const words = text.split(/\s+/).filter(Boolean);
  const neg = words.filter((w) => w.startsWith("-") && w.length > 1).map((w) => stem(w.slice(1)));
  const pos = [...words.filter((w) => !w.startsWith("-")).map(stem), ...phrases.filter(Boolean)];
  if (!pos.length) return [];
  const termRe = (t) => new RegExp(`\\b${escRe(t)}`, "i");
  const hits = [];
  for (const a of articles) {
    if (a.published !== true) continue;
    const title = String(a.title || "");
    const body = plain(a.content);
    const all = `${title} ${body}`;
    if (!pos.every((t) => termRe(t).test(all))) continue;
    if (neg.some((t) => termRe(t).test(all))) continue;
    const titleHits = pos.filter((t) => termRe(t).test(title)).length;
    const ageDays = Math.max(0, (Date.now() - Date.parse(a.created_at || 0)) / 86400000);
    const score = (titleHits * 1 + 0.1 * pos.length) * (1 + 0.5 * Math.exp(-ageDays / 30));
    hits.push({ a, score, body });
  }
  hits.sort((x, y) => y.score - x.score || Number(y.a.id) - Number(x.a.id));
  const total = hits.length;
  const limit = Math.max(1, Math.min(Number(lim) || 20, 50));
  return hits.slice(Math.max(0, Number(off) || 0), Math.max(0, Number(off) || 0) + limit).map(({ a, score, body }) => {
    const first = pos.map((t) => body.search(termRe(t))).filter((i) => i >= 0).sort((x, y) => x - y)[0] ?? 0;
    let snippet = body.slice(Math.max(0, first - 60), first + 140);
    for (const t of pos) snippet = snippet.replace(new RegExp(`\\b(${escRe(t)}\\w*)`, "gi"), "[[$1]]");
    return { article_id: a.id, score, snippet, total };
  });
}

/* --------------------------------------------------------------- filters */

function coerce(v) {
  if (v === "null") return null;
  if (v === "true") return true;
  if (v === "false") return false;
  return v;
}

/**
 * A timestamp as a sortable string (UTC epoch ms + microseconds), or null
 * when `v` is not a timestamp. Postgres compares timestamptz by value, so
 * `2026-11-28T17:36:57.4+00:00` equals `2026-11-28T17:36:57.400Z`.
 */
const TS_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}(?::?\d{2})?)?$/;
export function timestampKey(v) {
  if (typeof v !== "string") return null;
  const m = v.match(TS_RE);
  if (!m) return null;
  let tz = m[4] || "Z";
  if (/^[+-]\d{2}$/.test(tz)) tz += ":00";
  else if (/^[+-]\d{4}$/.test(tz)) tz = `${tz.slice(0, 3)}:${tz.slice(3)}`;
  const ms = Date.parse(`${m[1]}T${m[2]}${tz}`);
  if (!Number.isFinite(ms)) return null;
  const micro = (m[3] || ".").slice(1).padEnd(6, "0").slice(0, 6);
  return `${String(ms).padStart(15, "0")}${micro}`;
}

/** -1, 0, 1 for two non-null values: numbers numerically, timestamps by value, else as text. */
function cmp(a, b) {
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === "number" && b !== "" && Number.isFinite(Number(b))) return cmp(a, Number(b));
  const ta = timestampKey(a);
  const tb = ta === null ? null : timestampKey(b);
  const x = ta !== null && tb !== null ? ta : String(a);
  const y = ta !== null && tb !== null ? tb : String(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

function same(a, b) {
  if (a === null || a === undefined || b === null) return a == b;
  if (String(a) === String(b)) return true;
  const ta = timestampKey(a);
  return ta !== null && ta === timestampKey(b);
}

/** Strip PostgREST's double quotes around a value ("a,b" -> a,b). */
const unq = (s) => (s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/\\(.)/g, "$1") : s);
const safeDecode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

function test(row, col, expr) {
  const v = row[col];
  const neg = expr.startsWith("not.");
  const e = neg ? expr.slice(4) : expr;
  const dot = e.indexOf(".");
  const op = e.slice(0, dot);
  const raw = safeDecode(e.slice(dot + 1));
  const arg = op === "in" ? raw : unq(raw);
  const has = v !== null && v !== undefined;
  let r;
  switch (op) {
    case "eq": r = same(v, coerce(arg)); break;
    case "neq": r = !same(v, coerce(arg)); break;
    case "gt": r = has && cmp(v, arg) > 0; break;
    case "gte": r = has && cmp(v, arg) >= 0; break;
    case "lt": r = has && cmp(v, arg) < 0; break;
    case "lte": r = has && cmp(v, arg) <= 0; break;
    case "is": r = arg === "null" ? v === null || v === undefined : same(v, coerce(arg)); break;
    case "in": {
      const list = arg.replace(/^\(|\)$/g, "").split(",").map((x) => unquote(x));
      r = list.some((x) => same(v, coerce(x)));
      break;
    }
    case "like":
    case "ilike": {
      // "%" and "*" are any text, "_" any one character, unless escaped with "\".
      const pattern = arg.replace(/\\([\\%_])|[%*]|_|[.+?^${}()|[\]\\]/g, (m, escaped) => {
        if (escaped) return escaped === "\\" ? "\\\\" : escaped;
        return m === "_" ? "." : m === "%" || m === "*" ? ".*" : `\\${m}`;
      });
      const re = new RegExp(`^${pattern}$`, op === "ilike" ? "i" : "");
      r = re.test(String(v ?? ""));
      break;
    }
    default:
      throw new Error(`stub-supabase: unsupported operator ${op}`);
  }
  return neg ? !r : r;
}

/** One `or`/`and` list: "(a.eq.1,and(b.lt.2,c.is.null))". */
function testLogic(row, expr, mode) {
  const inner = expr.replace(/^\(/, "").replace(/\)$/, "");
  const parts = splitTop(inner).map((part) => {
    const nested = part.match(/^(not\.)?(and|or)(\(.*\))$/s);
    if (nested) {
      const r = testLogic(row, nested[3], nested[2]);
      return nested[1] ? !r : r;
    }
    const m = part.match(/^([^.]+)\.(.+)$/s);
    return m ? test(row, m[1], m[2]) : false;
  });
  return mode === "and" ? parts.every(Boolean) : parts.some(Boolean);
}
const testOr = (row, expr) => testLogic(row, expr, "or");

const RESERVED = new Set(["select", "order", "limit", "offset", "columns", "on_conflict"]);

function applyFilters(rows, params) {
  let out = rows;
  for (const [k, v] of params) {
    if (RESERVED.has(k)) continue;
    if (k === "or") out = out.filter((r) => testOr(r, v));
    else if (k === "and") out = out.filter((r) => testLogic(r, v, "and"));
    else if (k.includes(".")) continue; // filters on embedded resources: applied by the embed
    else out = out.filter((r) => test(r, k, v));
  }
  return out;
}

function applyOrder(rows, order) {
  if (!order) return rows;
  const keys = order.split(",").map((part) => {
    const [col, dir = "asc", nulls] = part.split(".");
    const desc = dir === "desc";
    // Postgres: NULLS FIRST for DESC, NULLS LAST for ASC, unless stated.
    return { col: unquote(col), desc, nullsFirst: nulls ? nulls === "nullsfirst" : desc };
  });
  // Sort keys computed once per row: numbers as numbers, timestamps by value.
  const norm = (v) => (v === null || v === undefined ? null : typeof v === "number" ? v : timestampKey(v) ?? String(v));
  const decorated = rows.map((row) => ({ row, k: keys.map((k) => norm(row[k.col])) }));
  decorated.sort((a, b) => {
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const av = a.k[i];
      const bv = b.k[i];
      if (av === null && bv === null) continue;
      if (av === null) return k.nullsFirst ? -1 : 1;
      if (bv === null) return k.nullsFirst ? 1 : -1;
      const c = typeof av === "number" && typeof bv === "number" ? av - bv : String(av) < String(bv) ? -1 : String(av) > String(bv) ? 1 : 0;
      if (c === 0) continue;
      return k.desc ? -c : c;
    }
    return 0;
  });
  return decorated.map((d) => d.row);
}

/* ------------------------------------------------------------------ stub */

/**
 * @param {object} [opts]
 * @param {Record<string, any[]>} [opts.tables]
 * @param {Record<string, string>} [opts.tokens] bearer token -> auth uid
 * @param {Record<string, any>} [opts.objects] storage objects "bucket/path" -> { bytes, type }
 * @param {number} [opts.maxRows] rows per read at most (PostgREST max-rows; production is 1,000)
 * @param {number} [opts.port] fixed port (default: any free port)
 * @param {string | null} [opts.mediaFallback] public-object misses redirect here + path (dev only)
 * @param {boolean} [opts.quietLog] do not record requests in `log` (long-running dev server)
 * @param {boolean} [opts.cors] answer browsers from any origin (dev-offline: the SPA's own Supabase client)
 */
export async function startStubSupabase({ tables = {}, tokens = {}, objects = {}, maxRows = 1000, port = 0, mediaFallback = null, quietLog = false, cors = false } = {}) {
  const db = {};
  const seq = {};
  const log = [];
  const storage = { uploads: [], removed: [], objects: { ...objects } };
  // missingRpc: names of database functions to answer 404 for (tests fallbacks).
  // missingTables: table names to answer PGRST205 for.
  const state = { db, log, storage, tokens, failNext: null, missingRpc: null, missingTables: null, unique: null, maxRows };
  if (quietLog) log.push = () => 0;
  const nextId = (name) => {
    seq[name] = Math.max(seq[name] || 0, ...table(name).map((r) => Number(r.id) || 0)) + 1;
    return seq[name];
  };

  const table = (name) => (db[name] ||= []);
  const reset = (data) => {
    for (const k of Object.keys(db)) delete db[k];
    for (const [name, rows] of Object.entries(data || {})) {
      db[name] = rows.map((r) => ({ ...r }));
      seq[name] = Math.max(0, ...db[name].map((r) => Number(r.id) || 0));
    }
  };
  reset(tables);

  function resolveRel(parent, rel) {
    const fks = FK[parent] || {};
    if (fks[rel]) return { type: "one", col: rel, target: fks[rel] };
    const col = Object.keys(fks).find((c) => fks[c] === rel);
    if (col) return { type: "one", col, target: rel };
    const childFks = FK[rel] || {};
    const childCol = Object.keys(childFks).find((c) => childFks[c] === parent);
    if (childCol) return { type: "many", col: childCol, target: rel };
    throw new Error(`stub-supabase: no relation ${parent} -> ${rel}`);
  }

  /** Filters on an embedded resource: `alias.col=op.value` -> [[col, op.value]]. */
  function embedFilters(params, alias) {
    const out = [];
    if (!params) return out;
    for (const [k, v] of params) {
      if (k.startsWith(`${alias}.`) && !k.slice(alias.length + 1).includes(".")) out.push([k.slice(alias.length + 1), v]);
    }
    return out;
  }

  /** The embedded rows of `row` for one embed item, with its filters applied. */
  /** Rows of `target` grouped by String(col), built once per request (`ctx`). */
  function indexBy(target, col, ctx) {
    const key = `${target}.${col}`;
    let idx = ctx.get(key);
    if (!idx) {
      idx = new Map();
      for (const r of table(target)) {
        const k = String(r[col]);
        if (!idx.has(k)) idx.set(k, []);
        idx.get(k).push(r);
      }
      ctx.set(key, idx);
    }
    return idx;
  }

  function embedRows(tableName, row, item, params, ctx = new Map()) {
    const rel = resolveRel(tableName, item.rel);
    const filters = embedFilters(params, item.alias);
    const keep = (r) => filters.every(([col, expr]) => test(r, col, expr));
    if (rel.type === "one") {
      const v = row[rel.col];
      const target = v === null || v === undefined ? undefined : (indexBy(rel.target, "id", ctx).get(String(v)) || [])[0];
      return { rel, rows: target && keep(target) ? [target] : [] };
    }
    return { rel, rows: (indexBy(rel.target, rel.col, ctx).get(String(row.id)) || []).filter(keep) };
  }

  /** `!inner` embeds: keep a parent only when a matching embedded row exists (never duplicated). */
  function applyInner(tableName, rows, sel, params, ctx) {
    const inner = sel.filter((i) => i.kind === "embed" && i.inner);
    if (!inner.length) return rows;
    return rows.filter((row) => inner.every((item) => embedRows(tableName, row, item, params, ctx).rows.length > 0));
  }

  function project(tableName, row, sel, params, ctx = new Map()) {
    const out = {};
    for (const item of sel) {
      if (item.kind === "star") Object.assign(out, row);
      else if (item.kind === "col") out[item.alias] = row[item.col] ?? null;
    }
    for (const item of sel) {
      if (item.kind !== "embed") continue;
      const { rel, rows } = embedRows(tableName, row, item, params, ctx);
      if (rel.type === "one") out[item.alias] = rows[0] ? project(rel.target, rows[0], item.sub, null, ctx) : null;
      else out[item.alias] = rows.map((r) => project(rel.target, r, item.sub, null, ctx));
    }
    return out;
  }

  function trigger(name, row, isInsert) {
    const now = new Date().toISOString();
    if (name === "articles") {
      if (row.status !== undefined) {
        row.published = row.status === "published";
        if (row.published && !row.published_at) row.published_at = now;
      }
      row.last_edited = now;
      if (isInsert && !row.created_at) row.created_at = now;
    }
    if (isInsert && !row.created_at && name !== "articles") row.created_at = now;
    if (isInsert && name === "api_keys") row.is_revoked ??= false; // column default
  }

  function send(res, status, body, headers = {}) {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(body === undefined ? "" : JSON.stringify(body));
  }

  function rest(req, res, body, name, params) {
    const prefer = String(req.headers.prefer || "");
    const wantsObject = String(req.headers.accept || "").includes("vnd.pgrst.object");
    const returnRep = prefer.includes("return=representation");
    const sel = parseSelect(params.get("select") || "*");
    const rows = table(name);
    const ctx = new Map(); // per-request indexes for embeds
    log.push({ method: req.method, table: name, query: params.toString(), body });

    if (state.missingTables?.includes(name)) {
      return send(res, 404, { code: "PGRST205", message: `Could not find the table 'public.${name}' in the schema cache`, details: null, hint: null });
    }

    if (state.failNext && state.failNext.table === name && state.failNext.method === req.method) {
      const f = state.failNext;
      state.failNext = null;
      return send(res, f.status || 500, { code: "XX000", message: f.message || "stub failure", details: null, hint: null });
    }

    const finish = (result, status = 200) => {
      let projected = result.map((r) => project(name, r, sel, params, ctx));
      if (wantsObject) {
        if (projected.length !== 1) {
          return send(res, 406, {
            code: "PGRST116",
            details: `The result contains ${projected.length} rows`,
            hint: null,
            message: "JSON object requested, multiple (or no) rows returned",
          });
        }
        return send(res, status, projected[0]);
      }
      return send(res, status, projected);
    };

    if (req.method === "GET" || req.method === "HEAD") {
      let result = applyOrder(applyInner(name, applyFilters(rows, params), sel, params, ctx), params.get("order"));
      const total = result.length;
      const offset = Number(params.get("offset") || 0);
      if (prefer.includes("count=") && offset > total) {
        return send(res, 416, { code: "PGRST103", message: "Requested range not satisfiable", details: `An offset of ${offset} was requested, but there are only ${total} rows.`, hint: null });
      }
      const asked = params.has("limit") ? Number(params.get("limit")) : Infinity;
      // PostgREST's max-rows: no read returns more, whatever `limit` asks for.
      const limit = Math.min(asked, state.maxRows || Infinity);
      result = result.slice(offset, offset + limit);
      const range = { "content-range": `${result.length ? `${offset}-${offset + result.length - 1}` : "*"}/${prefer.includes("count=") ? total : "*"}` };
      if (req.method === "HEAD") {
        res.writeHead(200, range);
        return res.end();
      }
      if (wantsObject) return finish(result);
      res.writeHead(200, { "content-type": "application/json", ...range });
      return res.end(JSON.stringify(result.map((r) => project(name, r, sel, params, ctx))));
    }

    if (req.method === "POST") {
      const items = Array.isArray(body) ? body : [body];
      const repeated = (state.unique?.[name] || []).find((cols) => items.some((item) => rows.some((r) => cols.every((c) => same(r[c], item[c])))));
      if (repeated) {
        return send(res, 409, { code: "23505", message: `duplicate key value violates unique constraint "${name}_${repeated.join("_")}_key"`, details: null, hint: null });
      }
      const upsert = prefer.includes("resolution=merge-duplicates");
      const ignore = prefer.includes("resolution=ignore-duplicates");
      const key = params.get("on_conflict") || "id";
      const inserted = items.flatMap((item) => {
        const existing = (upsert || ignore) && item[key] !== undefined ? rows.find((r) => r[key] === item[key]) : undefined;
        if (existing && ignore) return [];
        if (existing) {
          Object.assign(existing, item);
          trigger(name, existing, false);
          return existing;
        }
        const row = { ...item };
        if (row.id === undefined) row.id = ++seq[name] || (seq[name] = 1);
        else seq[name] = Math.max(seq[name] || 0, Number(row.id) || 0);
        trigger(name, row, true);
        rows.push(row);
        return row;
      });
      if (!returnRep) return send(res, 201, undefined);
      return finish(inserted, 201);
    }

    if (req.method === "PATCH") {
      const matched = applyFilters(rows, params);
      for (const row of matched) {
        Object.assign(row, body);
        trigger(name, row, false);
      }
      if (!returnRep) return send(res, 204, undefined);
      return finish(matched);
    }

    if (req.method === "DELETE") {
      const matched = applyFilters(rows, params);
      db[name] = rows.filter((r) => !matched.includes(r));
      if (!returnRep) return send(res, 204, undefined);
      return finish(matched);
    }
    return send(res, 405, { message: "method" });
  }

  const server = http.createServer((req, res) => {
    if (cors) {
      res.setHeader("Access-Control-Allow-Origin", req.headers.origin || "*");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", req.headers["access-control-request-headers"] || "*");
      res.setHeader("Access-Control-Expose-Headers", "content-range");
      if (req.method === "OPTIONS") {
        res.writeHead(204);
        return res.end();
      }
    }
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const u = new URL(req.url, "http://stub");
      try {
        if (u.pathname.startsWith("/rest/v1/rpc/")) {
          // Database functions the API calls (see RPC below).
          const name = u.pathname.slice("/rest/v1/rpc/".length);
          const args = raw.length ? JSON.parse(raw.toString("utf8")) : {};
          log.push({ method: req.method, rpc: name, body: args });
          const fn = RPC[name];
          if (!fn || state.missingRpc?.includes(name)) {
            return send(res, 404, { code: "PGRST202", message: `Could not find the function public.${name}`, details: null, hint: null });
          }
          return send(res, 200, fn(args, table, nextId, db));
        }
        if (u.pathname.startsWith("/rest/v1/")) {
          const name = u.pathname.slice("/rest/v1/".length);
          const body = raw.length ? JSON.parse(raw.toString("utf8")) : undefined;
          return rest(req, res, body, name, u.searchParams);
        }
        if (u.pathname === "/auth/v1/user") {
          const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
          const uid = tokens[token];
          log.push({ method: req.method, auth: token ? "token" : "none" });
          if (!uid) return send(res, 401, { code: 401, msg: "invalid JWT" });
          return send(res, 200, { id: uid, aud: "authenticated", role: "authenticated", email: `${uid}@example.test` });
        }
        const up = u.pathname.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/);
        if (up && (req.method === "POST" || req.method === "PUT")) {
          const [, bucket, path] = up;
          const key = `${bucket}/${decodeURIComponent(path)}`;
          log.push({ method: req.method, storage: key });
          if (storage.objects[key] && req.method === "POST" && req.headers["x-upsert"] !== "true") {
            return send(res, 400, { statusCode: "409", error: "Duplicate", message: "The resource already exists" });
          }
          storage.objects[key] = { bytes: raw, type: req.headers["content-type"] };
          storage.uploads.push(key);
          return send(res, 200, { Key: key, Id: key });
        }
        const pub = u.pathname.match(/^\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/);
        if (pub && (req.method === "GET" || req.method === "HEAD")) {
          const obj = storage.objects[`${pub[1]}/${decodeURIComponent(pub[2])}`];
          if (!obj && mediaFallback && pub[1] === "article-images") {
            // dev-offline: photos are not in memory; send the browser to the
            // public /media URL of the live site (a plain GET).
            res.writeHead(302, { location: `${mediaFallback}${pub[2]}` });
            return res.end();
          }
          if (!obj) return send(res, 400, { statusCode: "404", error: "not_found", message: "Object not found" });
          res.writeHead(200, { "content-type": obj.type || "application/octet-stream", "content-length": String(obj.bytes.length) });
          return res.end(req.method === "HEAD" ? undefined : obj.bytes);
        }
        if (u.pathname.startsWith("/storage/v1/object/") && req.method === "DELETE") {
          storage.removed.push(u.pathname);
          return send(res, 200, []);
        }
        if (u.pathname.startsWith("/storage/v1/")) {
          storage.removed.push(`${req.method} ${u.pathname}`);
          return send(res, 200, []);
        }
        send(res, 404, { message: `stub: no route ${req.method} ${u.pathname}` });
      } catch (err) {
        send(res, 500, { message: String(err && err.message) });
      }
    });
  });
  await new Promise((r, j) => server.once("error", j).listen(port, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;

  return {
    url,
    db,
    log,
    storage,
    state,
    table,
    reset,
    close: () => new Promise((r) => server.close(r)),
  };
}
