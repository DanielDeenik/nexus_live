import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Trash2 } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { LoadingSpinner } from '../components/ui/LoadingSpinner'
import { Chip, ErrorNote, Field, PageHeader, Tile, btnGhost, btnIcon, btnPrimary, input } from '../components/time/ui'
import { supabase } from '../lib/supabase'
import { eur } from '../lib/nexus'
import { signed, whenLabel } from '../lib/moneyNow'
import {
  type PlanAhead as Data, type PlanStatus, type PlannedCost, fitLine, investPerMonth, monthLabel, monthToDate, readAmount, roomSummary,
} from '../lib/planAhead'

// Plan ahead: holidays and bigger costs, and the month each one fits. Starts from free to spend
// now (Money now), adds the invoices to come less their tax, takes off living costs and investing
// (the forecast), and keeps a buffer of living costs untouched. What you add here shows on the
// phone's Plan tab.

const STATUS_TONE: Record<PlanStatus, 'muted' | 'info' | 'good' | 'bad'> = { planned: 'muted', booked: 'info', paid: 'good', dropped: 'bad' }
const STATE_TONE = { fits: 'good', later: 'warn', not_yet: 'bad' } as const

function Amount({ value }: { value: number }) {
  const s = signed(value, eur)
  return <span className={`tabular-nums ${s.tone === 'good' ? 'text-good' : s.tone === 'bad' ? 'text-bad' : 'text-muted'}`}>{s.text}</span>
}

interface Draft { kind: string; title: string; amount: string; month: string; note: string }

export function PlanAhead() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [draft, setDraft] = useState<Draft>({ kind: '', title: '', amount: '', month: '', note: '' })

  const load = useCallback(async () => {
    setLoading(true)
    const { data: d, error: failed } = await supabase.rpc('nx_plan_ahead')
    if (failed) setError(failed.message)
    else { setData(d as Data); setError('') }
    setLoading(false)
  }, [])

  useEffect(() => { void load() }, [load])

  const kind = draft.kind || data?.kinds[0]?.key || ''

  const add = async () => {
    const amount = readAmount(draft.amount)
    if (!draft.title.trim() || amount == null || !kind) { setError('Give it a name, a kind and an amount above zero.'); return }
    setSaving(true)
    const { error: failed } = await supabase.from('nx_planned_costs').insert({
      kind, title: draft.title.trim(), amount_eur: amount, wanted_month: monthToDate(draft.month), note: draft.note.trim() || null,
      position: (data?.costs.length ?? 0) + (data?.done.length ?? 0),
    })
    setSaving(false)
    if (failed) { setError(failed.message); return }
    setDraft({ kind, title: '', amount: '', month: '', note: '' })
    await load()
  }

  const setStatus = async (c: PlannedCost, status: PlanStatus) => {
    const { error: failed } = await supabase.from('nx_planned_costs').update({ status }).eq('id', c.id)
    if (failed) setError(failed.message)
    else await load()
  }

  const remove = async (c: PlannedCost) => {
    const { error: failed } = await supabase.from('nx_planned_costs').delete().eq('id', c.id)
    if (failed) setError(failed.message)
    else await load()
  }

  if (loading && !data) return <div className="flex justify-center py-16"><LoadingSpinner /></div>
  if (!data) return <Card><p className="text-sm text-bad">Plan ahead could not load: {error}</p></Card>

  const now = new Date()
  const kindLabel = (k: string) => data.kinds.find((x) => x.key === k)?.label ?? k
  const { first, most } = roomSummary(data.months)
  const invest = investPerMonth(data.months)
  const last = data.months[data.months.length - 1]?.month

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Nexus Decision"
        title="Plan ahead"
        subtitle={`When you can pay for holidays and bigger costs. From free to spend now (${whenLabel(data.as_of, now)}) and the forecast (${whenLabel(data.forecast_at, now)}), through ${monthLabel(last)}. Shows on the phone under Plan.`}
      />
      <ErrorNote message={error} />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile label="Free to spend now" value={signed(data.start_eur, eur).text} hint={<Link to="/" className="underline">Money now</Link>} />
        <Tile label="Kept untouched" value={eur(data.buffer_eur)} hint={`${data.buffer_months} month${data.buffer_months === 1 ? '' : 's'} of living costs (setting plan_ahead.buffer_months)`} />
        <Tile label="First month with room" value={first ? monthLabel(first.month) : 'None yet'} hint={first ? `${eur(first.room_eur)} to spend then` : `Not in the months ahead after the costs below`} />
        <Tile label="Investing a month" value={eur(invest)} hint="As the forecast counts it; less investing frees room" />
      </div>

      {!first && data.months.length > 0 && (
        <Card className="border-lemon">
          <p className="text-sm text-body">
            No month ahead has room: after tax, living costs and {eur(invest)} investing a month, free money stays below the {eur(data.buffer_eur)} you keep untouched.
            Each cost below says how much less to invest a month to have it by the month you want.
          </p>
        </Card>
      )}
      {data.months.length === 0 && (
        <Card className="border-lemon"><p className="text-sm text-body">No forecast yet. Open <Link to="/forecast" className="underline">Forecast</Link> once and come back.</p></Card>
      )}

      <Card className="flex flex-col gap-3">
        <h3 className="text-lg font-semibold text-ink">Holidays and bigger costs</h3>
        {data.costs.length === 0 && <p className="text-sm text-muted">Nothing planned yet. Add a holiday or a bigger cost below to see when it fits.</p>}
        <ul className="divide-y divide-line">
          {data.costs.map((c) => (
            <li key={c.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">
                  {c.title} <span className="font-normal text-muted">· {kindLabel(c.kind)}{c.wanted_month ? ` · wanted ${monthLabel(c.wanted_month)}` : ''}</span>
                </p>
                <p className="text-sm text-body">{fitLine(c, eur)}</p>
                {c.note && <p className="text-xs text-muted">{c.note}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold tabular-nums text-ink">{eur(c.amount_eur)}</span>
                {c.state && <Chip tone={STATE_TONE[c.state]}>{c.state === 'fits' ? 'Fits' : c.state === 'later' ? 'Later' : 'Not yet'}</Chip>}
                <Chip tone={STATUS_TONE[c.status]}>{c.status}</Chip>
                {c.status === 'planned' && <button type="button" className={btnGhost} onClick={() => void setStatus(c, 'booked')}>Booked</button>}
                <button type="button" className={btnGhost} onClick={() => void setStatus(c, 'paid')}>Paid</button>
                <button type="button" className={btnGhost} onClick={() => void setStatus(c, 'dropped')}>Drop</button>
              </div>
            </li>
          ))}
        </ul>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6 items-end border-t border-line pt-3">
          <Field label="Kind">
            <select className={`${input} w-full`} value={kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })}>
              {data.kinds.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
            </select>
          </Field>
          <Field label="What" className="lg:col-span-2">
            <input className={`${input} w-full`} value={draft.title} placeholder="Summer holiday" onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </Field>
          <Field label="Amount (EUR)">
            <input className={`${input} w-full`} type="number" min="0" step="any" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />
          </Field>
          <Field label="Wanted in (empty: as soon as it fits)">
            <input className={`${input} w-full`} type="month" value={draft.month} onChange={(e) => setDraft({ ...draft, month: e.target.value })} />
          </Field>
          <button type="button" className={btnPrimary} disabled={saving} onClick={() => void add()}>{saving ? 'Adding' : 'Add'}</button>
          <Field label="Note" className="sm:col-span-2 lg:col-span-6">
            <input className={`${input} w-full`} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          </Field>
        </div>
      </Card>

      <Card className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-lg font-semibold text-ink">Month by month</h3>
          <span className="text-xs text-muted text-right">In: invoices due then, and invoices not sent yet less their tax. Room: what that month can pay without a later month dropping below {eur(data.buffer_eur)}.</span>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-muted">
              <th className="py-1 text-left font-normal">Month</th>
              <th className="py-1 pl-3 text-right font-normal">In</th>
              <th className="py-1 pl-3 text-right font-normal">Living</th>
              <th className="py-1 pl-3 text-right font-normal">Investing</th>
              <th className="py-1 pl-3 text-right font-normal">Planned</th>
              <th className="py-1 pl-3 text-right font-normal">Free after</th>
              <th className="py-1 pl-3 text-left font-normal w-1/5">Room</th>
            </tr>
          </thead>
          <tbody>
            {data.months.map((m) => (
              <tr key={m.month} className="border-t border-line">
                <td className="py-2 text-body">{monthLabel(m.month)}</td>
                <td className="py-2 pl-3 text-right">{m.in_eur ? <Amount value={m.in_eur} /> : ''}</td>
                <td className="py-2 pl-3 text-right">{m.living_eur ? <Amount value={-m.living_eur} /> : ''}</td>
                <td className="py-2 pl-3 text-right">{m.invest_eur ? <Amount value={-m.invest_eur} /> : ''}</td>
                <td className="py-2 pl-3 text-right">{m.planned_eur ? <Amount value={-m.planned_eur} /> : ''}</td>
                <td className="py-2 pl-3 text-right"><Amount value={m.free_eur} /></td>
                <td className="py-2 pl-3">
                  <div className="flex items-center gap-2">
                    <div className="h-2 flex-1 rounded-full bg-chip" aria-hidden="true">
                      <div className="h-2 rounded-full bg-good" style={{ width: `${most && most.room_eur > 0 ? Math.round((m.room_eur / most.room_eur) * 100) : 0}%` }} />
                    </div>
                    <span className="text-xs tabular-nums text-muted w-20 text-right">{eur(m.room_eur)}</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {data.done.length > 0 && (
        <Card className="flex flex-col gap-2">
          <h3 className="text-lg font-semibold text-ink">Paid and dropped</h3>
          <ul className="divide-y divide-line">
            {data.done.map((c) => (
              <li key={c.id} className="py-2 flex items-center justify-between gap-3 text-sm">
                <span className="text-body">{c.title} <span className="text-muted">· {kindLabel(c.kind)}</span></span>
                <span className="flex items-center gap-2">
                  <span className="tabular-nums">{eur(c.amount_eur)}</span>
                  <Chip tone={STATUS_TONE[c.status]}>{c.status}</Chip>
                  <button type="button" className={btnGhost} onClick={() => void setStatus(c, 'planned')}>Plan again</button>
                  <button type="button" className={btnIcon} title="Delete" onClick={() => void remove(c)}><Trash2 size={14} /></button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
