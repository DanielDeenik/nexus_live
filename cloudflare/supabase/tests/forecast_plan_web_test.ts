// Checks for the Forecast page's monthly plan (apps/web/src/lib/forecastPlan.ts). Synthetic figures.
import { assertEquals } from "jsr:@std/assert@1";
import { editFor, planDays, planTotals, readFigure, type PlanMonth } from "../../apps/web/src/lib/forecastPlan.ts";

const month = (m: string, over: Partial<PlanMonth> = {}): PlanMonth => ({
  month: m, status: "projected", source: "model", working_days: 21, days_off: 0, days: null,
  model_hours: 168, hours: 168, eur_per_hour: 100, revenue_eur: 16800, invoice_numbers: [], note: null, ...over,
});

const plan: PlanMonth[] = [
  month("2026-10", { status: "invoiced", source: "invoice", hours: 160, revenue_eur: 16000, invoice_numbers: ["T-10"] }),
  month("2026-11", { status: "invoiced", source: "invoice", hours: 168, revenue_eur: 16800, invoice_numbers: ["T-11"] }),
  month("2026-12", { source: "edited", days: 22, hours: 176, revenue_eur: 17600 }),
  month("2027-01"),
  month("2027-02", { working_days: 20, model_hours: 160, hours: 160, revenue_eur: 16000 }),
];

Deno.test("plan totals: invoiced, rest of the year with your edit, and next year's months", () => {
  const t = planTotals(plan, 2026);
  assertEquals([t.invoicedEur, t.invoicedHours], [32800, 328]);
  assertEquals([t.restEur, t.restHours], [17600, 176]);
  assertEquals([t.yearEur, t.yearHours], [50400, 504]);
  assertEquals([t.nextMonths, t.nextEur, t.nextHours], [2, 32800, 328]);
  assertEquals(t.edited, 1);
});

Deno.test("plan days: yours when set, else the calendar's working days less days off", () => {
  assertEquals(planDays(plan[2]), 22);
  assertEquals(planDays(month("2027-03", { working_days: 23, days_off: 2 })), 21);
});

Deno.test("read figure: comma or point, never negative or text", () => {
  assertEquals(readFigure("7,5"), 7.5);
  assertEquals(readFigure(" 22 "), 22);
  assertEquals(readFigure("-1"), null);
  assertEquals(readFigure("abc"), null);
  assertEquals(readFigure(""), null);
});

Deno.test("edit: days or hours, never both, and nothing when unchanged", () => {
  assertEquals(editFor(plan[3], "days", "22"), { days: 22, hours: null });
  assertEquals(editFor(plan[3], "hours", "150"), { days: null, hours: 150 });
  assertEquals(editFor(plan[3], "days", "21"), null);
  assertEquals(editFor(plan[3], "hours", "168"), null);
  assertEquals(editFor(plan[3], "hours", "x"), null);
});
