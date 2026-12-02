import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { RefreshCw } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { LoadingSpinner } from '../components/ui/LoadingSpinner'
import { Chip, PageHeader } from '../components/time/ui'
import { supabase } from '../lib/supabase'
import { callNexus, eur, money } from '../lib/nexus'
import { type MoneyNow as Data, outShare, receivableDates, whenLabel } from '../lib/moneyNow'

// Money now: what you have today, starting from the bank's own figures. Every number says
// when it is from. On opening, the banks are fetched again (the bank lets Nexus do that
// while you are looking), then the page reloads.

function Big({ label, value, hint, tone }: { label: string; value: string; hint?: React.ReactNode; tone?: 'good' | 'bad' }) {
  return (
    <Card className="flex flex-col gap-1">
      <span className="text-xs uppercase tracking-wide text-muted">{label}</span>
      <span className={`text-2xl font-semibold tabular-nums ${tone === 'bad' ? 'text-bad' : tone === 'good' ? 'text-good' : 'text-ink'}`}>{value}</span>
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </Card>
  )
}

function Section({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-lg font-semibold text-ink">{title}</h3>
        {aside && <span className="text-xs text-muted text-right">{aside}</span>}
      </div>
      {children}
    </Card>
  )
}

const day = (d: string, now: Date) => whenLabel(d, now)

export function MoneyNow() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [fetching, setFetching] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    const { data: d, error: failed } = await supabase.rpc('nx_money_now')
    if (failed) setError(failed.message)
    else { setData(d as Data); setError('') }
    setLoading(false)
  }, [])

  const fetchBanks = useCallback(async (force: boolean) => {
    setFetching(true)
    try {
      const r = await callNexus<{ refreshed?: boolean }>('accounts', { action: force ? 'sync' : 'refresh' })
      if (force || r.refreshed) await load()
    } catch (e) { setError((e as Error).message) }
    setFetching(false)
  }, [load])

  useEffect(() => { void load().then(() => fetchBanks(false)) }, [load, fetchBanks])

  if (loading && !data) return <div className="flex justify-center py-16"><LoadingSpinner /></div>
  if (!data) return <Card><p className="text-sm text-bad">Money now could not load: {error}</p></Card>

  const now = new Date()
  const due = receivableDates(data.receivables)
  const stale = data.accounts.filter((a) => a.stale)

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Nexus Decision"
        title="Money now"
        subtitle={`Figures of ${whenLabel(data.as_of, now)}. Each balance says whether it is the bank's own figure and when it is from.`}
        action={
          <button type="button" onClick={() => void fetchBanks(true)} className="btn-secondary text-sm" disabled={fetching}>
            <RefreshCw size={14} className={fetching ? 'animate-spin' : ''} /> {fetching ? 'Fetching from the bank' : 'Fetch now'}
          </button>
        }
      />
      {error && <p className="text-sm text-bad">{error}</p>}
      {stale.length > 0 && (
        <Card className="border-lemon">
          <p className="text-sm text-body">
            {stale.map((a) => a.label).join(', ')} {stale.length === 1 ? 'is' : 'are'} out of date: last figure {whenLabel(stale.map((a) => a.as_of).filter(Boolean).sort()[0] ?? null, now)}.
            Cash and free to spend count {stale.length === 1 ? 'it' : 'them'} at that figure. <Link to="/settings#agents" className="underline">Connect the bank feed</Link> to keep {stale.length === 1 ? 'it' : 'them'} current.
          </p>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Big label="Cash" value={eur(data.cash)} hint={`${data.accounts.filter((a) => a.in_cash).length} accounts`} />
        <Big label={data.tax_label ?? 'Tax to set aside'} value={eur(data.tax_set_aside)}
          hint={data.tax.computed_at ? `Worked out ${whenLabel(data.tax.computed_at, now)}` : undefined} />
        <Big label="Free to spend now" value={eur(data.free_to_spend)} tone={data.free_to_spend < 0 ? 'bad' : 'good'}
          hint={`Cash less tax and ${eur(data.fixed_left)} fixed costs still due this month`} />
        <Big label="Free once invoices are paid" value={eur(data.free_after_receivables)} tone={data.free_after_receivables < 0 ? 'bad' : 'good'}
          hint={due.length ? `${eur(data.receivable ?? 0)} due ${due.map((d) => day(d, now)).join(' and ')}` : 'No invoices outstanding'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Accounts" aside="Bank: the bank's own figure. Transactions: worked out from the lines Nexus has.">
          <table className="w-full text-sm">
            <tbody>
              {data.accounts.map((a) => (
                <tr key={a.label} className="border-t border-line">
                  <td className="py-2 text-body">{a.label}{!a.in_cash && <span className="text-muted"> (not in cash)</span>}</td>
                  <td className="py-2 text-right tabular-nums text-ink font-medium">{eur(a.balance)}</td>
                  <td className="py-2 pl-3 text-right whitespace-nowrap">
                    <Chip tone={a.stale ? 'warn' : a.balance_from === 'bank' ? 'good' : 'muted'}>
                      {a.balance_from === 'bank' ? 'Bank' : 'Transactions'} {whenLabel(a.as_of, now)}
                    </Chip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section title="This month" aside={`From ${day(data.month.from, now)}, by your Notion Category; moves between your own accounts left out`}>
          <div className="flex gap-6 text-sm">
            <span className="text-muted">In <span className="text-ink font-medium tabular-nums">{eur(data.month.in)}</span></span>
            <span className="text-muted">Out <span className="text-ink font-medium tabular-nums">{eur(data.month.out)}</span></span>
          </div>
          <table className="w-full text-sm">
            <tbody>
              {data.month.groups.map((g) => (
                <tr key={g.group} className="border-t border-line">
                  <td className="py-2 text-body w-1/3">{g.group}</td>
                  <td className="py-2">
                    <div className="h-2 rounded-full bg-chip" aria-hidden="true">
                      <div className="h-2 rounded-full bg-ink" style={{ width: `${Math.round(outShare(data.month.groups, g) * 100)}%` }} />
                    </div>
                  </td>
                  <td className="py-2 pl-3 text-right tabular-nums text-ink">{g.out ? eur(-g.out) : ''}{g.in ? ` +${eur(g.in)}` : ''}</td>
                  <td className="py-2 pl-3 text-right text-xs text-muted">{g.lines}</td>
                </tr>
              ))}
              {data.month.groups.length === 0 && <tr><td className="py-2 text-muted">Nothing yet this month.</td></tr>}
            </tbody>
          </table>
        </Section>

        <Section title="Business costs" aside="As the expense agent books them">
          <div className="grid grid-cols-3 gap-3 text-sm">
            <div><div className="text-muted text-xs">This month</div><div className="text-ink font-medium tabular-nums">{eur(data.business.month)}</div></div>
            <div><div className="text-muted text-xs">This year</div><div className="text-ink font-medium tabular-nums">{eur(data.business.year)}</div></div>
            <div><div className="text-muted text-xs">Without a receipt</div><div className={`font-medium tabular-nums ${data.business.missing_receipts ? 'text-bad' : 'text-good'}`}>{data.business.missing_receipts} ({eur(data.business.missing_eur)})</div></div>
          </div>
          {data.business.missing_receipts > 0 && <Link to="/documents" className="text-sm underline text-body">Add the missing receipts</Link>}
        </Section>

        <Section title="Tax" aside={data.tax.year ? `Year ${data.tax.year}` : undefined}>
          <div className="grid grid-cols-3 gap-3 text-sm">
            <div><div className="text-muted text-xs">Owed on income so far</div><div className="text-ink font-medium tabular-nums">{data.tax.owed_to_date != null ? eur(data.tax.owed_to_date) : 'not worked out'}</div></div>
            <div><div className="text-muted text-xs">By year end</div><div className="text-ink font-medium tabular-nums">{data.tax.owed_year_end != null ? eur(data.tax.owed_year_end) : 'not worked out'}</div></div>
            <div><div className="text-muted text-xs">File before</div><div className="text-ink font-medium">{data.tax.file_before ? day(data.tax.file_before, now) : 'not known'}</div></div>
          </div>
          <Link to="/income" className="text-sm underline text-body">Income and tax in full</Link>
        </Section>

        <Section title="Investments and net worth" aside="Net worth: cash, investments and invoices due, less tax to set aside">
          <table className="w-full text-sm">
            <tbody>
              {(data.investment_rows ?? []).map((i) => (
                <tr key={i.label} className="border-t border-line">
                  <td className="py-2 text-body">{i.label}</td>
                  <td className="py-2 text-right tabular-nums text-ink">{i.currency !== data.currency ? money(i.amount, i.currency) : ''}</td>
                  <td className="py-2 pl-3 text-right tabular-nums text-ink font-medium">{i.amount_eur != null ? eur(i.amount_eur) : 'no rate'}</td>
                  <td className="py-2 pl-3 text-right text-xs text-muted whitespace-nowrap">{whenLabel(i.as_of, now)}</td>
                </tr>
              ))}
              <tr className="border-t border-line">
                <td className="py-2 text-body font-medium">Net worth</td><td />
                <td className="py-2 pl-3 text-right tabular-nums text-ink font-semibold">{eur(data.net_worth)}</td><td />
              </tr>
            </tbody>
          </table>
          {data.trend.length > 1 && (
            <p className="text-xs text-muted">
              {data.trend.length} daily snapshots; first {eur(data.trend[0].total)} on {day(data.trend[0].date, now)}, latest {eur(data.trend[data.trend.length - 1].total)}.
            </p>
          )}
        </Section>

        <Section title="How fresh" aside="When each feed last brought in new figures">
          <table className="w-full text-sm">
            <tbody>
              {data.fresh.map((f) => (
                <tr key={f.source} className="border-t border-line">
                  <td className="py-2 text-body">{f.source}</td>
                  <td className="py-2 text-right text-ink">{whenLabel(f.at, now)}</td>
                  <td className="py-2 pl-3 text-right">{f.status !== 'active' && <Chip tone="bad">{f.status}</Chip>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      </div>
    </div>
  )
}
