// Tax pot on made-up Wise balances: a client payment is a main balance rising by an open
// invoice's amount, and the alert says how much goes to the tax jar.
import { assertEquals } from "jsr:@std/assert@1";
import { arrivals, arrivalText, type OpenInvoice, type WiseBalance } from "../functions/_shared/taxPot.ts";

const bal = (id: string, currency: string, balance: number, is_jar = false): WiseBalance => ({ external_id: id, currency, balance, is_jar, label: is_jar ? "Tax" : null });
const open: OpenInvoice[] = [
  { number: "INV-014", currency: "CAD", amount: 31080, amount_eur: 19912.96 },
  { number: "INV-015", currency: "CAD", amount: 33000, amount_eur: 21142.6 },
];

Deno.test("a CAD balance rising by an invoice is that invoice; the tax share follows the rate and its own euro rate", () => {
  const got = arrivals([bal("1", "CAD", 120.5), bal("2", "EUR", 50)], [bal("1", "CAD", 31180.5), bal("2", "EUR", 50)], open, 0.447299, 0.03);
  assertEquals(got, [{ invoice: "INV-014", currency: "CAD", received: 31060, tax: 13893.11, tax_eur: 8901.32, free_eur: 10998.83 }]);
});

Deno.test("no match: a rise that is no invoice, a fall, a jar, a new balance, or another currency", () => {
  assertEquals(arrivals([bal("1", "CAD", 0)], [bal("1", "CAD", 500)], open, 0.45, 0.03), []);
  assertEquals(arrivals([bal("1", "CAD", 40000)], [bal("1", "CAD", 8920)], open, 0.45, 0.03), []);
  assertEquals(arrivals([bal("3", "CAD", 0, true)], [bal("3", "CAD", 31080, true)], open, 0.45, 0.03), []);
  assertEquals(arrivals([], [bal("1", "CAD", 31080)], open, 0.45, 0.03), []);
  assertEquals(arrivals([bal("2", "EUR", 0)], [bal("2", "EUR", 31080)], open, 0.45, 0.03), []);
});

Deno.test("two rises never claim the same invoice; the closest invoice wins", () => {
  const got = arrivals([bal("1", "CAD", 0), bal("4", "CAD", 0)], [bal("1", "CAD", 32990), bal("4", "CAD", 32990)], open, 0.5, 0.1);
  assertEquals(got.map((a) => a.invoice), ["INV-015", "INV-014"]);
});

Deno.test("the alert says what goes in the jar and what is free", () => {
  const fmt = (x: number, c: string) => `${c} ${x.toFixed(2)}`;
  const [a] = arrivals([bal("1", "CAD", 0)], [bal("1", "CAD", 31080)], open, 0.447299, 0.03);
  assertEquals(arrivalText(a, 0.447299, fmt), {
    title: "INV-014 arrived in Wise: CAD 31080.00",
    detail: "Put EUR 8907.05 (44.7%) in your tax jar (CAD 13902.05 before converting). EUR 11005.91 is free to move on.",
  });
});
