// The rings and the look-through read the same money as Money now: nx_glance_hold lays the
// Money now answer over the hold facts. Made-up figures, in an in-memory Postgres, running the
// function exactly as its migration defines it.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.6.0";

const migration = Deno.readTextFileSync(new URL("../migrations/20261202000005_glance_on_money_now.sql", import.meta.url));

function holdSql(): string {
  const hit = migration.match(/create or replace function public\.nx_glance_hold\(f jsonb, m jsonb\)[\s\S]*?end \$\$;/);
  if (!hit) throw new Error("nx_glance_hold not found in its migration");
  return hit[0];
}

// deno-lint-ignore no-explicit-any
type Json = any;

async function lay(f: Json, m: Json): Promise<Json> {
  const db = new PGlite();
  await db.exec(holdSql());
  const out = (await db.query<{ j: Json }>("select public.nx_glance_hold($1::jsonb, $2::jsonb) as j", [JSON.stringify(f), JSON.stringify(m)])).rows[0].j;
  await db.close();
  return out;
}

// The facts as the lines count them: savings at an old figure and an invoice that is already paid.
const facts = {
  as_of: "2026-03-15",
  hold: {
    cash: 60000, receivable: 40000, investments: 25000, hold: 125000, tax: 88000, yours: 37000,
    safe_to_spend: -31000, fixed_left: 3000, tax_label: "Tax 2026 to set aside",
    accounts: [{ label: "Savings", kind: "savings", balance: 62000, last_booked: "2026-02-19" }],
    receivables: [
      { number: "INV-2", amount_eur: 20000, due: "2026-03-30" },
      { number: "INV-1", amount_eur: 20000, due: "2026-03-20" },
    ],
    investment_rows: [{ label: "Broker", amount_eur: 25000 }],
  },
  spend: { living_avg: 9000, living_budget: 5000 },
  assignment: { pot: 50000, runway_now: 5.6, runway_budget: 10, rate: 100 },
};

// Money now: the bank's figures, savings followed through transfers, INV-1 already in the bank.
const moneyNow = {
  cash: 77000, receivable: 20000, free_to_spend: -14000, fixed_left: 3000,
  receivables: [{ number: "INV-2", amount_eur: 20000, due: "2026-03-30" }],
  receivables_paid: [{ number: "INV-1", amount_eur: 20000, due: "2026-03-20", paid_on: "2026-03-14" }],
  accounts: [
    { label: "Savings", kind: "savings", balance: 79000, balance_from: "transfers", as_of: "2026-03-15T00:00:00+00:00", stale: false, in_cash: true },
    { label: "Current", kind: "current", balance: 1000, balance_from: "bank", as_of: "2026-03-15T09:05:41.755+00:00", stale: false, in_cash: true },
    { label: "Card (owed)", kind: "card", balance: -3000, balance_from: "lines", as_of: "2026-02-19T00:00:00+00:00", stale: true, in_cash: true },
  ],
};

Deno.test("hold takes cash, accounts and the invoices still to come from Money now", async () => {
  const out = await lay(facts, moneyNow);
  const h = out.hold;
  assertEquals([h.cash, h.receivable, h.investments, h.tax], [77000, 20000, 25000, 88000]);
  // 77000 cash + 20000 still to come + 25000 at the broker, less 88000 tax.
  assertEquals([h.hold, h.yours], [122000, 34000]);
  assertEquals(h.safe_to_spend, -14000);
  assertEquals(h.receivables.map((r: Json) => r.number), ["INV-2"]);
  assertEquals(h.receivables_paid.map((r: Json) => [r.number, r.paid_on]), [["INV-1", "2026-03-14"]]);
  assertEquals(h.tax_label, "Tax 2026 to set aside");
  assertEquals(h.investment_rows, facts.hold.investment_rows);
});

Deno.test("each account keeps its order, where its balance comes from, and a booking day for the look-through", async () => {
  const out = await lay(facts, moneyNow);
  assertEquals(out.hold.accounts.map((a: Json) => [a.label, a.balance, a.balance_from, a.last_booked]), [
    ["Savings", 79000, "transfers", "2026-03-15"],
    ["Current", 1000, "bank", "2026-03-15"],
    ["Card (owed)", -3000, "lines", "2026-02-19"],
  ]);
});

Deno.test("the pot and the runway move by the same difference as what you hold", async () => {
  const out = await lay(facts, moneyNow);
  // Hold went from 125000 to 122000, so the pot goes from 50000 to 47000.
  assertEquals(out.assignment.pot, 47000);
  assertEquals(out.assignment.runway_now, 5.2);
  assertEquals(out.assignment.runway_budget, 9.4);
  assertEquals(out.assignment.rate, 100);
  assertEquals(out.spend, facts.spend);
});

Deno.test("facts without an assignment or a hold pass through, and so does an empty answer", async () => {
  const noAssignment = { ...facts, assignment: null };
  const out = await lay(noAssignment, moneyNow);
  assertEquals(out.assignment, null);
  assertEquals(out.hold.cash, 77000);
  assertEquals(await lay(facts, {}), facts);
  const noHold = { as_of: "2026-03-15" };
  assertEquals(await lay(noHold, moneyNow), noHold);
});

Deno.test("the migration derives nx_money_now_from from nx_money_now and checks it did", () => {
  assert(migration.includes("'FUNCTION public.nx_money_now()', 'FUNCTION public.nx_money_now_from(p_facts jsonb)'"));
  assert(migration.includes("raise exception 'nx_money_now_from not derived from nx_money_now'"));
  // Money now still answers on its own, and the rings read facts with Money now laid over them.
  assert(/function public\.nx_money_now\(\)[\s\S]*nx_money_now_from\(public\.nx_glance_facts\(\)\)/.test(migration));
  assert(/function public\.nx_glance\(\)[\s\S]*nx_glance_facts_now\(\)/.test(migration));
  assert(/function public\.nx_look\(\)[\s\S]*nx_glance_facts_now\(\)/.test(migration));
});
