// Money now: the shape nx_money_now returns, and the small rules the page uses to read it.
// Pure, so it is checked in supabase/tests/money_now_web_test.ts.

export interface MoneyAccount {
  label: string
  kind: string
  balance: number
  /** 'bank': the bank's own figure; 'transfers': the last lines plus the transfers seen on
   *  your other accounts since; 'lines': worked out from the transactions Nexus has. */
  balance_from: 'bank' | 'transfers' | 'lines'
  as_of: string | null
  stale: boolean
  in_cash: boolean
}
export interface MoneyGroup { group: string; out: number; in: number; lines: number }
export interface MoneyReceivable { number: string | null; due: string | null; amount: number; currency: string; amount_eur: number | null; paid_on?: string | null }
export interface MoneyInvestment { label: string; currency: string; amount: number; amount_eur: number | null; as_of: string | null; positions: number | null }
export interface MoneyFeed { source: string; at: string | null; status: string; valid_until?: string | null }
export interface MoneyTrendPoint { date: string; total: number; cash: number; investments: number; tax: number }

export interface TaxPot { balance: number | null; jars: string[]; missing_rate: string[] | null; target: number; short: number; as_of: string | null }
export interface MoneyAlert { id: string; kind: string; title: string; detail: string | null; at: string }

export interface MoneyNow {
  as_of: string
  currency: string
  accounts: MoneyAccount[]
  cash: number
  tax_set_aside: number
  tax_label: string | null
  fixed_left: number
  free_to_spend: number
  free_after_receivables: number
  receivable: number | null
  receivables: MoneyReceivable[] | null
  /** Invoices whose payment is already in the bank but are still open in the books. */
  receivables_paid?: MoneyReceivable[] | null
  investments: number | null
  investment_rows: MoneyInvestment[] | null
  net_worth: number
  month: { from: string; in: number; out: number; groups: MoneyGroup[] }
  business: { month: number; year: number; lines_year: number; missing_receipts: number; missing_eur: number; receipts_since: string | null }
  tax: { year: number | null; owed_to_date: number | null; owed_year_end: number | null; file_before: string | null; computed_at: string | null }
  fresh: MoneyFeed[]
  trend: MoneyTrendPoint[]
  /** The Wise jars that hold the tax to set aside; null when Wise has no such jar. */
  tax_pot?: TaxPot | null
  wise_connected?: boolean
  alerts?: MoneyAlert[]
}

/** How full the tax pot is, from 0 to 1. */
export function potShare(p: TaxPot): number {
  if (!(p.target > 0)) return 1
  return Math.max(0, Math.min(1, (p.balance ?? 0) / p.target))
}

/** When a figure is from: the time for today, the day and time for this year, else the date. */
export function whenLabel(at: string | null, now: Date, locale = 'en-GB'): string {
  if (!at) return 'never'
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return 'unknown'
  const sameDay = d.toDateString() === now.toDateString()
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  // A date without a time (a bank line's booking day) shows as a day only.
  const dayOnly = /^\d{4}-\d{2}-\d{2}(T00:00:00(\.0+)?(Z|\+00:00))?$/.test(at)
  if (sameDay) return dayOnly ? 'today' : `today ${time}`
  const day = d.toLocaleDateString(locale, { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
  return dayOnly ? day : `${day} ${time}`
}

/** The invoice due dates the "after invoices" figure waits on, earliest first. */
export function receivableDates(rows: MoneyReceivable[] | null): string[] {
  return [...new Set((rows ?? []).map((r) => r.due).filter((d): d is string => !!d))].sort()
}

/** Each group's share of the month's money out, for the bar behind its row (0 to 1). */
export function outShare(groups: MoneyGroup[], g: MoneyGroup): number {
  const max = groups.reduce((m, x) => Math.max(m, x.out), 0)
  return max > 0 ? g.out / max : 0
}

/** An amount with its sign always shown: plus and green for money in, minus and red for money out. */
export function signed(n: number, format: (x: number) => string): { text: string; tone: 'good' | 'bad' | 'muted' } {
  const r = Math.round(n * 100) / 100
  if (r === 0) return { text: format(0), tone: 'muted' }
  return { text: `${r > 0 ? '+' : '\u2212'}${format(Math.abs(r))}`, tone: r > 0 ? 'good' : 'bad' }
}

/** What each way of getting a balance is called on the page. */
export const BALANCE_FROM: Record<MoneyAccount['balance_from'], string> = {
  bank: 'Bank',
  transfers: 'From your transfers',
  lines: 'Transactions',
}
