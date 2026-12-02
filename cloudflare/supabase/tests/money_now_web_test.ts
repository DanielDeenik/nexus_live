// Money now page rules on made-up figures: when a number is from, which invoices the
// "after invoices" figure waits on, and the bar behind each month row.
import { assertEquals } from "jsr:@std/assert@1";
import { type MoneyGroup, outShare, potShare, receivableDates, signed, whenLabel } from "../../apps/web/src/lib/moneyNow.ts";

const now = new Date("2026-12-02T09:30:00Z");

Deno.test("when: today with a time, a booking day as a day, another year with the year, nothing as never", () => {
  assertEquals(whenLabel("2026-12-02T05:13:04Z", now, "en-GB").startsWith("today "), true);
  assertEquals(whenLabel("2026-12-02", now, "en-GB"), "today");
  assertEquals(whenLabel("2026-11-19T00:00:00+00:00", now, "en-GB"), "19 Nov");
  assertEquals(whenLabel("2025-11-19", now, "en-GB"), "19 Nov 2025");
  assertEquals(whenLabel(null, now), "never");
  assertEquals(whenLabel("not a date", now), "unknown");
});

Deno.test("after invoices: the due dates, once each, earliest first", () => {
  assertEquals(receivableDates([
    { number: "INV-014", due: "2026-12-15", amount: 1, currency: "CAD", amount_eur: 1 },
    { number: "INV-013", due: "2026-12-14", amount: 1, currency: "CAD", amount_eur: 1 },
    { number: "INV-012", due: "2026-12-14", amount: 1, currency: "CAD", amount_eur: 1 },
    { number: "INV-011", due: null, amount: 1, currency: "CAD", amount_eur: 1 },
  ]), ["2026-12-14", "2026-12-15"]);
  assertEquals(receivableDates(null), []);
});

Deno.test("bars: the biggest money out fills the row, money in only has none", () => {
  const groups: MoneyGroup[] = [{ group: "Business Expense", out: 200, in: 0, lines: 2 }, { group: "Food", out: 50, in: 0, lines: 1 }, { group: "Refunds", out: 0, in: 10, lines: 1 }];
  assertEquals(groups.map((g) => outShare(groups, g)), [1, 0.25, 0]);
  assertEquals(outShare([], { group: "x", out: 0, in: 0, lines: 0 }), 0);
});

Deno.test("signed: plus and green in, minus and red out, zero plain, cents rounded first", () => {
  const f = (x: number) => `EUR ${x}`;
  assertEquals(signed(1100, f), { text: "+EUR 1100", tone: "good" });
  assertEquals(signed(-20000, f), { text: "\u2212EUR 20000", tone: "bad" });
  assertEquals(signed(0, f), { text: "EUR 0", tone: "muted" });
  assertEquals(signed(-0.004, f), { text: "EUR 0", tone: "muted" });
});

Deno.test("tax pot: how full, never past full or below empty, full when nothing is needed", () => {
  const pot = (balance: number | null, target: number) => ({ balance, jars: ["Tax"], missing_rate: null, target, short: 0, as_of: null });
  assertEquals(potShare(pot(44000, 88000)), 0.5);
  assertEquals(potShare(pot(100000, 88000)), 1);
  assertEquals(potShare(pot(null, 88000)), 0);
  assertEquals(potShare(pot(0, 0)), 1);
});
