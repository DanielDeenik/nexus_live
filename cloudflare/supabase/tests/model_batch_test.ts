// The model batch on an in-memory Postgres with the real migration: the schema check,
// how the tax drafter's warnings are merged, and nexus/model-batch taking a result from
// the Claude batch, checking it and applying it to the draft it was queued for.
// Everyone here is made up. Run: deno test --allow-read --allow-env --allow-net supabase/tests/model_batch_test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.6.0";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { schemaProblems } from "../functions/_shared/modelBatch.ts";
import { modelWarningsFrom, WARNINGS_TOOL, withModelWarnings } from "../functions/tax-agent/index.ts";
import { submit } from "../functions/model-batch/index.ts";

const here = new URL("../", import.meta.url);
const read = (path: string) => Deno.readTextFileSync(new URL(path, here));
const U = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const FILING = "55555555-5555-4555-8555-555555555555";
const REVIEW = "66666666-6666-4666-8666-666666666666";

async function world(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table profiles (id uuid primary key);
    create table app_config (key text primary key, value text not null, description text, updated_at timestamptz not null default now());
    insert into app_config (key, value) values ('llm.providers', '{"anthropic": {"kind": "anthropic", "key_env": "ANTHROPIC_API_KEY"}}');
    create table agent_configs (agent_id text primary key, llm_provider text, llm_model text, updated_at timestamptz);
    insert into agent_configs values ('tax_drafter', 'anthropic', 'm', now());
    create table agent_runs (id uuid primary key default gen_random_uuid(), user_id uuid not null references profiles(id),
      agent_id text not null references agent_configs(agent_id), trigger text not null check (trigger in ('cron','manual','upload','review_feedback')),
      status text not null default 'running', started_at timestamptz not null default now(), finished_at timestamptz, input_json jsonb,
      steps jsonb, metrics jsonb, error_message text);
    create table tax_filings (id uuid primary key, user_id uuid not null, status text not null, warnings jsonb);
    create table review_items (id uuid primary key, user_id uuid not null, status text not null, proposed jsonb);`);
  await db.query("insert into profiles values ($1), ($2)", [U, OTHER]);
  await db.exec(read("migrations/20261129000002_model_batch.sql"));
  await db.exec(read("migrations/20261129000004_model_batch_agents.sql"));
  const deterministic = JSON.stringify([{ code: "unverified_parameter", severity: "block", message: "Check vat.rubriek_map." },
    { code: "ai_old", severity: "info", message: "An earlier model note." }]);
  await db.query("insert into tax_filings values ($1, $2, 'needs_review', $3)", [FILING, U, deterministic]);
  await db.query("insert into review_items values ($1, $2, 'open', $3)", [REVIEW, U, JSON.stringify({ change: true, new_warnings: JSON.parse(deterministic) })]);
  return db;
}

async function job(db: PGlite, user: string, table: string, subject: string): Promise<string> {
  const r = await db.query<{ id: string }>(`insert into model_jobs (user_id, agent_id, kind, subject_table, subject_id, system_prompt, input, tool)
    values ($1, 'tax_drafter', 'tax_warnings', $2, $3, 'You review a tax computation.', '{}', $4) returning id`, [user, table, subject, JSON.stringify(WARNINGS_TOOL)]);
  return r.rows[0].id;
}

// The supabase-js calls nexus/model-batch makes, run with the service role against PGlite.
function service(db: PGlite): SupabaseClient {
  const from = (table: string) => {
    let op: "select" | "update" | "insert" = "select";
    let cols = "*";
    let values: Record<string, unknown> = {};
    let returning = "";
    const where: string[] = [];
    const params: unknown[] = [];
    const sqlFor = () => {
      const w = where.length ? ` where ${where.join(" and ")}` : "";
      if (op === "select") return `select ${cols} from ${table}${w}`;
      const enc = (v: unknown) => (v !== null && typeof v === "object" ? JSON.stringify(v) : v);
      if (op === "update") {
        const sets = Object.entries(values).map(([k, v]) => { params.push(enc(v)); return `${k} = $${params.length}`; });
        return `update ${table} set ${sets.join(", ")}${w}`;
      }
      const keys = Object.keys(values);
      const ph = keys.map((k) => { params.push(enc(values[k])); return `$${params.length}`; });
      return `insert into ${table} (${keys.join(", ")}) values (${ph.join(", ")})${returning ? ` returning ${returning}` : ""}`;
    };
    const exec = async () => {
      try { return { data: (await db.query(sqlFor(), params)).rows, error: null }; }
      catch (e) { return { data: null, error: { message: (e as Error).message } }; }
    };
    const one = async () => { const r = await exec(); return { data: r.data?.[0] ?? null, error: r.error }; };
    const q = {
      select(c: string) { if (op === "insert") returning = c; else cols = c; return q; },
      update(v: Record<string, unknown>) { op = "update"; values = v; return q; },
      insert(v: Record<string, unknown>) { op = "insert"; values = v; return q; },
      eq(c: string, v: unknown) { params.push(v); where.push(`${c} = $${params.length}`); return q; },
      maybeSingle: one,
      single: one,
      then(ok: (r: unknown) => unknown, bad?: (e: unknown) => unknown) { return exec().then(ok, bad); },
    };
    return q;
  };
  return { from } as unknown as SupabaseClient;
}

const warningsOf = async (db: PGlite) =>
  (await db.query<{ warnings: { code: string }[] }>("select warnings from tax_filings where id = $1", [FILING])).rows[0].warnings.map((w) => w.code);
const jobOf = async (db: PGlite, id: string) =>
  (await db.query<{ status: string; attempts: number; error: string | null }>("select status, attempts, error from model_jobs where id = $1", [id])).rows[0];

Deno.test("the schema check names each problem in a result", () => {
  const s = WARNINGS_TOOL.input_schema;
  assertEquals(schemaProblems({ warnings: [{ code: "x", severity: "warn", message: "m" }] }, s), []);
  assertEquals(schemaProblems({}, s), ["result.warnings is required"]);
  assertEquals(schemaProblems({ warnings: [{ code: "x", severity: "urgent", message: 3 }] }, s),
    ['result.warnings[0].severity must be one of "info", "warn", "block"', "result.warnings[0].message must be text"]);
  assertEquals(schemaProblems([], s), ["result must be an object"]);
});

Deno.test("model warnings are marked ai_, invalid ones dropped, and only the model's part is replaced", () => {
  const m = modelWarningsFrom({ warnings: [{ code: "dup", severity: "warn", message: "Check INV-002." }, { code: "x", severity: "loud", message: "no" }] });
  assertEquals(m, [{ code: "ai_dup", severity: "warn", message: "Check INV-002." }]);
  const merged = withModelWarnings([{ code: "unplaced", severity: "block", message: "b" }, { code: "ai_old", severity: "info", message: "o" }], m);
  assertEquals(merged.map((w) => w.code), ["unplaced", "ai_dup"]);
});

Deno.test("a valid result lands on the open draft, keeps the deterministic block, and logs a batch run", async () => {
  const db = await world();
  const id = await job(db, U, "tax_filings", FILING);
  const out = await submit(service(db), U, id, { warnings: [{ code: "holiday", severity: "warn", message: "28 Dec is a Canadian holiday." }] });
  assertEquals(out.status, 200);
  assertEquals(await warningsOf(db), ["unverified_parameter", "ai_holiday"]);
  assertEquals((await jobOf(db, id)).status, "done");
  const run = (await db.query<{ trigger: string; status: string }>("select trigger, status from agent_runs")).rows;
  assertEquals(run, [{ trigger: "batch", status: "succeeded" }]);
  await db.close();
});

Deno.test("a result that fails the schema changes nothing and the job stays pending with the reason", async () => {
  const db = await world();
  const id = await job(db, U, "tax_filings", FILING);
  const out = await submit(service(db), U, id, { warnings: [{ code: "x", severity: "urgent", message: "m" }] });
  assertEquals(out.status, 422);
  assertEquals(await warningsOf(db), ["unverified_parameter", "ai_old"]);
  const j = await jobOf(db, id);
  assertEquals([j.status, j.attempts], ["pending", 1]);
  assert(j.error?.includes("severity"));
  await db.close();
});

Deno.test("someone else's job, or one already answered, is refused", async () => {
  const db = await world();
  const id = await job(db, U, "tax_filings", FILING);
  assertEquals((await submit(service(db), OTHER, id, { warnings: [] })).status, 404);
  assertEquals((await submit(service(db), U, id, { warnings: [] })).status, 200);
  assertEquals((await submit(service(db), U, id, { warnings: [] })).status, 409);
  await db.close();
});

Deno.test("a draft decided before the result arrives is left alone and the job expires", async () => {
  const db = await world();
  const id = await job(db, U, "tax_filings", FILING);
  await db.query("update tax_filings set status = 'approved' where id = $1", [FILING]);
  const out = await submit(service(db), U, id, { warnings: [{ code: "late", severity: "info", message: "m" }] });
  assertEquals(out.status, 409);
  assertEquals(await warningsOf(db), ["unverified_parameter", "ai_old"]);
  assertEquals((await jobOf(db, id)).status, "expired");
  await db.close();
});

Deno.test("warnings for a change after approval go into the open review's proposal", async () => {
  const db = await world();
  const id = await job(db, U, "review_items", REVIEW);
  assertEquals((await submit(service(db), U, id, { warnings: [{ code: "diff", severity: "warn", message: "Say what changed." }] })).status, 200);
  const p = (await db.query<{ proposed: { change: boolean; new_warnings: { code: string }[] } }>("select proposed from review_items where id = $1", [REVIEW])).rows[0].proposed;
  assertEquals(p.change, true);
  assertEquals(p.new_warnings.map((w) => w.code), ["unverified_parameter", "ai_diff"]);
  await db.close();
});

Deno.test("the migration adds the batch provider once and keeps the existing ones", async () => {
  const db = await world();
  await db.exec(read("migrations/20261129000002_model_batch.sql"));
  const p = JSON.parse((await db.query<{ value: string }>("select value from app_config where key = 'llm.providers'")).rows[0].value);
  assertEquals(Object.keys(p).sort(), ["anthropic", "claude_batch"]);
  assertEquals(p.claude_batch.kind, "batch");
  await db.close();
});
