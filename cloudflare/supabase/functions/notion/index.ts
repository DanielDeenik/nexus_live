// notion: the Notion Money link. Every bank line from notion.sync_from on is a page in
// the Money database; what is classified there comes back into Nexus.
//
// POST { mode: "sync" }   the scheduler: everyone with Notion connected; signed in: yourself
//
// A run first reads the pages edited since the last run and applies their
// classification edits (Notion wins), then writes the pages whose line changed in
// Nexus and makes pages for new lines, up to notion.max_writes_per_run. Bank facts
// edited in Notion are written back. A page deleted in Notion is not made again.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { adminClient, authorize } from "../_shared/client.ts";
import { asRun } from "../_shared/harness.ts";
import { type AppConfig, loadConfig, need } from "../_shared/config.ts";
import { type Connection, connections, markConnection, readSecret } from "../_shared/connect.ts";
import { json, preflight } from "../_shared/cors.ts";
import {
  type Change, type Labels, type NotionClient, notionClient, NotionError, type NotionLine, parseSettings, planPull, planPush, toProperties, type View,
} from "../_shared/notion.ts";

/** What a run needs from the database, so the run can be tested without one. */
export interface Store {
  lines(userId: string, from: string): Promise<NotionLine[]>;
  labels(userId: string, dims: string[]): Promise<Labels>;
  apply(userId: string, txn: string, change: Change): Promise<Record<string, unknown>>;
  saveLink(userId: string, txn: string, pageId: string, view: View, status: "active" | "removed"): Promise<void>;
}

export function supabaseStore(db: SupabaseClient): Store {
  return {
    async lines(userId, from) {
      const out: NotionLine[] = [];
      const size = 1000;
      for (let a = 0; ; a += size) {
        const { data, error } = await db.rpc("nx_notion_lines", { p_user: userId, p_from: from }).range(a, a + size - 1);
        if (error) throw new Error(error.message);
        out.push(...((data ?? []) as NotionLine[]));
        if ((data ?? []).length < size) return out;
      }
    },
    async labels(userId, dims) {
      const out: Labels = {};
      for (const d of dims) {
        const { data, error } = await db.rpc("nx_tag_values", { p_user: userId, p_dimension: d });
        if (error) throw new Error(error.message);
        out[d] = new Map(((data ?? []) as { value: string; label: string }[]).map((r) => [r.value, r.label]));
      }
      return out;
    },
    async apply(userId, txn, change) {
      const { data, error } = await db.rpc("nx_notion_apply", { p_user: userId, p_txn: txn, p_change: change });
      if (error) throw new Error(error.message);
      return (data ?? {}) as Record<string, unknown>;
    },
    async saveLink(userId, txn, pageId, view, status) {
      const { error } = await db.from("nx_notion_links").upsert(
        { txn_id: txn, user_id: userId, page_id: pageId, synced: view, status, synced_at: new Date().toISOString() },
        { onConflict: "txn_id" },
      );
      if (error) throw new Error(error.message);
    },
  };
}

function setting(cfg: AppConfig, key: string): string {
  const v = cfg[key];
  if (!v) throw new Error(`app_config ${key} is missing`);
  return v;
}

export interface SyncResult {
  pulled: number; applied: number; confirmed: number; missing_tag: number; unknown_tags: string[];
  created: number; updated: number; recorded: number; removed: number; failed: number; left: number; first_error?: string;
  cursor: { pulled_until: string };
}

/** One run for one user. `cursor` is the connection's cursor; the new one is returned. */
export async function runSync(
  store: Store, client: NotionClient, cfg: AppConfig, userId: string, dataSourceId: string, cursor: Record<string, unknown>, now = () => new Date(),
): Promise<SyncResult> {
  const s = parseSettings(cfg);
  const from = setting(cfg, "notion.sync_from");
  const maxReads = need(cfg, "notion.max_reads_per_run");
  const overlapMs = need(cfg, "notion.pull_overlap_seconds") * 1000;
  const started = now().toISOString();
  const labels = await store.labels(userId, Object.keys(s.props.tags));
  let lines = await store.lines(userId, from);
  const r: SyncResult = {
    pulled: 0, applied: 0, confirmed: 0, missing_tag: 0, unknown_tags: [],
    created: 0, updated: 0, recorded: 0, removed: 0, failed: 0, left: 0, cursor: { pulled_until: started },
  };

  // 1. Notion edits since the last run.
  let seen = new Map<string, View>();
  let repush = new Set<string>();
  const last = typeof cursor?.pulled_until === "string" ? cursor.pulled_until : null;
  if (last) {
    const since = new Date(Date.parse(last) - overlapMs).toISOString();
    // deno-lint-ignore no-explicit-any
    const pages: any[] = [];
    let next: string | undefined;
    do {
      // deno-lint-ignore no-explicit-any
      const res = await client.call<any>("POST", `/data_sources/${dataSourceId}/query`, {
        filter: { timestamp: "last_edited_time", last_edited_time: { on_or_after: since } },
        sorts: [{ timestamp: "last_edited_time", direction: "ascending" }],
        page_size: 100,
        ...(next ? { start_cursor: next } : {}),
      });
      pages.push(...(res.results ?? []));
      next = res.has_more ? res.next_cursor ?? undefined : undefined;
    } while (next && pages.length < maxReads);
    const plan = planPull(lines, pages, s, labels);
    r.pulled = pages.length;
    // Read only part of what changed: carry on from the newest page read.
    if (next && plan.newest) r.cursor.pulled_until = plan.newest;
    for (const a of plan.applies) {
      const out = await store.apply(userId, a.txn, a.change);
      r.applied++;
      if (out.confirmed) r.confirmed++;
      if (out.missing_tag) r.missing_tag++;
    }
    r.unknown_tags = plan.unknown.map((u) => `${u.field}: ${u.value}`);
    seen = plan.seen;
    repush = new Set(plan.repush);
    if (plan.applies.length) lines = await store.lines(userId, from);
  }

  // 2. Nexus to Notion.
  const push = planPush(lines, seen, repush, s, labels, need(cfg, "notion.max_writes_per_run"));
  r.left = push.left;
  for (const o of push.recordOnly) {
    await store.saveLink(userId, o.txn, o.pageId, o.view, "active");
    r.recorded++;
  }
  for (const o of push.writes) {
    const properties = toProperties(o.view, o.txn, s);
    try {
      if (o.kind === "create") {
        const page = await client.call<{ id: string }>("POST", "/pages", { parent: { type: "data_source_id", data_source_id: dataSourceId }, properties });
        await store.saveLink(userId, o.txn, page.id, o.view, "active");
        r.created++;
      } else {
        await client.call("PATCH", `/pages/${o.pageId}`, { properties });
        await store.saveLink(userId, o.txn, o.pageId!, o.view, "active");
        r.updated++;
      }
    } catch (e) {
      if (o.kind === "update" && await pageGone(client, o.pageId!, e)) {
        const l = lines.find((x) => x.id === o.txn);
        await store.saveLink(userId, o.txn, o.pageId!, l?.synced ?? o.view, "removed");
        r.removed++;
        continue;
      }
      r.failed++;
      r.first_error ??= (e as Error).message;
    }
  }
  return r;
}

/** A page deleted in Notion: gone (404), or in the trash when the write was refused. */
async function pageGone(client: NotionClient, pageId: string, e: unknown): Promise<boolean> {
  if (!(e instanceof NotionError)) return false;
  if (e.status === 404) return true;
  if (e.status !== 400) return false;
  try {
    const p = await client.call<{ in_trash?: boolean; archived?: boolean }>("GET", `/pages/${pageId}`);
    return p.in_trash === true || p.archived === true;
  } catch (e2) {
    return e2 instanceof NotionError && e2.status === 404;
  }
}

export async function syncUser(db: SupabaseClient, cfg: AppConfig, userId: string, conn: Connection): Promise<SyncResult | { skipped: string }> {
  const token = await readSecret(db, conn);
  if (!token) return { skipped: "not connected" };
  const dataSourceId = String((conn.settings as Record<string, unknown> | null)?.data_source_id ?? "");
  if (!dataSourceId) throw new Error("no Notion database chosen; connect again");
  const client = notionClient(setting(cfg, "notion.api_base"), setting(cfg, "notion.api_version"), token, need(cfg, "notion.requests_per_second"));
  // One run at a time per user, so a manual run beside the scheduled one makes no page twice.
  const base = { ...(conn.cursor ?? {}) };
  delete base.running_until;
  const nowIso = new Date().toISOString();
  const until = new Date(Date.now() + need(cfg, "notion.run_lock_seconds") * 1000).toISOString();
  const { data: claimed, error } = await db.from("integration_connections")
    .update({ cursor: { ...base, running_until: until } })
    .eq("user_id", userId).eq("provider", "notion")
    .or(`cursor->>running_until.is.null,cursor->>running_until.lt.${nowIso}`)
    .select("user_id");
  if (error) throw new Error(error.message);
  if (!claimed?.length) return { skipped: "a run is already going" };
  try {
    const r = await runSync(supabaseStore(db), client, cfg, userId, dataSourceId, base);
    await markConnection(db, userId, "notion", {
      cursor: r.cursor, status: "active",
      last_error: r.failed ? `${r.failed} pages failed: ${r.first_error}` : null,
    });
    return r;
  } catch (e) {
    await markConnection(db, userId, "notion", { cursor: base });
    throw e;
  }
}

export async function handler(req: Request): Promise<Response> {
  const pf = preflight(req);
  if (pf) return pf;
  const db = adminClient();
  try {
    const who = await authorize(req, db);
    if (!who) return json({ error: "unauthorized" }, 401);
    const body = await req.json().catch(() => ({}));
    if ((body.mode ?? "sync") !== "sync") return json({ error: "unknown mode" }, 400);
    const cfg = await loadConfig(db);
    let users: string[];
    if (who.kind === "service") {
      const { data, error } = await db.from("integration_connections").select("user_id").eq("provider", "notion").neq("status", "revoked");
      if (error) throw new Error(error.message);
      users = (data ?? []).map((r) => r.user_id as string);
    } else {
      users = [who.id];
    }
    const out: Record<string, unknown>[] = [];
    for (const userId of users) {
      const conn = (await connections(db, userId)).get("notion");
      if (!conn || conn.status === "revoked") { out.push({ user: userId.slice(0, 8), skipped: "not connected" }); continue; }
      try {
        const trigger = who.kind === "service" ? "cron" : "manual";
        out.push({
          user: userId.slice(0, 8),
          ...(await asRun(db, userId, "notion_sync", trigger, null, () => syncUser(db, cfg, userId, conn), {
            summarize: (r) => r,
            problems: (r) => ("failed" in r && r.failed ? [`${r.failed} pages failed: ${r.first_error}`] : []),
          })),
        });
      } catch (e) {
        await markConnection(db, userId, "notion", { status: "error", last_error: (e as Error).message });
        out.push({ user: userId.slice(0, 8), error: (e as Error).message });
      }
    }
    return json({ ok: true, users: out });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
}

if (import.meta.main) Deno.serve(handler);
