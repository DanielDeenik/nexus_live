// Plan ahead: the shape nx_plan_ahead returns, and the small rules the page uses to read it.
// Pure, so it is checked in supabase/tests/plan_ahead_web_test.ts.

export interface PlanKind { key: string; label: string }

export interface PlanMonth {
  month: string
  in_eur: number
  living_eur: number
  invest_eur: number
  /** Holidays and bigger costs paid in this month. */
  planned_eur: number
  /** Free money at the end of the month, after the costs placed so far. */
  free_eur: number
  /** What this month can still pay without any later month dropping below the buffer. */
  room_eur: number
}

export type PlanStatus = 'planned' | 'booked' | 'paid' | 'dropped'
export type PlanState = 'fits' | 'later' | 'not_yet'

export interface PlannedCost {
  id: string
  kind: string
  title: string
  amount_eur: number
  wanted_month: string | null
  status: PlanStatus
  note: string | null
  state?: PlanState
  fits_from?: string | null
  paid_in?: string | null
  wanted_after_horizon?: boolean
  invest_cut_eur?: number | null
}

export interface PlanAhead {
  as_of: string | null
  forecast_at: string | null
  currency: string | null
  start_eur: number
  buffer_months: number
  buffer_eur: number
  kinds: PlanKind[]
  months: PlanMonth[]
  costs: PlannedCost[]
  done: PlannedCost[]
}

/** 'YYYY-MM' as a short month and year, such as Jul 2027. */
export function monthLabel(month: string | null | undefined, locale = 'en-GB'): string {
  if (!month || !/^\d{4}-\d{2}$/.test(month)) return ''
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' })
}

/** The first month with room to spare, and the most room any month has. */
export function roomSummary(months: PlanMonth[]): { first: PlanMonth | null; most: PlanMonth | null } {
  const withRoom = months.filter((m) => m.room_eur > 0)
  const most = withRoom.reduce<PlanMonth | null>((best, m) => (!best || m.room_eur > best.room_eur ? m : best), null)
  return { first: withRoom[0] ?? null, most }
}

/** The investing a month the forecast counts: the most of any month ahead. */
export function investPerMonth(months: PlanMonth[]): number {
  return months.reduce((m, x) => Math.max(m, x.invest_eur), 0)
}

/** One line on when a cost fits, in words. */
export function fitLine(c: PlannedCost, money: (n: number) => string, locale = 'en-GB'): string {
  const wanted = monthLabel(c.wanted_month, locale)
  const cut = c.invest_cut_eur ? ` Invest ${money(c.invest_cut_eur)} less a month until then and it fits.` : ''
  switch (c.state) {
    case 'fits':
      return c.wanted_month
        ? `Fits in ${monthLabel(c.paid_in, locale)}${c.wanted_after_horizon ? ` (${wanted} is past the forecast; counted at its last month)` : ''}.`
        : `Fits from ${monthLabel(c.paid_in, locale)}.`
    case 'later':
      return `Not by ${wanted}: fits from ${monthLabel(c.fits_from, locale)}.${cut}`
    case 'not_yet':
      return `Does not fit in the months ahead${wanted ? ` and not by ${wanted}` : ''}.${cut}`
    default:
      return ''
  }
}

/** The month field's value ('YYYY-MM') as the date the table keeps (the first of the month). */
export function monthToDate(month: string): string | null {
  return /^\d{4}-\d{2}$/.test(month) ? `${month}-01` : null
}

/** A typed amount as a number of euro, or null when it is not a positive amount. */
export function readAmount(text: string): number | null {
  const n = Number(text.replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null
}
