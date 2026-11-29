// Documents: the owner's folders in the documents bucket. Business files go to the expense
// agent (and through it to the Claude batch); Important files are kept, not booked.
// The folders come from app_config documents.folders. Pure, so it is checked in
// supabase/tests/documents_web_test.ts.

export interface BusinessKind { kind: string; label: string }
export interface FolderConfig {
  business: { label: string; path: string; description: string; kinds: BusinessKind[] }
  important: { label: string; path: string; description: string; folders: string[] }
}

/** Reads documents.folders; a value without a business kind or a path is refused. */
export function parseFolders(raw: string | null | undefined): FolderConfig {
  if (!raw) throw new Error('app_config documents.folders is missing')
  const v = JSON.parse(raw) as FolderConfig
  const ok = (s: unknown) => typeof s === 'string' && /^[a-z0-9_-]+$/.test(s)
  if (!v?.business || !ok(v.business.path) || !Array.isArray(v.business.kinds) || !v.business.kinds.length) {
    throw new Error('app_config documents.folders needs business with a path and at least one kind')
  }
  if (!v.important || !ok(v.important.path) || !Array.isArray(v.important.folders)) {
    throw new Error('app_config documents.folders needs important with a path and a folders list')
  }
  return v
}

/** A folder name as a path part: lower case letters, digits and dashes. */
export const slug = (name: string) => name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

/** A stored file name: a time prefix keeps two uploads of the same name apart. */
export const fileName = (name: string, now: number) => `${now}_${name.replace(/[^A-Za-z0-9._-]/g, '_')}`

/** Where a file goes: the owner's folder, then business, or important and its folder. */
export function pathFor(userId: string, cfg: FolderConfig, where: { area: 'business' } | { area: 'important'; folder: string }, name: string, now: number): string {
  if (where.area === 'business') return `${userId}/${cfg.business.path}/${fileName(name, now)}`
  const f = slug(where.folder)
  if (!f) throw new Error('give the folder a name')
  return `${userId}/${cfg.important.path}/${f}/${fileName(name, now)}`
}

/** The Important folders to show: the configured ones and any found in storage, by name. */
export function importantFolders(cfg: FolderConfig, found: string[]): { name: string; slug: string }[] {
  const out = new Map<string, string>()
  for (const n of cfg.important.folders) out.set(slug(n), n)
  for (const s of found) if (!out.has(s)) out.set(s, s.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()))
  return [...out].map(([s, name]) => ({ slug: s, name }))
}

/** The name shown for a stored file: without its time prefix. */
export const shownName = (stored: string) => stored.replace(/^\d+_/, '')

/** What became of a Business file, from the ledger rows and model jobs that name it. */
export function businessStatus(path: string, seen: { expenses: Map<string, string>; invoices: Map<string, string>; waiting: Set<string> }): string {
  const e = seen.expenses.get(path)
  if (e) return e === 'booked' || e === 'approved' ? 'Booked' : e === 'needs_review' ? 'In Review' : e === 'rejected' ? 'Rejected' : e
  const i = seen.invoices.get(path)
  if (i) return i === 'confirmed' ? 'In income' : 'In Review'
  if (seen.waiting.has(path)) return 'Waiting for the Claude batch'
  return 'Not booked'
}

/** The upload result in a line, from the expense agent's run metrics. */
export function uploadResult(m: Record<string, number>, status: string): string {
  if (m.model_jobs_queued) return 'queued for the Claude batch (daily 07:15)'
  if (m.model_jobs_waiting) return 'already waiting for the Claude batch'
  if (m.route_book) return 'booked automatically'
  if (m.route_review || m.needs_review) return 'waiting for your review'
  if (m.invoices_ingested) return 'added to income'
  if (m.duplicates) return 'already in the ledger'
  return status
}
