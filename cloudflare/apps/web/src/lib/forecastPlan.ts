// The monthly plan behind the Forecast page. The forecast engine (nexus/forecast)
// models each month from the calendar and swaps in the invoice once a month is
// billed; the owner can correct a month by setting its days or hours, which
// lands in nx_forecast_overrides and drives the plan, the tax reserve and next
// year's estimate. The totals here are pure, so supabase/tests/forecast_plan_web_test.ts checks them.
import type { PlanMonth } from '../../../../supabase/functions/_shared/fiscal/forecast.ts'

export type { PlanMonth }

export interface PlanTotals {
  /** Invoiced so far this year. */
  invoicedEur: number
  invoicedHours: number
  /** Still to bill this year, from the model and your edits. */
  restEur: number
  restHours: number
  yearEur: number
  yearHours: number
  /** The months of next year the plan shows. */
  nextMonths: number
  nextEur: number
  nextHours: number
  edited: number
}

export function planTotals(plan: PlanMonth[], year: number): PlanTotals {
  const y = String(year)
  const sum = (rows: PlanMonth[], k: 'revenue_eur' | 'hours') => rows.reduce((s, m) => s + m[k], 0)
  const thisYear = plan.filter((m) => m.month.startsWith(y))
  const invoiced = thisYear.filter((m) => m.status === 'invoiced')
  const rest = thisYear.filter((m) => m.status === 'projected')
  const next = plan.filter((m) => m.month > `${y}-12`)
  return {
    invoicedEur: sum(invoiced, 'revenue_eur'), invoicedHours: sum(invoiced, 'hours'),
    restEur: sum(rest, 'revenue_eur'), restHours: sum(rest, 'hours'),
    yearEur: sum(invoiced, 'revenue_eur') + sum(rest, 'revenue_eur'),
    yearHours: sum(invoiced, 'hours') + sum(rest, 'hours'),
    nextMonths: next.length, nextEur: sum(next, 'revenue_eur'), nextHours: sum(next, 'hours'),
    edited: plan.filter((m) => m.source === 'edited').length,
  }
}

/** The days a projected month counts: yours when you set them, else the calendar's. */
export const planDays = (m: PlanMonth) => m.days ?? Math.max(0, m.working_days - m.days_off)

/** Reads a typed figure: a number of zero or more, with a comma or a point. Null when it is not one. */
export function readFigure(text: string): number | null {
  const t = text.trim().replace(',', '.')
  if (!t) return null
  const v = Number(t)
  return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null
}

/** What a changed cell saves: days or hours, never both, so the other follows from it. */
export function editFor(m: PlanMonth, field: 'days' | 'hours', text: string): { days: number | null; hours: number | null } | null {
  const v = readFigure(text)
  if (v == null) return null
  if (field === 'days') return v === planDays(m) ? null : { days: v, hours: null }
  return v === m.hours ? null : { days: null, hours: v }
}
