// Plan ahead: when each holiday or bigger cost fits. Made-up figures, in an in-memory Postgres,
// running nx_plan_ahead_fit and nx_plan_ahead_months exactly as their migration defines them.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.6.0";

const migration = Deno.readTextFileSync(new URL("../migrations/20261216000001_plan_ahead.sql", import.meta.url));

function pick(re: RegExp, what: string): string {
  const hit = migration.match(re);
  if (!hit) throw new Error(`${what} not found in its migration`);
  return hit[0];
}
const fitSql = pick(/create or replace function public\.nx_plan_ahead_fit\([\s\S]*?end \$\$;/, "nx_plan_ahead_fit");
const monthsSql = pick(/create or replace function public\.nx_plan_ahead_months\([\s\S]*?\n\$\$;/, "nx_plan_ahead_months");

// deno-lint-ignore no-explicit-any
type Json = any;

async function run(sql: string, args: unknown[]): Promise<Json> {
  const db = new PGlite();
  await db.exec(fitSql);
  await db.exec(monthsSql);
  const out = (await db.query<{ j: Json }>(sql, args.map((a) => typeof a === "number" ? a : JSON.stringify(a)))).rows[0].j;
  await db.close();
  return out;
}

const fit = (start: number, months: Json[], buffer: number, costs: Json[]) =>
  run("select public.nx_plan_ahead_fit($1::numeric, $2::jsonb, $3::numeric, $4::jsonb) as j", [start, months, buffer, costs]);

// Six months: this month a payment lands, then 1000 left over each month except a thin third month.
const months = [
  { month: "2027-01", in_eur: 3000, living_eur: 0, invest_eur: 0 },
  { month: "2027-02", in_eur: 4000, living_eur: 2000, invest_eur: 1000 },
  { month: "2027-03", in_eur: 1000, living_eur: 2000, invest_eur: 1000 },
  { month: "2027-04", in_eur: 4000, living_eur: 2000, invest_eur: 1000 },
  { month: "2027-05", in_eur: 4000, living_eur: 2000, invest_eur: 1000 },
  { month: "2027-06", in_eur: 4000, living_eur: 2000, invest_eur: 1000 },
];

Deno.test("free money runs on from free to spend now; room never takes a later month below the buffer", async () => {
  const out = await fit(-1000, months, 500, []);
  // Free: -1000+3000=2000, 3000, 1000, 2000, 3000, 4000.
  assertEquals(out.months.map((m: Json) => m.free_eur), [2000, 3000, 1000, 2000, 3000, 4000]);
  // Room: least free from that month on, less 500: the thin March holds Jan and Feb back.
  assertEquals(out.months.map((m: Json) => m.room_eur), [500, 500, 500, 1500, 2500, 3500]);
  assertEquals(out.costs, []);
});

Deno.test("a cost with no month wanted is paid the first month it fits", async () => {
  const out = await fit(-1000, months, 500, [{ id: "a", amount_eur: 2000, wanted_month: null }]);
  assertEquals(out.costs[0], { id: "a", state: "fits", fits_from: "2027-05", paid_in: "2027-05", wanted_after_horizon: false, invest_cut_eur: null });
  assertEquals(out.months.map((m: Json) => m.planned_eur), [0, 0, 0, 0, 2000, 0]);
  assertEquals(out.months.map((m: Json) => m.free_eur), [2000, 3000, 1000, 2000, 1000, 2000]);
});

Deno.test("a cost that fits before the month wanted is paid in the month wanted", async () => {
  const out = await fit(-1000, months, 500, [{ id: "a", amount_eur: 400, wanted_month: "2027-04" }]);
  assertEquals([out.costs[0].state, out.costs[0].fits_from, out.costs[0].paid_in], ["fits", "2027-01", "2027-04"]);
});

Deno.test("a cost wanted too early says when it fits, and how much less to invest a month to have it then", async () => {
  const out = await fit(-1000, months, 500, [{ id: "a", amount_eur: 2000, wanted_month: "2027-04" }]);
  const c = out.costs[0];
  assertEquals([c.state, c.fits_from, c.paid_in], ["later", "2027-05", "2027-05"]);
  // From April on the least free is 2000 (April), so 2000+500-2000 = 500 short over Feb, Mar and Apr: 167 a month.
  assertEquals(c.invest_cut_eur, 167);
});

Deno.test("costs are served in order: the first takes the room, the next waits for more", async () => {
  const out = await fit(-1000, months, 500, [
    { id: "a", amount_eur: 1500, wanted_month: "2027-04" },
    { id: "b", amount_eur: 1500, wanted_month: null },
  ]);
  assertEquals(out.costs.map((c: Json) => [c.id, c.state, c.paid_in]), [["a", "fits", "2027-04"], ["b", "fits", "2027-06"]]);
  assertEquals(out.months.map((m: Json) => m.room_eur), [0, 0, 0, 0, 500, 500]);
});

Deno.test("a cost too big for the months ahead is not yet, and no investing cut is offered past what is invested", async () => {
  const out = await fit(-1000, months, 500, [{ id: "a", amount_eur: 9000, wanted_month: "2027-03" }]);
  assertEquals([out.costs[0].state, out.costs[0].fits_from, out.costs[0].paid_in, out.costs[0].invest_cut_eur], ["not_yet", null, null, null]);
  assertEquals(out.months.map((m: Json) => m.planned_eur), [0, 0, 0, 0, 0, 0]);
});

Deno.test("a month wanted past the months ahead counts at the last month and says so", async () => {
  const out = await fit(-1000, months, 500, [{ id: "a", amount_eur: 1000, wanted_month: "2027-12" }]);
  assertEquals([out.costs[0].state, out.costs[0].paid_in, out.costs[0].wanted_after_horizon], ["fits", "2027-06", true]);
});

Deno.test("a cost wanted this month gets no investing cut: there is no month left to save in", async () => {
  const out = await fit(-1000, months, 500, [{ id: "a", amount_eur: 1000, wanted_month: "2026-11" }]);
  assertEquals([out.costs[0].state, out.costs[0].fits_from, out.costs[0].invest_cut_eur], ["later", "2027-04", null]);
});

Deno.test("no months: everything is not yet", async () => {
  const out = await fit(0, [], 0, [{ id: "a", amount_eur: 1, wanted_month: null }]);
  assertEquals(out.months, []);
  assertEquals(out.costs[0].state, "not_yet");
});

Deno.test("months: sent invoices at their due date, overdue this month; unsent ones less tax at payment", async () => {
  const money = {
    receivables: [
      { number: "INV-2", due: "2027-01-10", amount_eur: 1000 },
      { number: "INV-1", due: "2026-12-14", amount_eur: 500 },
      { number: "INV-0", due: null, amount_eur: 100 },
    ],
  };
  const forecast = {
    cash: [
      { month: "2026-12", living_eur: 0, invest_eur: 0 },
      { month: "2027-01", living_eur: 2000, invest_eur: 300 },
      { month: "2027-02", living_eur: 2000, invest_eur: 300 },
    ],
    months: [
      // Sent already: Money now carries it, so it is not counted twice.
      { status: "invoiced", payment_date: "2026-12-20", revenue_eur: 1500, tax_eur: 600 },
      { status: "projected", payment_date: "2027-02-15", revenue_eur: 3000, tax_eur: 1200 },
    ],
  };
  const out = await run("select public.nx_plan_ahead_months($1::jsonb, $2::jsonb) as j", [money, forecast]);
  assertEquals(out, [
    { month: "2026-12", in_eur: 600, living_eur: 0, invest_eur: 0 },
    { month: "2027-01", in_eur: 1000, living_eur: 2000, invest_eur: 300 },
    { month: "2027-02", in_eur: 1800, living_eur: 2000, invest_eur: 300 },
  ]);
});

Deno.test("months: no forecast yet gives no months", async () => {
  assertEquals(await run("select public.nx_plan_ahead_months($1::jsonb, $2::jsonb) as j", [{ receivables: [] }, null]), []);
});

Deno.test("the migration keeps the buffer and the kinds in app_config, not in the code", () => {
  assert(/'plan_ahead\.buffer_months'/.test(migration));
  assert(/'plan_ahead\.kinds'/.test(migration));
  assert(/key = 'plan_ahead\.buffer_months'/.test(migration));
  assert(/key = 'plan_ahead\.kinds'/.test(migration));
});
