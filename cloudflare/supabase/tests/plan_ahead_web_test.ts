// Plan ahead page rules on made-up figures: month labels, the first month with room, and the
// line that says when a holiday or bigger cost fits.
import { assertEquals } from "jsr:@std/assert@1";
import { type PlanMonth, type PlannedCost, fitLine, investPerMonth, monthLabel, monthToDate, readAmount, roomSummary } from "../../apps/web/src/lib/planAhead.ts";

const money = (n: number) => `EUR ${n}`;
const row = (month: string, room: number, invest = 0): PlanMonth => ({ month, in_eur: 0, living_eur: 0, invest_eur: invest, planned_eur: 0, free_eur: 0, room_eur: room });
const cost = (c: Partial<PlannedCost>): PlannedCost => ({ id: "a", kind: "holiday", title: "Trip", amount_eur: 3000, wanted_month: null, status: "planned", note: null, ...c });

Deno.test("month label: short month and year, nothing for a bad value", () => {
  assertEquals(monthLabel("2027-07"), "Jul 2027");
  assertEquals(monthLabel(null), "");
  assertEquals(monthLabel("2027-7"), "");
});

Deno.test("room: the first month with any, and the month with the most", () => {
  const r = roomSummary([row("2027-01", 0), row("2027-02", 200), row("2027-03", 900), row("2027-04", 400)]);
  assertEquals([r.first?.month, r.most?.month], ["2027-02", "2027-03"]);
  assertEquals(roomSummary([row("2027-01", 0)]), { first: null, most: null });
});

Deno.test("investing a month: the most of any month ahead (this month counts none)", () => {
  assertEquals(investPerMonth([row("2026-12", 0, 0), row("2027-01", 0, 500), row("2027-02", 0, 500)]), 500);
  assertEquals(investPerMonth([]), 0);
});

Deno.test("fit line: fits, later with the investing cut, not yet, and past the forecast", () => {
  assertEquals(fitLine(cost({ state: "fits", paid_in: "2027-05" }), money), "Fits from May 2027.");
  assertEquals(fitLine(cost({ state: "fits", wanted_month: "2027-07", paid_in: "2027-07" }), money), "Fits in Jul 2027.");
  assertEquals(
    fitLine(cost({ state: "later", wanted_month: "2027-07", fits_from: "2027-10", invest_cut_eur: 400 }), money),
    "Not by Jul 2027: fits from Oct 2027. Invest EUR 400 less a month until then and it fits.",
  );
  assertEquals(fitLine(cost({ state: "not_yet" }), money), "Does not fit in the months ahead.");
  assertEquals(
    fitLine(cost({ state: "not_yet", wanted_month: "2027-07", invest_cut_eur: 1978 }), money),
    "Does not fit in the months ahead and not by Jul 2027. Invest EUR 1978 less a month until then and it fits.",
  );
  assertEquals(
    fitLine(cost({ state: "fits", wanted_month: "2028-03", paid_in: "2027-11", wanted_after_horizon: true }), money),
    "Fits in Nov 2027 (Mar 2028 is past the forecast; counted at its last month).",
  );
});

Deno.test("form: a month becomes the first of the month; an amount must be above zero", () => {
  assertEquals(monthToDate("2027-07"), "2027-07-01");
  assertEquals(monthToDate(""), null);
  assertEquals(readAmount("2500"), 2500);
  assertEquals(readAmount("99,5"), 99.5);
  assertEquals([readAmount("0"), readAmount("-5"), readAmount("abc")], [null, null, null]);
});
