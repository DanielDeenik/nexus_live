// Every expense reviewed and tagged, on an in-memory Postgres with the real migration: lines
// from review.every_line_from come in as needs_review whatever rule filed them, older lines and
// own transfers are left alone, the queue keeps a line until it is confirmed with a tag in the
// done dimension, and confirming refuses lines without that tag. Everyone here is made up.
// Run: deno test --allow-read --allow-env supabase/tests/review_every_line_test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.6.0";

const here = new URL("../", import.meta.url);
const read = (path: string) => Deno.readTextFileSync(new URL(path, here));
const U = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

async function world(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table app_config (key text primary key, value text not null, description text, updated_at timestamptz not null default now());
    create table nx_transactions (id uuid primary key default gen_random_uuid(), user_id uuid not null, booked_on date not null,
      amount numeric not null, currency text not null default 'EUR', merchant text, payee text, category text, class text,
      is_own_transfer boolean not null default false, rule_id uuid, review_status text not null default 'auto');
    create table nx_line_tags (id uuid primary key default gen_random_uuid(), user_id uuid not null, txn_id uuid not null,
      dimension text not null, value text not null, source text not null default 'hand');
    alter table nx_transactions enable row level security;
    create policy own on nx_transactions for all using (user_id = auth.uid());
    alter table nx_line_tags enable row level security;
    create policy own on nx_line_tags for all using (user_id = auth.uid());
    grant usage on schema public, auth to authenticated;
    grant select, insert, update on nx_transactions, nx_line_tags to authenticated;
    grant select on app_config to authenticated;`);
  // Before the migration: two rule-filed lines from November, one from October, an own transfer, income.
  await db.query(`insert into nx_transactions (user_id, booked_on, amount, merchant, category, review_status) values
    ($1, '2026-11-03', -42.10, 'Albert Heijn 1234', 'Food luxury', 'auto'),
    ($1, '2026-11-04', -9.99, 'Spotify', 'Subscriptions', 'confirmed'),
    ($1, '2026-10-30', -55.00, 'Albert Heijn 1234', 'Groceries', 'auto'),
    ($1, '2026-11-05', 2500.00, 'Client', 'Income', 'auto'),
    ($2, '2026-11-06', -12.00, 'Jumbo', 'Groceries', 'auto')`, [U, OTHER]);
  await db.query(`insert into nx_transactions (user_id, booked_on, amount, merchant, category, is_own_transfer, review_status)
    values ($1, '2026-11-07', -1000, 'Savings', 'Transfer', true, 'auto')`, [U]);
  await db.exec(read("migrations/20261129000003_review_every_line.sql"));
  return db;
}

async function asUser<T>(db: PGlite, user: string, sql: string, params: unknown[] = []): Promise<T[]> {
  return await db.transaction(async (tx) => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
    return (await tx.query<T>(sql, params)).rows;
  });
}

const statusOf = async (db: PGlite, merchant: string, date: string) =>
  (await db.query<{ review_status: string }>("select review_status from nx_transactions where merchant = $1 and booked_on = $2", [merchant, date])).rows[0].review_status;

Deno.test("from the start date every outgoing line needs review; older lines, income, own transfers and decisions stay", async () => {
  const db = await world();
  assertEquals(await statusOf(db, "Albert Heijn 1234", "2026-11-03"), "needs_review");
  assertEquals(await statusOf(db, "Albert Heijn 1234", "2026-10-30"), "auto");
  assertEquals(await statusOf(db, "Client", "2026-11-05"), "auto");
  assertEquals(await statusOf(db, "Savings", "2026-11-07"), "auto");
  assertEquals(await statusOf(db, "Spotify", "2026-11-04"), "confirmed");
  await db.close();
});

Deno.test("a new line filed by a rule, or a reclassify, still lands in review", async () => {
  const db = await world();
  await db.query(`insert into nx_transactions (user_id, booked_on, amount, merchant, category, review_status)
    values ($1, '2026-11-28', -18.40, 'Albert Heijn 99', 'Food luxury', 'auto')`, [U]);
  assertEquals(await statusOf(db, "Albert Heijn 99", "2026-11-28"), "needs_review");
  await db.query("update nx_transactions set review_status = 'auto', category = 'Groceries' where merchant = 'Albert Heijn 99'");
  assertEquals(await statusOf(db, "Albert Heijn 99", "2026-11-28"), "needs_review");
  await db.close();
});

Deno.test("the queue keeps a line until it is confirmed with a worth tag, and shows only your own", async () => {
  const db = await world();
  const queue = () => asUser<{ merchant: string; tags: Record<string, string> }>(db, U, "select merchant, tags from nx_review_queue()");
  // Spotify is confirmed but has no worth tag yet, so it is still open.
  assertEquals((await queue()).map((r) => r.merchant), ["Albert Heijn 1234", "Spotify"]);
  const ah = (await db.query<{ id: string }>("select id from nx_transactions where merchant = 'Albert Heijn 1234' and booked_on = '2026-11-03'")).rows[0].id;

  // Confirming without the tag is refused for that line.
  const first = (await asUser<{ r: { confirmed: number; missing_tag: string[] } }>(db, U, "select nx_confirm_lines($1) as r", [[ah]]))[0].r;
  assertEquals(first.confirmed, 0);
  assertEquals(first.missing_tag, [ah]);

  await db.query("insert into nx_line_tags (user_id, txn_id, dimension, value) values ($1, $2, 'worth', 'want')", [U, ah]);
  assertEquals((await queue()).find((r) => r.merchant === "Albert Heijn 1234")?.tags, { worth: "want" });
  const second = (await asUser<{ r: { confirmed: number } }>(db, U, "select nx_confirm_lines($1) as r", [[ah]]))[0].r;
  assertEquals(second.confirmed, 1);
  assertEquals((await queue()).map((r) => r.merchant), ["Spotify"]);
  await db.close();
});

Deno.test("you cannot confirm someone else's line", async () => {
  const db = await world();
  const jumbo = (await db.query<{ id: string }>("select id from nx_transactions where merchant = 'Jumbo'")).rows[0].id;
  await db.query("insert into nx_line_tags (user_id, txn_id, dimension, value) values ($1, $2, 'worth', 'need')", [OTHER, jumbo]);
  const r = (await asUser<{ r: { confirmed: number } }>(db, U, "select nx_confirm_lines($1) as r", [[jumbo]]))[0].r;
  assertEquals(r.confirmed, 0);
  assertEquals(await statusOf(db, "Jumbo", "2026-11-06"), "needs_review");
  await db.close();
});

Deno.test("an empty start date turns it off", async () => {
  const db = await world();
  await db.query("update app_config set value = '' where key = 'review.every_line_from'");
  await db.query(`insert into nx_transactions (user_id, booked_on, amount, merchant, review_status) values ($1, '2026-11-29', -5, 'Kiosk', 'auto')`, [U]);
  assertEquals(await statusOf(db, "Kiosk", "2026-11-29"), "auto");
  assertEquals((await asUser(db, U, "select * from nx_review_queue()")).length, 0);
  await db.close();
});
