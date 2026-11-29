// The supabase-js calls the agents make with the service role, run against PGlite:
// select (with an exact head count), insert, update, delete and upsert, the filters
// the agents use, and an in-memory storage bucket. Objects and arrays are sent as
// JSON, so test tables keep lists in jsonb columns.
import type { PGlite } from "npm:@electric-sql/pglite@0.6.0";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export type Stored = Map<string, { bytes: Uint8Array; type: string }>;

export function pgService(db: PGlite, files: Stored = new Map()): SupabaseClient {
  const from = (table: string) => {
    let op: "select" | "update" | "insert" | "delete" | "upsert" = "select";
    let cols = "*";
    let head = false;
    let rows: Record<string, unknown>[] = [];
    let values: Record<string, unknown> = {};
    let returning = "";
    let conflict = "";
    let ignore = false;
    let tail = "";
    const where: string[] = [];
    const params: unknown[] = [];
    const p = (v: unknown) => { params.push(v !== null && typeof v === "object" ? JSON.stringify(v) : v); return `$${params.length}`; };
    const sqlFor = () => {
      const w = where.length ? ` where ${where.join(" and ")}` : "";
      const ret = returning ? ` returning ${returning}` : "";
      if (op === "select") return head ? `select count(*)::int as count from ${table}${w}` : `select ${cols} from ${table}${w}${tail}`;
      if (op === "delete") return `delete from ${table}${w}`;
      if (op === "update") return `update ${table} set ${Object.entries(values).map(([k, v]) => `${k} = ${p(v)}`).join(", ")}${w}${ret}`;
      const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
      const tuples = rows.map((r) => `(${keys.map((k) => (k in r ? p(r[k]) : "default")).join(", ")})`).join(", ");
      const on = op === "upsert"
        ? ` on conflict (${conflict}) ${ignore ? "do nothing" : `do update set ${keys.map((k) => `${k} = excluded.${k}`).join(", ")}`}`
        : "";
      return `insert into ${table} (${keys.join(", ")}) values ${tuples}${on}${ret}`;
    };
    const exec = async () => {
      try {
        const res = (await db.query<Record<string, unknown>>(sqlFor(), params)).rows;
        if (head) return { data: null, count: (res[0]?.count as number) ?? 0, error: null };
        return { data: res, count: null, error: null };
      } catch (e) {
        return { data: null, count: null, error: { message: (e as Error).message, code: (e as { code?: string }).code } };
      }
    };
    const filter = (sql: string) => { where.push(sql); return q; };
    const q = {
      select(c = "*", o?: { count?: string; head?: boolean }) {
        if (op === "select") { cols = c; head = !!o?.head; } else returning = c;
        return q;
      },
      insert(v: Record<string, unknown> | Record<string, unknown>[]) { op = "insert"; rows = Array.isArray(v) ? v : [v]; return q; },
      upsert(v: Record<string, unknown> | Record<string, unknown>[], o: { onConflict: string; ignoreDuplicates?: boolean }) {
        op = "upsert"; rows = Array.isArray(v) ? v : [v]; conflict = o.onConflict; ignore = !!o.ignoreDuplicates; return q;
      },
      update(v: Record<string, unknown>) { op = "update"; values = v; return q; },
      delete() { op = "delete"; return q; },
      eq: (c: string, v: unknown) => filter(`${c} = ${p(v)}`),
      neq: (c: string, v: unknown) => filter(`${c} <> ${p(v)}`),
      gte: (c: string, v: unknown) => filter(`${c} >= ${p(v)}`),
      lte: (c: string, v: unknown) => filter(`${c} <= ${p(v)}`),
      lt: (c: string, v: unknown) => filter(`${c} < ${p(v)}`),
      in: (c: string, vs: unknown[]) => { params.push(vs); return filter(`${c} = any($${params.length})`); },
      is: (c: string, v: null) => filter(`${c} is ${v === null ? "null" : String(v)}`),
      not: (c: string, o: string, v: null) => filter(`${c} ${o} not ${v === null ? "null" : String(v)}`),
      contains: (c: string, v: unknown) => filter(`${c} @> ${p(v)}::jsonb`),
      order(c: string, o?: { ascending?: boolean }) { tail += `${tail.includes("order by") ? "," : " order by"} ${c} ${o?.ascending === false ? "desc" : "asc"}`; return q; },
      limit(n: number) { tail += ` limit ${n}`; return q; },
      range(a: number, b: number) { tail += ` offset ${a} limit ${b - a + 1}`; return q; },
      async maybeSingle() { const r = await exec(); return { data: r.data?.[0] ?? null, error: r.error }; },
      async single() {
        const r = await exec();
        if (r.error) return { data: null, error: r.error };
        return r.data?.length ? { data: r.data[0], error: null } : { data: null, error: { message: "no rows" } };
      },
      then(ok: (r: unknown) => unknown, bad?: (e: unknown) => unknown) { return exec().then(ok, bad); },
    };
    return q;
  };
  const storage = {
    from: (bucket: string) => ({
      upload(path: string, bytes: Uint8Array, o?: { contentType?: string }) {
        files.set(`${bucket}/${path}`, { bytes, type: o?.contentType ?? "application/octet-stream" });
        return Promise.resolve({ data: { path }, error: null });
      },
      download(path: string) {
        const f = files.get(`${bucket}/${path}`);
        return Promise.resolve(f ? { data: new Blob([f.bytes as BlobPart], { type: f.type }), error: null } : { data: null, error: { message: "Object not found" } });
      },
      createSignedUrl(path: string, seconds: number) {
        return Promise.resolve(files.has(`${bucket}/${path}`)
          ? { data: { signedUrl: `https://storage.example.test/${bucket}/${path}?expires_in=${seconds}` }, error: null }
          : { data: null, error: { message: "Object not found" } });
      },
    }),
  };
  return { from, storage } as unknown as SupabaseClient;
}
