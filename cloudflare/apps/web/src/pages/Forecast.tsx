import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bar, BarChart, Cell, ComposedChart, CartesianGrid, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, CheckCircle2, Clock, Info, RotateCcw } from 'lucide-react'
import { Card, CardHeader } from '../components/ui/Card'
import { LoadingSpinner } from '../components/ui/LoadingSpinner'
import { Chip, ErrorNote, PageHeader, Tile, btnIcon, input } from '../components/time/ui'
import { eur, hrs } from '../lib/nexus'
import {
  type ForecastConfig, type ForecastInvoice, type ForecastMethod,
  addDaysIso, forecastIncome, invoicedHours, latestEurPerHour, monthIndex, monthlyIncome,
  presetFor, seasonalFactors, topMonths,
} from '../lib/forecast'
import { clearOverride, loadForecastConfig, loadForecastInvoices, loadPlan, loadUrencriterium, loggedBillableHours, saveOverride } from '../lib/forecastData'
import { type PlanMonth, editFor, planDays, planTotals } from '../lib/forecastPlan'
import { iso } from '../lib/period'
import { chart } from '../lib/theme'

// Colours come from lib/theme (validated on the white card): blue for actuals and peak months,
// lemon for the forecast and slow months, the muted ink for the rest.
const SKY = chart.actual
const AMBER = chart.forecast
const NEUTRAL = chart.neutral
const AXIS = chart.axis
const TIP = chart.tooltip

const monthName = (i: number, style: 'short' | 'long' = 'short') => new Date(2000, i, 1).toLocaleDateString(undefined, { month: style })
const monthTick = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: '2-digit' })
const dayLabel = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
/** Months in calendar order, joined for a sentence. */
const monthList = (idx: number[]) => [...idx].sort((a, b) => a - b).map((i) => monthName(i, 'long')).join(', ')

const METHOD_TEXT: Record<ForecastMethod, string> = {
  none: 'No invoices yet, so there is nothing to project.',
  'run-rate': 'Too little history for a trend, so the forecast is your average month, shaped by the market season.',
  'holt-seasonal': 'Trend from Holt smoothing on income with the market season taken out, then the season put back.',
  'holt-winters': 'Holt-Winters on your own history: trend and your own season, learned from the full window.',
}

interface Plan { plan: PlanMonth[]; hoursPerDay: number | null; eurPerHour: number | null; warnings: string[] }

interface Loaded {
  cfg: ForecastConfig
  invoices: ForecastInvoice[]
  threshold: { hours: number | null; note: string }
  loggedUnbilled: number
}

export function Forecast() {
  const today = iso(new Date())
  const year = Number(today.slice(0, 4))
  const yearStart = `${year}-01-01`
  const yearEnd = `${year}-12-31`
  const nextYearStart = `${year + 1}-01-01`

  const [data, setData] = useState<Loaded | null>(null)
  const [industry, setIndustry] = useState('')
  const [error, setError] = useState('')
  const [plan, setPlan] = useState<Plan | null>(null)
  const [planError, setPlanError] = useState('')
  const [saving, setSaving] = useState<string | null>(null)

  const refreshPlan = async () => {
    try {
      setPlan(await loadPlan())
      setPlanError('')
    } catch (e) {
      setPlanError((e as Error).message)
    }
  }
  useEffect(() => { refreshPlan() }, [])

  const edit = async (m: PlanMonth, field: 'days' | 'hours', text: string) => {
    const change = editFor(m, field, text)
    if (!change) return
    setSaving(m.month)
    try {
      await saveOverride(m.month, change)
      await refreshPlan()
    } catch (e) {
      setPlanError((e as Error).message)
    } finally {
      setSaving(null)
    }
  }
  const reset = async (m: PlanMonth) => {
    setSaving(m.month)
    try {
      await clearOverride(m.month)
      await refreshPlan()
    } catch (e) {
      setPlanError((e as Error).message)
    } finally {
      setSaving(null)
    }
  }

  useEffect(() => {
    (async () => {
      try {
        const [cfg, invoices, threshold] = await Promise.all([loadForecastConfig(), loadForecastInvoices(), loadUrencriterium(year)])
        const { lastPeriodEnd } = invoicedHours(invoices, yearStart, nextYearStart)
        const gapFrom = lastPeriodEnd ? addDaysIso(lastPeriodEnd, 1) : yearStart
        const loggedUnbilled = await loggedBillableHours(gapFrom, addDaysIso(today, 1))
        setIndustry(cfg.industry)
        setData({ cfg, invoices, threshold, loggedUnbilled })
      } catch (e) {
        setError((e as Error).message)
      }
    })()
  }, [today, year, yearStart, nextYearStart])

  const view = useMemo(() => {
    if (!data || !industry) return null
    const { cfg, invoices } = data
    const preset = presetFor(cfg, industry)
    const factors = seasonalFactors(preset, cfg.seasonalityWeight)
    const income = monthlyIncome(invoices)
    const fc = forecastIncome(income.byMonth, factors, cfg)
    const incomeYtd = [...income.byMonth].filter(([m]) => m.startsWith(String(year))).reduce((s, [, v]) => s + v, 0)
    const inv = invoicedHours(invoices, yearStart, nextYearStart)
    const rate = latestEurPerHour(invoices)
    const modelRest = fc.points.filter((p) => p.forecast != null && p.month.startsWith(String(year))).reduce((s, p) => s + (p.forecast ?? 0), 0)
    const peak = topMonths(preset, cfg.peakSlowCount, true)
    const slow = topMonths(preset, cfg.peakSlowCount, false)
    // Actuals by service month, the plan for the months not billed yet, and the
    // trend model alongside as a check on the plan.
    const trend = new Map(fc.points.filter((p) => p.forecast != null).map((p) => [p.month, p.forecast as number]))
    const actualByMonth = new Map(fc.points.filter((p) => p.actual != null).map((p) => [p.month, p.actual as number]))
    const planRows = plan?.plan ?? []
    const months = [...new Set([...actualByMonth.keys(), ...planRows.map((m) => m.month)])].sort()
    const byPlan = new Map(planRows.map((m) => [m.month, m]))
    const chart = months.map((m) => {
      const pm = byPlan.get(m)
      return {
        month: m,
        actual: pm?.status === 'invoiced' ? pm.revenue_eur : actualByMonth.get(m) ?? null,
        plan: pm?.status === 'projected' ? pm.revenue_eur : null,
        trend: trend.get(m) ?? null,
        edited: pm?.source === 'edited',
        anomaly: fc.points.find((p) => p.month === m)?.anomaly ?? null,
      }
    })
    const totals = planTotals(planRows, year)
    return { preset, fc, incomeYtd, pendingEur: income.pendingEur, invoicedYtd: inv.total, rate, modelRest, totals, peak, slow, chart }
  }, [data, industry, year, yearStart, nextYearStart, plan])

  if (error) return <Card><ErrorNote message={error} /></Card>
  if (!data || !view) return <div className="flex justify-center p-12"><LoadingSpinner /></div>

  const { cfg, threshold } = data
  const { fc, totals } = view
  const req = threshold.hours
  const projectedHours = plan ? totals.yearHours : view.invoicedYtd
  const metYtd = req != null && view.invoicedYtd >= req
  const onTrack = req != null && projectedHours >= req
  const nextYear = year + 1
  const industries = Object.keys(cfg.presets).filter((k) => k !== 'default').sort()

  return (
    <div className="space-y-6">
      <PageHeader
        title="Forecast"
        subtitle="Income and hours from your invoices, then month by month from the client calendar at your hours per day. Correct any month that is wrong; the tax figures follow."
      />

      <div className="grid gap-4 grid-cols-2 xl:grid-cols-3">
        <Tile label="Income year to date" value={eur(view.incomeYtd)} hint={view.pendingEur ? `${view.pendingEur} invoice(s) without an EUR amount not counted` : 'Invoices in EUR, void and duplicates left out'} />
        <Tile label="Hours year to date" value={`${hrs(view.invoicedYtd)} h`} hint="Invoiced, one per client and period" />
        <Tile
          label={`Projected income ${year}`}
          value={plan ? eur(totals.yearEur) : '...'}
          hint={plan
            ? `${eur(totals.restEur)} still to bill${totals.edited ? `, with ${totals.edited} month${totals.edited === 1 ? '' : 's'} you corrected` : ''}. Trend model: ${eur(view.incomeYtd + view.modelRest)}`
            : 'Loading the plan'}
        />
        <Tile
          label={`Projected hours ${year}`}
          value={plan ? `${hrs(totals.yearHours)} h` : '...'}
          hint={plan?.hoursPerDay != null ? `${hrs(totals.restHours)} h still to bill at ${hrs(plan.hoursPerDay)} h a day` : 'Hours per day not set'}
        />
        <Tile
          label={`First ${totals.nextMonths} months of ${nextYear}`}
          value={plan ? eur(totals.nextEur) : '...'}
          hint={plan ? `${hrs(totals.nextHours)} h at ${plan.eurPerHour != null ? `${eur(plan.eurPerHour)}/h` : 'no rate yet'}` : ''}
        />
        <div className="glass p-4 sm:p-5 min-w-0 col-span-2 xl:col-span-1">
          <p className="text-xs uppercase tracking-wide text-muted">Urencriterium</p>
          {req == null ? (
            <p className="mt-2 text-sm text-lemon-ink flex items-start gap-1"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> {threshold.note || 'Threshold not loaded.'}</p>
          ) : (
            <>
              <p className="mt-2 text-2xl font-semibold text-ink tabular-nums">{hrs(view.invoicedYtd)}<span className="text-base text-muted"> / {hrs(req)}</span></p>
              <div className="mt-3 h-2 rounded-full bg-chip overflow-hidden" role="progressbar" aria-valuenow={view.invoicedYtd} aria-valuemax={req}>
                <div className="h-full rounded-full" style={{ width: `${Math.min(100, (view.invoicedYtd / req) * 100)}%`, background: SKY }} />
              </div>
              <p className={`mt-2 text-xs flex items-center gap-1 ${metYtd || onTrack ? 'text-good' : 'text-lemon-ink'}`}>
                {metYtd ? <><CheckCircle2 size={12} /> Met on invoiced hours</>
                  : onTrack ? <><Clock size={12} /> On track: {hrs(projectedHours)} h by year end</>
                  : <><AlertTriangle size={12} /> Short by {hrs(req - projectedHours)} h at this pace</>}
              </p>
            </>
          )}
        </div>
      </div>

      <Card>
        <CardHeader
          title="Monthly plan"
          subtitle={`Invoiced months from their invoices; the rest from working days on the client calendar at ${plan?.hoursPerDay != null ? `${hrs(plan.hoursPerDay)} h` : 'your hours'} a day and the latest rate. Type the days or the hours where a month is wrong.`}
        />
        {planError && <ErrorNote message={planError} />}
        {plan?.warnings.map((w) => <p key={w} className="text-xs text-lemon-ink flex items-center gap-1 mb-1"><AlertTriangle size={12} /> {w}</p>)}
        {!plan ? <div className="flex justify-center p-6"><LoadingSpinner /></div> : plan.plan.length === 0 ? (
          <p className="text-sm text-muted">No plan yet: it needs an invoice with an hourly rate and your hours per day.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted border-b border-line">
                  <th className="py-2 pr-3 font-medium">Month</th>
                  <th className="py-2 pr-3 font-medium">Source</th>
                  <th className="py-2 pr-3 font-medium text-right">Working days</th>
                  <th className="py-2 pr-3 font-medium text-right">Days</th>
                  <th className="py-2 pr-3 font-medium text-right">Hours</th>
                  <th className="py-2 pr-3 font-medium text-right">Per hour</th>
                  <th className="py-2 pr-3 font-medium text-right">Income</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {plan.plan.filter((m) => m.status !== 'none' || m.month >= today.slice(0, 7)).map((m) => {
                  const open = m.status === 'projected'
                  const busy = saving === m.month
                  return (
                    <tr key={m.month} className={`border-b border-line last:border-0 ${m.month.startsWith(String(nextYear)) && m.month.endsWith('-01') ? 'border-t-2' : ''}`}>
                      <td className="py-1.5 pr-3 text-ink whitespace-nowrap">{monthTick(m.month)}</td>
                      <td className="py-1.5 pr-3">
                        {m.status === 'invoiced' ? <Chip tone="good">{m.invoice_numbers.join(', ') || 'Invoiced'}</Chip>
                          : m.source === 'edited' ? <Chip tone="warn" title={m.note ?? `Model: ${hrs(m.model_hours)} h`}>Your figure</Chip>
                          : m.status === 'projected' ? <Chip tone="info">Model</Chip>
                          : <Chip>Not billed</Chip>}
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular-nums text-muted">{open ? m.working_days : ''}</td>
                      <td className="py-1.5 pr-3 text-right">
                        {open ? (
                          <input
                            key={`d-${m.month}-${planDays(m)}`}
                            aria-label={`Days in ${m.month}`}
                            defaultValue={String(planDays(m))}
                            inputMode="decimal"
                            disabled={busy}
                            onBlur={(e) => edit(m, 'days', e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                            className={`${input} w-16 py-1 text-right tabular-nums`}
                          />
                        ) : ''}
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">
                        {open ? (
                          <input
                            key={`h-${m.month}-${m.hours}`}
                            aria-label={`Hours in ${m.month}`}
                            defaultValue={String(m.hours)}
                            inputMode="decimal"
                            disabled={busy}
                            onBlur={(e) => edit(m, 'hours', e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                            className={`${input} w-20 py-1 text-right tabular-nums`}
                          />
                        ) : <span className="text-ink">{hrs(m.hours)}</span>}
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular-nums text-muted">{m.eur_per_hour != null ? eur(m.eur_per_hour) : ''}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums text-ink">{eur(m.revenue_eur)}</td>
                      <td className="py-1.5 text-right">
                        {m.source === 'edited' && (
                          <button type="button" className={btnIcon} disabled={busy} onClick={() => reset(m)} title={`Back to the model: ${hrs(m.model_hours)} h`} aria-label={`Back to the model for ${m.month}`}>
                            <RotateCcw size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-muted">
          The plan refreshes itself every morning and on every visit: a new invoice replaces its month, and the rate follows your latest invoice. Your figures are kept until you undo them; the tax reserve on Look-through and the estimate for {nextYear} use them too.
        </p>
      </Card>

      <Card>
        <CardHeader
          title="Monthly income"
          subtitle={fc.method === 'none' ? 'No income yet' : 'Invoiced by service month, the plan for the months ahead, and the trend model as a check'}
        />
        {fc.method === 'none' ? <p className="text-sm text-muted">{METHOD_TEXT.none}</p> : (
          <>
            <div className="h-72" aria-label="Monthly income, actual and forecast">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={view.chart} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={chart.grid} />
                  <XAxis dataKey="month" tickFormatter={monthTick} tick={AXIS} axisLine={false} tickLine={false} minTickGap={16} />
                  <YAxis tick={AXIS} axisLine={false} tickLine={false} tickFormatter={(v: number) => eur(v)} width={84} />
                  <Tooltip
                    cursor={{ fill: chart.cursor }}
                    contentStyle={TIP}
                    labelFormatter={(l) => monthTick(String(l))}
                    formatter={(v: number, name: string, item: { payload?: { anomaly?: { z: number } | null; edited?: boolean } }) => {
                      const flag = name === 'Invoiced' && item.payload?.anomaly ? ' (unusual month)' : name === 'Plan' && item.payload?.edited ? ' (your figure)' : ''
                      return [`${eur(v)}${flag}`, name]
                    }}
                  />
                  <Bar dataKey="actual" name="Invoiced" fill={SKY} radius={[4, 4, 0, 0]} maxBarSize={24} />
                  <Bar dataKey="plan" name="Plan" fill={AMBER} radius={[4, 4, 0, 0]} maxBarSize={24} />
                  <Line dataKey="trend" name="Trend model" stroke={NEUTRAL} strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
              <span className="flex items-center gap-1.5"><span className="inline-block w-3 h-3 rounded-sm" style={{ background: SKY }} /> Invoiced</span>
              <span className="flex items-center gap-1.5"><span className="inline-block w-3 h-3 rounded-sm" style={{ background: AMBER }} /> Plan</span>
              <span className="flex items-center gap-1.5"><span className="inline-block w-4 border-t-2 border-dashed" style={{ borderColor: NEUTRAL }} /> Trend model</span>
            </div>
            <p className="mt-3 text-xs text-muted">
              {METHOD_TEXT[fc.method]} {fc.historyUsed} month{fc.historyUsed === 1 ? '' : 's'} of history used (window {cfg.historyMonths}); market season from {industry} at weight {cfg.seasonalityWeight}.
            </p>
          </>
        )}
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title="Hours for the year" subtitle={`To ${dayLabel(yearEnd)}, from the monthly plan`} />
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-4"><dt className="text-muted">Invoiced so far</dt><dd className="tabular-nums text-ink">{hrs(view.invoicedYtd)} h</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-muted">Still to bill this year</dt><dd className="tabular-nums text-ink">{plan ? `${hrs(totals.restHours)} h` : '...'}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-muted">Logged in DTrack, not yet invoiced</dt><dd className="tabular-nums text-ink">{hrs(data.loggedUnbilled)} h</dd></div>
            <div className="flex justify-between gap-4 border-t border-line pt-2"><dt className="text-body font-medium">Projected for {year}</dt><dd className="tabular-nums text-ink font-semibold">{hrs(projectedHours)} h</dd></div>
          </dl>
          <p className="mt-2 text-xs text-muted">DTrack is shown as a check on the plan; it does not change it. <Link to="/time" className="underline">Logged time</Link>.</p>
        </Card>

        <Card>
          <CardHeader
            title="Market season"
            subtitle="Consulting demand by month, 0 to 100"
            action={
              <select aria-label="Industry" value={industry} onChange={(e) => setIndustry(e.target.value)} className={`${input} max-w-[12rem]`}>
                {industries.map((k) => <option key={k} value={k}>{k}{k === cfg.industry ? ' (default)' : ''}</option>)}
              </select>
            }
          />
          <div className="h-48" aria-label={`Demand index for ${industry}`}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={view.preset.map((v, i) => ({ m: monthName(i), v, i }))} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={chart.grid} />
                <XAxis dataKey="m" tick={AXIS} axisLine={false} tickLine={false} interval={0} />
                <YAxis tick={AXIS} axisLine={false} tickLine={false} />
                <Tooltip cursor={{ fill: chart.cursor }} contentStyle={TIP}
                  formatter={(v: number, _n, item: { payload?: { i: number } }) => {
                    const i = item.payload?.i ?? -1
                    return [`${v}${view.peak.includes(i) ? ', peak' : view.slow.includes(i) ? ', slow' : ''}`, 'Demand']
                  }} />
                <Bar dataKey="v" name="Demand" radius={[4, 4, 0, 0]} maxBarSize={24}>
                  {view.preset.map((_, i) => <Cell key={i} fill={view.peak.includes(i) ? SKY : view.slow.includes(i) ? AMBER : NEUTRAL} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
            <span className="flex items-center gap-1.5"><span className="inline-block w-3 h-3 rounded-sm" style={{ background: SKY }} /> Peak</span>
            <span className="flex items-center gap-1.5"><span className="inline-block w-3 h-3 rounded-sm" style={{ background: AMBER }} /> Slow</span>
          </div>
          <p className="mt-3 text-sm text-body">
            Demand peaks in {monthList(view.peak)}. It is slowest in {monthList(view.slow)}, so line up your next contract before then; roles that open in the peak months are the ones to land.
          </p>
          {industry !== cfg.industry && <p className="mt-1 text-xs text-muted">Showing {industry} for comparison; the forecast above uses it too until you switch back.</p>}
        </Card>
      </div>

      <Card>
        <CardHeader title="Unusual months" subtitle={`Income more than ${cfg.anomalyZ} standard deviations from your average, after the market season`} />
        {fc.historyUsed < cfg.minModelMonths ? <p className="text-sm text-muted">Needs at least {cfg.minModelMonths} months of income.</p>
          : fc.anomalies.length === 0 ? <p className="text-sm text-good flex items-center gap-2"><CheckCircle2 size={14} /> No unusual months.</p> : (
            <ul className="space-y-2">
              {fc.anomalies.map((a) => (
                <li key={a.month} className="text-sm text-body flex gap-2">
                  <AlertTriangle size={14} className="text-lemon-ink mt-0.5 shrink-0" />
                  <span>
                    {monthName(monthIndex(a.month), 'long')} {a.month.slice(0, 4)}: {eur(a.value)}, {a.value > a.expected ? 'above' : 'below'} the usual {eur(a.expected)} for that month (z {a.z.toFixed(1)}).
                  </span>
                </li>
              ))}
            </ul>
          )}
      </Card>

      <Card>
        <div className="flex gap-2 text-sm text-body">
          <Info size={16} className="mt-0.5 shrink-0 text-lemon-ink" />
          <p>
            The plan uses your latest invoiced EUR per hour for months not yet invoiced, at the working days of the client calendar times your hours per day, unless you set a month's days or hours; the trend model is shown for comparison. Income counts every invoice with an EUR amount except voided ones and linked duplicates, by service month (period start, else issue date).
            Smoothing, band, history window, seasonality and calendar settings are in app config.
          </p>
        </div>
      </Card>
    </div>
  )
}
