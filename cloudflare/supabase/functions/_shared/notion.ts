// Pure rules behind the Notion Money link, and a paced Notion API client.
//
// A line is compared in "Notion terms" (a View): what its page shows. Each link keeps
// the View both sides last agreed on (synced). A field whose page value differs from
// synced was edited in Notion; a field whose Nexus value differs was changed in Nexus.
// Notion is the master for classification (category, group, tags, reviewed): its edit
// wins, also when Nexus changed the same field. The bank owns the facts (name, date,
// amount, type, account, description): an edit in Notion is written back over.
import type { AppConfig } from "./config.ts";

export interface NotionProps {
  item: string; date: string; amount: string; type: string; account: string; description: string;
  nexus_id: string; category: string; group: string; reviewed: string;
  tags: Record<string, string>;
  /** Optional: a number property with the amount signed, minus for money out. */
  signed?: string;
}
export interface NotionSettings {
  props: NotionProps;
  types: { income: string; expense: string; transfer: string };
  groups: Record<string, string>;
}

/** Tag value (slug) to the label Notion shows, per tags dimension. */
export type Labels = Record<string, Map<string, string>>;

export interface NotionLine {
  id: string; booked_on: string; amount: number; merchant: string | null; payee: string | null; description: string | null;
  account: string; category: string; category_group: string | null; category_source: string; own: boolean;
  review_status: string; tags: Record<string, string>; page_id: string | null; synced: View | null; link_status: string | null;
}

export interface View {
  item: string; date: string; amount: number; type: string; account: string; description: string;
  category: string | null; group: string | null; reviewed: boolean;
  tags: Record<string, string | null>;
  signed?: number;
}

export interface Change {
  category?: string | null;
  group?: string | null;
  tags?: Record<string, string | null>;
  reviewed?: boolean;
}

const MAX_TEXT = 2000; // Notion's limit for one rich text item

function json<T>(cfg: AppConfig, key: string): T {
  const raw = cfg[key];
  if (!raw) throw new Error(`app_config ${key} is missing`);
  try { return JSON.parse(raw) as T; } catch { throw new Error(`app_config ${key} is not valid JSON`); }
}

export function parseSettings(cfg: AppConfig): NotionSettings {
  return { props: json(cfg, "notion.properties"), types: json(cfg, "notion.types"), groups: json(cfg, "notion.category_groups") };
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const clean = (s: string | null | undefined) => (s ?? "").trim();

/** The line as its Notion page should show it. */
export function lineView(l: NotionLine, s: NotionSettings, labels: Labels): View {
  const tags: Record<string, string | null> = {};
  for (const dim of Object.keys(s.props.tags)) {
    const v = l.tags[dim];
    tags[dim] = v ? labels[dim]?.get(v) ?? v : null;
  }
  return {
    item: (clean(l.merchant) || clean(l.payee) || clean(l.description)).slice(0, MAX_TEXT),
    date: l.booked_on.slice(0, 10),
    amount: round2(Math.abs(Number(l.amount))),
    type: l.own ? s.types.transfer : Number(l.amount) < 0 ? s.types.expense : s.types.income,
    account: clean(l.account).slice(0, MAX_TEXT),
    description: clean(l.description).slice(0, MAX_TEXT),
    category: l.category || null,
    group: l.category_group ?? s.groups[l.category] ?? null,
    reviewed: l.review_status === "confirmed",
    tags,
    ...(s.props.signed ? { signed: round2(Number(l.amount)) } : {}),
  };
}

const text = (content: string) => (content ? [{ text: { content } }] : []);
const select = (name: string | null) => ({ select: name ? { name } : null });

/** Notion page properties for a view. */
export function toProperties(v: View, nexusId: string, s: NotionSettings): Record<string, unknown> {
  const p = s.props;
  const out: Record<string, unknown> = {
    [p.item]: { title: text(v.item) },
    [p.date]: { date: { start: v.date } },
    [p.amount]: { number: v.amount },
    [p.type]: select(v.type),
    [p.account]: { rich_text: text(v.account) },
    [p.description]: { rich_text: text(v.description) },
    [p.nexus_id]: { rich_text: text(nexusId) },
    [p.category]: select(v.category),
    [p.group]: select(v.group),
    [p.reviewed]: { checkbox: v.reviewed },
  };
  for (const [dim, name] of Object.entries(p.tags)) out[name] = select(v.tags[dim] ?? null);
  if (p.signed) out[p.signed] = { number: v.signed ?? null };
  return out;
}

// deno-lint-ignore no-explicit-any
type Json = any;
const plain = (rich: Json) => (Array.isArray(rich) ? rich.map((r: Json) => r?.plain_text ?? r?.text?.content ?? "").join("") : "");

export interface PageRead { nexusId: string; pageId: string; edited: string; view: View }

/** What a Notion page shows, in the same terms as lineView. */
export function pageView(page: Json, s: NotionSettings): PageRead {
  const p = s.props;
  const prop = (name: string) => page?.properties?.[name] ?? {};
  const sel = (name: string) => (prop(name).select?.name as string | undefined) ?? null;
  const tags: Record<string, string | null> = {};
  for (const [dim, name] of Object.entries(p.tags)) tags[dim] = sel(name);
  return {
    nexusId: plain(prop(p.nexus_id).rich_text).trim(),
    pageId: String(page?.id ?? ""),
    edited: String(page?.last_edited_time ?? ""),
    view: {
      item: plain(prop(p.item).title),
      date: String(prop(p.date).date?.start ?? "").slice(0, 10),
      amount: round2(Number(prop(p.amount).number ?? 0)),
      type: sel(p.type) ?? "",
      account: plain(prop(p.account).rich_text),
      description: plain(prop(p.description).rich_text),
      category: sel(p.category),
      group: sel(p.group),
      reviewed: prop(p.reviewed).checkbox === true,
      tags,
      ...(p.signed ? { signed: round2(Number(prop(p.signed).number ?? 0)) } : {}),
    },
  };
}

function canon(v: View | null | undefined): string {
  if (!v) return "";
  const tags = Object.keys(v.tags ?? {}).sort().map((k) => [k, v.tags[k] ?? null]);
  return JSON.stringify([v.item, v.date, round2(v.amount), v.type, v.account, v.description, v.category ?? null, v.group ?? null, !!v.reviewed, tags,
    v.signed === undefined ? null : round2(v.signed)]);
}
export const sameView = (a: View | null | undefined, b: View | null | undefined) => canon(a) === canon(b);

const BANK: (keyof View)[] = ["item", "date", "amount", "type", "account", "description", "signed"];

export interface PullPlan {
  applies: { txn: string; change: Change }[];
  repush: string[];
  unknown: { txn: string; field: string; value: string }[];
  seen: Map<string, View>;
  newest: string | null;
}

/** Notion edits to apply in Nexus, from the pages edited since the last run. */
export function planPull(lines: NotionLine[], pages: Json[], s: NotionSettings, labels: Labels): PullPlan {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const out: PullPlan = { applies: [], repush: [], unknown: [], seen: new Map(), newest: null };
  for (const page of pages) {
    const r = pageView(page, s);
    if (r.edited && (!out.newest || r.edited > out.newest)) out.newest = r.edited;
    const l = byId.get(r.nexusId);
    if (!l || !l.synced || l.link_status !== "active" || l.page_id !== r.pageId) continue;
    const P = r.view, S = l.synced;
    out.seen.set(l.id, P);
    const change: Change = {};
    if ((P.category ?? null) !== (S.category ?? null)) change.category = P.category;
    if ((P.group ?? null) !== (S.group ?? null)) {
      const category = "category" in change ? change.category : l.category;
      change.group = P.group && P.group !== (category ? s.groups[category] : undefined) ? P.group : null;
    }
    const tags: Record<string, string | null> = {};
    for (const dim of Object.keys(s.props.tags)) {
      const now = P.tags[dim] ?? null;
      if (now === (S.tags?.[dim] ?? null)) continue;
      if (now === null) { tags[dim] = null; continue; }
      const value = [...(labels[dim] ?? new Map()).entries()].find(([, label]) => label === now)?.[0];
      if (value === undefined) { out.unknown.push({ txn: l.id, field: s.props.tags[dim], value: now }); continue; }
      tags[dim] = value;
    }
    if (Object.keys(tags).length) change.tags = tags;
    if (P.reviewed !== !!S.reviewed) change.reviewed = P.reviewed;
    if (Object.keys(change).length) out.applies.push({ txn: l.id, change });
    if (BANK.some((k) => JSON.stringify(P[k]) !== JSON.stringify(S[k]))) out.repush.push(l.id);
  }
  return out;
}

export interface PushOp { kind: "create" | "update"; txn: string; pageId: string | null; view: View }
export interface PushPlan { writes: PushOp[]; recordOnly: { txn: string; pageId: string; view: View }[]; left: number }

/** Pages to make or change so Notion shows every line as Nexus has it now. */
export function planPush(lines: NotionLine[], seen: Map<string, View>, repush: Set<string>, s: NotionSettings, labels: Labels, maxWrites: number): PushPlan {
  const out: PushPlan = { writes: [], recordOnly: [], left: 0 };
  for (const l of lines) {
    if (l.link_status === "removed") continue;
    const D = lineView(l, s, labels);
    let op: PushOp | null = null;
    if (!l.page_id) op = { kind: "create", txn: l.id, pageId: null, view: D };
    else if (seen.has(l.id) && sameView(seen.get(l.id), D) && !repush.has(l.id)) {
      if (!sameView(l.synced, D)) out.recordOnly.push({ txn: l.id, pageId: l.page_id, view: D });
    } else if (repush.has(l.id) || !sameView(l.synced, D)) op = { kind: "update", txn: l.id, pageId: l.page_id, view: D };
    if (!op) continue;
    if (out.writes.length < maxWrites) out.writes.push(op);
    else out.left++;
  }
  return out;
}

/** Properties the Money data source lacks or has with another type, by name. */
export function missingProperties(schema: Record<string, { type?: string }>, s: NotionSettings): string[] {
  const p = s.props;
  const want: [string, string][] = [
    [p.item, "title"], [p.date, "date"], [p.amount, "number"], [p.type, "select"], [p.account, "rich_text"],
    [p.description, "rich_text"], [p.nexus_id, "rich_text"], [p.category, "select"], [p.group, "select"], [p.reviewed, "checkbox"],
    ...Object.values(p.tags).map((n): [string, string] => [n, "select"]),
    ...(p.signed ? [[p.signed, "number"] as [string, string]] : []),
  ];
  return want.filter(([name, type]) => schema?.[name]?.type !== type).map(([name, type]) => `${name} (${type})`);
}

export class NotionError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); }
}

export interface NotionClient { call<T = Json>(method: string, path: string, body?: unknown): Promise<T> }

/** Notion API calls at a steady pace; one wait and retry on 429. */
export function notionClient(base: string, version: string, token: string, perSecond: number, fetchFn: typeof fetch = fetch): NotionClient {
  if (!(perSecond > 0)) throw new Error("notion.requests_per_second must be above 0");
  const gap = 1000 / perSecond;
  let last = 0;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  return {
    async call<T>(method: string, path: string, body?: unknown): Promise<T> {
      for (let attempt = 0; attempt < 2; attempt++) {
        const due = last + gap - Date.now();
        if (due > 0) await wait(due);
        last = Date.now();
        const res = await fetchFn(`${base}${path}`, {
          method,
          headers: { Authorization: `Bearer ${token}`, "Notion-Version": version, "Content-Type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (res.status === 429 && attempt === 0) {
          const after = Number(res.headers.get("retry-after"));
          await res.body?.cancel();
          if (Number.isFinite(after) && after > 0) await wait(after * 1000);
          continue;
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const code = String(data?.code ?? "");
          throw new NotionError(`Notion ${method} ${path.split("?")[0]}: ${res.status} ${code}`.trim(), res.status, code);
        }
        return data as T;
      }
      throw new NotionError(`Notion ${method} ${path}: rate limited`, 429, "rate_limited");
    },
  };
}
