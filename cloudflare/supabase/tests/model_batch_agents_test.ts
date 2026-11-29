// The model batch for the agents that read documents, on an in-memory Postgres with the
// real migrations: the expense agent (receipts and uploaded sales invoices), the spend
// reader (order mail and receipt photos) and LinkedIn (screenshots) queue their reading
// with the stored file, never twice while one is waiting, and nexus/model-batch applies
// the batch's answer through the same checks and booking a direct call uses.
// Every shop, figure and file here is made up. Run: deno test --allow-read --allow-env --allow-net supabase/tests/model_batch_agents_test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.6.0";
import rows from "./tax_parameters_2026.json" with { type: "json" };
import { AgentRun } from "../functions/_shared/harness.ts";
import { loadConfig } from "../functions/_shared/config.ts";
import { loadCtx, processReceipt, processSalesInvoice } from "../functions/expense-agent/index.ts";
import { queueReading, reader } from "../functions/spend/index.ts";
import { importFile } from "../functions/linkedin/index.ts";
import { submit } from "../functions/model-batch/index.ts";
import { pgService, type Stored } from "./fixtures/pg_service.ts";

const here = new URL("../", import.meta.url);
const read = (path: string) => Deno.readTextFileSync(new URL(path, here));
const U = "11111111-1111-4111-8111-111111111111";

/** linkedin.* rows exactly as their migration seeds them. */
function linkedinSeed(): [string, string][] {
  const out: [string, string][] = [];
  for (const m of read("migrations/20261012000010_linkedin_insights.sql").matchAll(/\('(linkedin\.[a-z_]+)',\s*'((?:[^']|'')*)'/g)) {
    out.push([m[1], m[2].replace(/''/g, "'")]);
  }
  return out;
}

async function world(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table profiles (id uuid primary key);
    create table app_config (key text primary key, value text not null, description text, updated_at timestamptz not null default now());
    create table agent_configs (agent_id text primary key, system_prompt text, llm_provider text, llm_model text, max_tokens int, temperature numeric,
      enabled boolean default true, updated_at timestamptz);
    create table agent_runs (id uuid primary key default gen_random_uuid(), user_id uuid not null references profiles(id),
      agent_id text not null references agent_configs(agent_id), trigger text not null check (trigger in ('cron','manual','upload','review_feedback')),
      status text not null default 'running', started_at timestamptz not null default now(), finished_at timestamptz, input_json jsonb,
      steps jsonb, metrics jsonb, error_message text);
    create table tax_parameters (year int, key text, value jsonb, verified boolean);
    create table agent_knowledge_graph (agent_id text, user_id uuid, entry_type text, context_json jsonb, output_json jsonb, superseded_by uuid);
    create table expenses (id uuid primary key default gen_random_uuid(), user_id uuid not null, amount numeric, currency text, category text,
      description text, date date, source text, external_txn_id text, bank_txn_id text, status text, treatment text, business_use_pct numeric,
      vendor text, vendor_country text, amount_excl_vat numeric, vat_amount numeric, vat_rate numeric, vat_reclaimable boolean,
      vat_reverse_charge boolean, fx_rate_eur numeric, amount_eur numeric, invoice_number text, evidence_path text, evidence_hash text,
      confidence numeric, rationale text, agent_run_id uuid, asset_id uuid, updated_at timestamptz);
    create table review_items (id uuid primary key default gen_random_uuid(), user_id uuid not null, item_type text, item_id uuid,
      reason_codes jsonb, summary text, proposed jsonb, agent_run_id uuid, status text not null default 'open', decision jsonb, decided_at timestamptz);
    create table invoices (id uuid primary key default gen_random_uuid(), user_id uuid not null, invoice_number text, client text, amount numeric,
      currency text, issued_date date, due_date date, hours numeric, unit_rate numeric, period_start date, period_end date, client_country text,
      client_region text, vat_treatment text, vat_amount numeric, fx_rate_eur numeric, fx_rate_date date, amount_eur numeric, description text,
      source text, ingest_channel text, document_path text, review_state text, duplicate_of uuid, voided_at timestamptz,
      unique (user_id, invoice_number));
    create table nx_receipts (id uuid primary key default gen_random_uuid(), user_id uuid not null, source text not null check (source in ('gmail', 'photo')),
      external_id text not null, received_at timestamptz not null, kind text not null check (kind in ('order', 'apple', 'grocery', 'other')),
      merchant text, total numeric, currency text, order_date date, items jsonb not null default '[]', txn_id uuid,
      match_status text not null default 'unmatched', unique (user_id, source, external_id));
    create table li_imports (id uuid primary key default gen_random_uuid(), user_id uuid not null, sha256 text not null, kind text not null, path text not null,
      status text not null default 'running' check (status in ('running', 'succeeded', 'partial', 'failed')), period_from date, period_to date,
      counts jsonb not null default '{}', warnings jsonb not null default '[]', error text, agent_run_id uuid, imported_at timestamptz not null default now(),
      unique (user_id, sha256));
    create table li_profile_snapshots (id uuid primary key default gen_random_uuid(), user_id uuid not null, kind text not null, source_sha256 text not null,
      period_label text, period_days int, period_from date, period_to date, total int, details jsonb not null default '{}', import_id uuid,
      unique (user_id, kind, source_sha256));`);
  await db.query("insert into profiles values ($1)", [U]);
  const cfg: [string, string][] = [
    ["llm.providers", '{"anthropic": {"kind": "anthropic", "key_env": "ANTHROPIC_API_KEY"}}'],
    ["expense_agent.categories", '["software", "office", "uncategorised"]'],
    ["expense_agent.review_categories", '["gifts"]'],
    ["expense_agent.auto_book_min_confidence", "0.90"],
    ["expense_agent.auto_book_max_amount_eur", "250"],
    ["expense_agent.amount_tolerance_eur", "0.05"],
    ["expense_agent.bank_match_window_days", "4"],
    ["expense_agent.extract_attempts", "2"],
    ["expense_agent.sales_invoice_prompt", "You read a sales invoice the owner issued."],
    ["fx.default_payment_lag_days", "30"],
    ["locale.primary_region", "NL"],
    ["integrations.fx_api_base", "https://fx.example.test"],
    ["storage.documents_bucket", "receipts"],
    ["linkedin.upsert_chunk", "500"],
    ["linkedin.max_import_bytes", "1000000"],
    ["linkedin.screenshot_instruction", "Read the profile analytics page."],
    ...linkedinSeed().filter(([k]) => !["linkedin.upsert_chunk", "linkedin.max_import_bytes", "linkedin.screenshot_instruction"].includes(k)),
  ];
  for (const [k, v] of cfg) await db.query("insert into app_config (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value", [k, v]);
  for (const a of ["expense", "spend_reader", "linkedin", "tax_drafter"]) {
    await db.query("insert into agent_configs values ($1, $2, 'anthropic', 'm', 1024, 0, true, now())", [a, `You are the ${a} agent.`]);
  }
  for (const r of rows as { year: number; key: string; value: unknown; verified: boolean }[]) {
    await db.query("insert into tax_parameters values ($1, $2, $3, $4)", [r.year, r.key, JSON.stringify(r.value), r.verified]);
  }
  await db.exec(read("migrations/20261129000002_model_batch.sql"));
  await db.exec(read("migrations/20261129000004_model_batch_agents.sql"));
  return db;
}

type JobRow = { id: string; kind: string; status: string; attempts: number; files: { bucket: string; path: string; media_type: string }[]; context: Record<string, unknown>; input: string };
const jobs = async (db: PGlite) =>
  (await db.query<JobRow>("select id, kind, status, attempts, files, context, input from model_jobs order by created_at")).rows;

const pdf = new TextEncoder().encode("%PDF-1.4 a made-up receipt");
const mailDoc = () => ({
  source: "gmail" as const, external_id: "gmail:m-001:a-1", received_at: "2026-11-20T09:30:00Z", title: "Your receipt",
  text: "Thank you for your order.", file: { bytes: pdf, mediaType: "application/pdf", name: "receipt.pdf" },
});
const reading = {
  is_business_document: true, vendor: "Paperworks", vendor_country: "NL", invoice_number: "PW-1", date: "2026-11-19", currency: "EUR",
  total: 24.2, amount_excl_vat: 20, vat_amount: 4.2, vat_rate: 0.21, vat_shown_on_document: true, description: "Printer paper",
  category: "office", treatment: "fully_deductible", business_use_pct: 1, asset_class: null, confidence: 0.97, rationale: "An office supply.",
};

Deno.test("the migration moves the three agents to the batch, adds job files and context, and allows a queued import", async () => {
  const db = await world();
  await db.exec(read("migrations/20261129000004_model_batch_agents.sql"));
  const agents = (await db.query<{ agent_id: string; llm_provider: string }>("select agent_id, llm_provider from agent_configs order by agent_id")).rows;
  assertEquals(agents, [
    { agent_id: "expense", llm_provider: "claude_batch" }, { agent_id: "linkedin", llm_provider: "claude_batch" },
    { agent_id: "spend_reader", llm_provider: "claude_batch" }, { agent_id: "tax_drafter", llm_provider: "claude_batch" },
  ]);
  const keys = (await db.query<{ key: string }>("select key from app_config where key like 'mcp.model_job%' order by key")).rows.map((r) => r.key);
  assertEquals(keys, ["mcp.model_job_file_url_seconds", "mcp.model_job_inline_max_bytes", "mcp.model_jobs_max"]);
  await db.query("insert into li_imports (user_id, sha256, kind, path, status) values ($1, 'x', 'screenshot', 'p', 'queued')", [U]);
  await db.close();
});

Deno.test("a receipt is stored and queued once with its file, and the batch's reading is booked with that evidence", async () => {
  const db = await world();
  const files: Stored = new Map();
  const svc = pgService(db, files);
  const ctx = await loadCtx(svc);
  assert(ctx.batch);
  const run = await AgentRun.start(svc, U, "expense", "cron", {});
  await processReceipt(ctx, run, U, mailDoc());
  await processReceipt(ctx, run, U, mailDoc());
  const [j, ...more] = await jobs(db);
  assertEquals(more.length, 0, "the second run leaves the waiting document alone");
  assertEquals([run.metrics.model_jobs_queued, run.metrics.model_jobs_waiting], [1, 1]);
  assertEquals([j.kind, j.status, j.files.length, j.files[0].media_type], ["expense_receipt", "pending", 1, "application/pdf"]);
  assert(files.has(`receipts/${j.files[0].path}`), "the file is in the documents bucket before the job is queued");
  assert(j.files[0].path.startsWith(`${U}/2026/`));
  assertEquals(JSON.parse(j.input).email_text, "Thank you for your order.");

  const out = await submit(svc, U, j.id, reading);
  assertEquals(out.status, 200);
  const exp = (await db.query<{ status: string; evidence_path: string; vendor: string; external_txn_id: string }>("select status, evidence_path, vendor, external_txn_id from expenses")).rows;
  assertEquals(exp, [{ status: "booked", evidence_path: j.files[0].path, vendor: "Paperworks", external_txn_id: "gmail:m-001:a-1" }]);
  assertEquals((await jobs(db))[0].status, "done");
  const batchRun = (await db.query<{ agent_id: string; trigger: string }>("select agent_id, trigger from agent_runs where trigger = 'batch'")).rows;
  assertEquals(batchRun, [{ agent_id: "expense", trigger: "batch" }]);

  // The next daily run finds the booked document and queues nothing.
  const next = await AgentRun.start(svc, U, "expense", "cron", {});
  await processReceipt(ctx, next, U, mailDoc());
  assertEquals([next.metrics.duplicates, (await jobs(db)).length], [1, 1]);
  await db.close();
});

Deno.test("a reading that fails the receipt check writes nothing and the job stays pending with the reason", async () => {
  const db = await world();
  const svc = pgService(db);
  const ctx = await loadCtx(svc);
  await processReceipt(ctx, await AgentRun.start(svc, U, "expense", "cron", {}), U, mailDoc());
  const [j] = await jobs(db);
  const out = await submit(svc, U, j.id, { ...reading, date: "19 November 2026" });
  assertEquals(out.status, 422);
  assertEquals((await db.query("select 1 from expenses")).rows.length, 0);
  const after = (await jobs(db))[0];
  assertEquals([after.status, after.attempts], ["pending", 1]);
  await db.close();
});

Deno.test("a receipt booked another way before the reading arrives is left alone and the job expires", async () => {
  const db = await world();
  const svc = pgService(db);
  const ctx = await loadCtx(svc);
  await processReceipt(ctx, await AgentRun.start(svc, U, "expense", "cron", {}), U, mailDoc());
  const [j] = await jobs(db);
  await db.query("insert into expenses (user_id, external_txn_id, status) values ($1, 'gmail:m-001:a-1', 'booked')", [U]);
  assertEquals((await submit(svc, U, j.id, reading)).status, 409);
  assertEquals((await jobs(db))[0].status, "expired");
  assertEquals((await db.query("select 1 from expenses")).rows.length, 1);
  await db.close();
});

Deno.test("a discarded document is not queued again on the next run", async () => {
  const db = await world();
  const svc = pgService(db);
  const ctx = await loadCtx(svc);
  await processReceipt(ctx, await AgentRun.start(svc, U, "expense", "cron", {}), U, mailDoc());
  const [j] = await jobs(db);
  assertEquals((await submit(svc, U, j.id, { ...reading, is_business_document: false, confidence: 0.99 })).status, 200);
  assertEquals((await db.query("select 1 from expenses")).rows.length, 0);
  const next = await AgentRun.start(svc, U, "expense", "cron", {});
  await processReceipt(ctx, next, U, mailDoc());
  assertEquals([next.metrics.model_jobs_waiting, (await jobs(db)).length], [1, 1]);
  await db.close();
});

Deno.test("an uploaded sales invoice is queued with its file and its reading lands in income for review", async () => {
  const db = await world();
  const files: Stored = new Map();
  const svc = pgService(db, files);
  const ctx = await loadCtx(svc);
  const path = `${U}/uploads/inv-007.pdf`;
  files.set(`receipts/${path}`, { bytes: pdf, type: "application/pdf" });
  const doc = { source: "upload" as const, external_id: `upload:${path}`, received_at: "2026-11-21T08:00:00Z", title: "inv-007.pdf", file: { bytes: pdf, mediaType: "application/pdf", name: path } };
  await processSalesInvoice(ctx, await AgentRun.start(svc, U, "expense", "upload", {}), U, doc, path);
  const [j] = await jobs(db);
  assertEquals([j.kind, j.files[0].path], ["expense_sales_invoice", path]);
  const bad = await submit(svc, U, j.id, { invoice_number: "INV-007", issued_date: "2026-11-01", client: "Example Client Ltd", currency: "EUR", amount: 0, confidence: 0.9 });
  assertEquals(bad.status, 422);
  const ok = await submit(svc, U, j.id, { invoice_number: "INV-007", issued_date: "2026-11-01", client: "Example Client Ltd", client_country: "DE", currency: "EUR", amount: 1000, confidence: 0.5 });
  assertEquals(ok.status, 200);
  const inv = (await db.query<{ invoice_number: string; review_state: string; document_path: string }>("select invoice_number, review_state, document_path from invoices")).rows;
  assertEquals(inv, [{ invoice_number: "INV-007", review_state: "needs_review", document_path: path }]);
  const rev = (await db.query<{ item_type: string; reason_codes: string[] }>("select item_type, reason_codes from review_items")).rows;
  assertEquals(rev, [{ item_type: "invoice_anomaly", reason_codes: ["low_confidence"] }]);
  await db.close();
});

Deno.test("an order mail reading is queued once and lands in nx_receipts, an Apple mail as Apple", async () => {
  const db = await world();
  const svc = pgService(db);
  const rd = await reader(svc);
  assert(rd.batch);
  const c = { source: "gmail" as const, external_id: "m-apple-1", received_at: "2026-11-22T07:00:00Z", apple: true };
  const id = await queueReading(svc, U, rd, ["bread"], "From: a store\nSubject: Your receipt", [], c);
  assert(id);
  assertEquals(await queueReading(svc, U, rd, ["bread"], "again", [], c), null);
  const out = await submit(svc, U, id!, {
    kind: "other", merchant: "A store", total: 2.99, currency: "eur", date: "2026-11-22",
    items: [{ name: "Cloud storage", amount: 2.99, staple: false, period: "monthly", renews_on: "2026-12-22" }],
  });
  assertEquals(out.status, 200);
  const r = (await db.query<{ kind: string; merchant: string; currency: string; match_status: string }>("select kind, merchant, currency, match_status from nx_receipts")).rows;
  assertEquals(r, [{ kind: "apple", merchant: "Apple", currency: "EUR", match_status: "unmatched" }]);
  await db.close();
});

Deno.test("a receipt photo is queued with the stored photo and its reading lands as a photo receipt", async () => {
  const db = await world();
  const svc = pgService(db);
  const rd = await reader(svc);
  const path = `${U}/photos/till-1.jpg`;
  const id = await queueReading(svc, U, rd, ["bread"], JSON.stringify({ receipt_photo: path }),
    [{ bucket: "receipts", path, media_type: "image/jpeg" }], { source: "photo", external_id: path, received_at: "2026-11-23T18:00:00Z", apple: false });
  const [j] = await jobs(db);
  assertEquals([j.kind, j.files[0].path], ["spend_reading", path]);
  assertEquals((await submit(svc, U, id!, { kind: "grocery", merchant: "Corner Market", total: 12.4, currency: "EUR", date: "2026-11-23", items: [{ name: "Bread", amount: 2.4, staple: true }] })).status, 200);
  const r = (await db.query<{ source: string; kind: string; order_date: string }>("select source, kind, order_date::text from nx_receipts")).rows;
  assertEquals(r, [{ source: "photo", kind: "grocery", order_date: "2026-11-23" }]);
  await db.close();
});

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const views = {
  kind: "views", period_label: "Past 90 days", period_days: 90, total: 120, change_pct: 5,
  viewer_titles: [{ label: "Engineer", count: 3 }], viewer_companies: [], viewer_locations: [], appeared_where: [], keywords: [],
  searcher_companies: [], searcher_titles: [],
};

Deno.test("a LinkedIn screenshot import waits as queued and the batch's reading becomes its snapshot", async () => {
  const db = await world();
  const files: Stored = new Map();
  const svc = pgService(db, files);
  const path = `${U}/uploads/views.png`;
  files.set(`receipts/${path}`, { bytes: png, type: "image/png" });
  const cfg = await loadConfig(svc);
  const first = await importFile(svc, cfg, U, path, "profile_views");
  assertEquals(first.status, "queued");
  await importFile(svc, cfg, U, path, "profile_views");
  const js = await jobs(db);
  assertEquals(js.length, 1, "importing the same file again does not queue it twice");
  assertEquals([js[0].kind, js[0].files[0].media_type, js[0].context.hint], ["linkedin_screenshot", "image/png", "views"]);
  assertEquals((await db.query<{ status: string }>("select status from li_imports")).rows, [{ status: "queued" }]);

  assertEquals((await submit(svc, U, js[0].id, views)).status, 200);
  assertEquals((await db.query<{ status: string }>("select status from li_imports")).rows, [{ status: "succeeded" }]);
  const snap = (await db.query<{ kind: string; total: number; period_days: number }>("select kind, total, period_days from li_profile_snapshots")).rows;
  assertEquals(snap, [{ kind: "views", total: 120, period_days: 90 }]);
  await db.close();
});

Deno.test("a screenshot reading for an import no longer queued is refused as stale", async () => {
  const db = await world();
  const files: Stored = new Map();
  const svc = pgService(db, files);
  const path = `${U}/uploads/search.png`;
  files.set(`receipts/${path}`, { bytes: png, type: "image/png" });
  await importFile(svc, await loadConfig(svc), U, path, "search_appearances");
  await db.query("update li_imports set status = 'failed'");
  const [j] = await jobs(db);
  assertEquals((await submit(svc, U, j.id, { ...views, kind: "search" })).status, 409);
  assertEquals((await db.query("select 1 from li_profile_snapshots")).rows.length, 0);
  await db.close();
});
