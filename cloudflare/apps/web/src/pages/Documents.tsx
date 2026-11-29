import { useCallback, useEffect, useState } from 'react'
import { FolderPlus, Upload } from 'lucide-react'
import { Card, CardHeader } from '../components/ui/Card'
import { LoadingSpinner } from '../components/ui/LoadingSpinner'
import { supabase } from '../lib/supabase'
import { callNexus, documentsBucket } from '../lib/nexus'
import { type FolderConfig, businessStatus, importantFolders, parseFolders, pathFor, shownName, slug, uploadResult } from '../lib/documents'

interface Listed { path: string; name: string; at: string; url: string | null; status?: string }
interface Settings { folders: FolderConfig; listMax: number; linkSeconds: number }

async function settings(): Promise<Settings> {
  const { data, error } = await supabase.from('app_config').select('key, value')
    .in('key', ['documents.folders', 'documents.list_max', 'documents.link_seconds'])
  if (error) throw new Error(error.message)
  const v = new Map((data ?? []).map((r) => [r.key as string, String(r.value)]))
  const n = (k: string) => {
    const x = Number(v.get(k))
    if (!Number.isFinite(x) || x <= 0) throw new Error(`app_config ${k} is missing`)
    return x
  }
  return { folders: parseFolders(v.get('documents.folders')), listMax: n('documents.list_max'), linkSeconds: n('documents.link_seconds') }
}

/** The files in one folder of the owner's own area, newest first, each with an Open link. */
async function list(prefix: string, s: Settings): Promise<Listed[]> {
  const store = supabase.storage.from(await documentsBucket())
  const { data, error } = await store.list(prefix, { limit: s.listMax, sortBy: { column: 'created_at', order: 'desc' } })
  if (error) throw new Error(error.message)
  const files = (data ?? []).filter((f) => f.id)
  const paths = files.map((f) => `${prefix}/${f.name}`)
  const links = paths.length ? (await store.createSignedUrls(paths, s.linkSeconds)).data ?? [] : []
  const byPath = new Map(links.map((l) => [l.path, l.signedUrl]))
  return files.map((f, i) => ({ path: paths[i], name: shownName(f.name), at: (f.created_at ?? '').slice(0, 10), url: byPath.get(paths[i]) ?? null }))
}

/** The folders under a prefix (storage lists a folder as an entry without an id). */
async function subfolders(prefix: string): Promise<string[]> {
  const { data, error } = await supabase.storage.from(await documentsBucket()).list(prefix, { limit: 1000 })
  if (error) throw new Error(error.message)
  return (data ?? []).filter((f) => !f.id).map((f) => f.name)
}

/** What became of each Business file: its expense, its invoice, or a job waiting for the batch. */
async function withStatus(files: Listed[]): Promise<Listed[]> {
  const paths = files.map((f) => f.path)
  if (!paths.length) return files
  const [exp, inv, jobs] = await Promise.all([
    supabase.from('expenses').select('evidence_path, status').in('evidence_path', paths),
    supabase.from('invoices').select('document_path, review_state').in('document_path', paths),
    supabase.from('model_jobs').select('files').eq('status', 'pending'),
  ])
  const seen = {
    expenses: new Map((exp.data ?? []).map((r) => [r.evidence_path as string, r.status as string])),
    invoices: new Map((inv.data ?? []).map((r) => [r.document_path as string, r.review_state as string])),
    waiting: new Set((jobs.data ?? []).flatMap((j) => ((j.files ?? []) as { path: string }[]).map((f) => f.path))),
  }
  return files.map((f) => ({ ...f, status: businessStatus(f.path, seen) }))
}

function FileList({ files, empty }: { files: Listed[]; empty: string }) {
  if (!files.length) return <p className="text-sm text-muted">{empty}</p>
  return (
    <ul className="divide-y divide-line text-sm">
      {files.map((f) => (
        <li key={f.path} className="py-2 flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0 truncate text-ink">{f.url ? <a href={f.url} target="_blank" rel="noreferrer" className="underline decoration-line hover:decoration-ink">{f.name}</a> : f.name}</span>
          <span className="flex items-center gap-3 text-xs text-muted">{f.status && <span>{f.status}</span>}<span className="tabular-nums">{f.at}</span></span>
        </li>
      ))}
    </ul>
  )
}

export function Documents() {
  const [s, setS] = useState<Settings | null>(null)
  const [user, setUser] = useState<string | null>(null)
  const [kind, setKind] = useState('')
  const [business, setBusiness] = useState<Listed[]>([])
  const [folders, setFolders] = useState<{ name: string; slug: string }[]>([])
  const [open, setOpen] = useState('')
  const [important, setImportant] = useState<Listed[]>([])
  const [newFolder, setNewFolder] = useState('')
  const [log, setLog] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const load = useCallback(async () => {
    try {
      const cfg = s ?? await settings()
      const uid = user ?? (await supabase.auth.getUser()).data.user?.id ?? null
      if (!uid) throw new Error('not signed in')
      if (!s) { setS(cfg); setKind(cfg.folders.business.kinds[0].kind) }
      setUser(uid)
      setBusiness(await withStatus(await list(`${uid}/${cfg.folders.business.path}`, cfg)))
      const fs = importantFolders(cfg.folders, await subfolders(`${uid}/${cfg.folders.important.path}`))
      setFolders(fs)
      const current = open || fs[0]?.slug || ''
      setOpen(current)
      setImportant(current ? await list(`${uid}/${cfg.folders.important.path}/${current}`, cfg) : [])
    } catch (e) { setErr((e as Error).message) }
  }, [s, user, open])
  useEffect(() => { load() }, [load])

  const upload = async (files: FileList | null, where: { area: 'business' } | { area: 'important'; folder: string }) => {
    if (!files?.length || !s || !user) return
    setBusy(true); setLog([]); setErr('')
    const store = supabase.storage.from(await documentsBucket())
    for (const f of Array.from(files)) {
      try {
        const path = pathFor(user, s.folders, where, f.name, Date.now())
        const { error } = await store.upload(path, f, { contentType: f.type || undefined })
        if (error) throw error
        if (where.area === 'business') {
          const r = await callNexus<{ status: string; metrics: Record<string, number> }>('expense-agent', { mode: 'upload', path, kind })
          setLog((l) => [...l, `${f.name}: ${uploadResult(r.metrics ?? {}, r.status)}`])
        } else {
          setLog((l) => [...l, `${f.name}: kept in ${where.folder}`])
        }
      } catch (e) { setLog((l) => [...l, `${f.name}: ${(e as Error).message}`]) }
    }
    if (where.area === 'important') setOpen(slug(where.folder))
    setNewFolder('')
    setBusy(false); load()
  }

  if (err && !s) return <p className="text-sm text-bad">{err}</p>
  if (!s) return <div className="flex justify-center p-12"><LoadingSpinner /></div>
  const input = 'rounded-lg bg-card border-line text-ink text-sm'
  const pick = `rounded-lg bg-ink hover:bg-night-2 text-white text-sm px-4 py-2 flex items-center gap-2 cursor-pointer ${busy ? 'opacity-60 pointer-events-none' : ''}`
  const openName = folders.find((f) => f.slug === open)?.name ?? open

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Documents</h1>
        <div className="lemon-rule" aria-hidden="true" />
        <p className="mt-3 text-sm text-muted">Add files from your iPhone (Photos, camera, Files and iCloud Drive) or your Mac. They are stored in your own private folder.</p>
      </div>

      {(log.length > 0 || err) && (
        <Card>
          {err && <p className="text-sm text-bad">{err}</p>}
          <ul className="space-y-1 text-sm text-body">{log.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </Card>
      )}

      <Card>
        <CardHeader title={s.folders.business.label} subtitle={s.folders.business.description} />
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <select value={kind} onChange={(e) => setKind(e.target.value)} className={input} aria-label="What the files are">
            {s.folders.business.kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
          <label className={pick}>
            <Upload size={14} /> Add files
            <input type="file" multiple accept="application/pdf,image/*" className="hidden" onChange={(e) => upload(e.target.files, { area: 'business' })} />
          </label>
        </div>
        <FileList files={business} empty="Nothing here yet." />
      </Card>

      <Card>
        <CardHeader title={s.folders.important.label} subtitle={s.folders.important.description} />
        <div className="flex flex-wrap gap-2 mb-4" role="tablist" aria-label="Important folders">
          {folders.map((f) => (
            <button key={f.slug} role="tab" aria-selected={f.slug === open} onClick={() => setOpen(f.slug)}
              className={`rounded-full px-3 py-1 text-sm border ${f.slug === open ? 'bg-ink text-white border-ink' : 'border-line text-body hover:border-ink'}`}>{f.name}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <label className={pick}>
            <Upload size={14} /> Add to {openName}
            <input type="file" multiple className="hidden" onChange={(e) => upload(e.target.files, { area: 'important', folder: openName })} />
          </label>
          <span className="flex items-center gap-2">
            <input value={newFolder} onChange={(e) => setNewFolder(e.target.value)} placeholder="New folder" className={`${input} w-40`} aria-label="New folder name" />
            <label className={`rounded-lg border border-line text-ink text-sm px-3 py-2 flex items-center gap-2 ${newFolder.trim() && !busy ? 'cursor-pointer' : 'opacity-50 pointer-events-none'}`}>
              <FolderPlus size={14} /> Add files to it
              <input type="file" multiple className="hidden" disabled={!newFolder.trim()} onChange={(e) => upload(e.target.files, { area: 'important', folder: newFolder.trim() })} />
            </label>
          </span>
        </div>
        <FileList files={important} empty={`Nothing in ${openName} yet.`} />
      </Card>
    </div>
  )
}
