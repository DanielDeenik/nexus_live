// A Notion Money run end to end against an in-memory Nexus and a fake Notion: the first
// fill in batches, a classification edited in Notion coming back, a Nexus change going
// out, a bank fact put back, and a page deleted in Notion staying deleted.
import { assertEquals } from "jsr:@std/assert@1";
import { runSync, type Store } from "../functions/notion/index.ts";
import { type Change, type Labels, type NotionClient, NotionError, type NotionLine, type View } from "../functions/_shared/notion.ts";

const cfg = {
  "notion.properties": JSON.stringify({
    item: "Item", date: "Date", amount: "Amount", type: "Type", account: "Account", description: "Description",
    nexus_id: "Nexus ID", category: "Nexus category", group: "Category", reviewed: "Reviewed", tags: { worth: "Worth it" },
  }),
  "notion.types": JSON.stringify({ income: "Income", expense: "Expense", transfer: "Transfer" }),
  "notion.category_groups": JSON.stringify({ Groceries: "Living", Rental: "Housing" }),
  "notion.sync_from": "2026-01-01",
  "notion.max_reads_per_run": "500",
  "notion.max_writes_per_run": "2",
  "notion.pull_overlap_seconds": "120",
};

// deno-lint-ignore no-explicit-any
type Page = { id: string; last_edited_time: string; in_trash: boolean; properties: Record<string, any> };

function fakeNotion(clock: () => string) {
  const pages = new Map<string, Page>();
  let n = 0;
  const client: NotionClient = {
    // deno-lint-ignore no-explicit-any
    call<T>(method: string, path: string, body?: any): Promise<T> {
      if (method === "POST" && path === "/pages") {
        const id = `p${++n}`;
        pages.set(id, { id, last_edited_time: clock(), in_trash: false, properties: read(body.properties) });
        return Promise.resolve({ id } as T);
      }
      if (method === "PATCH") {
        const p = pages.get(path.split("/")[2]);
        if (!p) return Promise.reject(new NotionError("Notion PATCH: 404 object_not_found", 404, "object_not_found"));
        if (p.in_trash) return Promise.reject(new NotionError("Notion PATCH: 400 validation_error", 400, "validation_error"));
        Object.assign(p.properties, read(body.properties));
        p.last_edited_time = clock();
        return Promise.resolve({ id: p.id } as T);
      }
      if (method === "GET") return Promise.resolve(pages.get(path.split("/")[2]) as T);
      if (method === "POST" && path.endsWith("/query")) {
        const since = body.filter.last_edited_time.on_or_after;
        const results = [...pages.values()].filter((p) => !p.in_trash && p.last_edited_time >= since)
          .sort((a, b) => a.last_edited_time.localeCompare(b.last_edited_time));
        return Promise.resolve({ results, has_more: false, next_cursor: null } as T);
      }
      return Promise.reject(new Error(`unexpected ${method} ${path}`));
    },
  };
  /** What the API hands back for what was written: plain_text and the same shapes. */
  // deno-lint-ignore no-explicit-any
  function read(props: Record<string, any>) {
    // deno-lint-ignore no-explicit-any
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(props)) {
      if (v.title) out[k] = { title: v.title.map((t: { text: { content: string } }) => ({ plain_text: t.text.content })) };
      else if (v.rich_text) out[k] = { rich_text: v.rich_text.map((t: { text: { content: string } }) => ({ plain_text: t.text.content })) };
      else out[k] = v;
    }
    return out;
  }
  /** Dan editing a page by hand. */
  // deno-lint-ignore no-explicit-any
  const edit = (id: string, props: Record<string, any>) => {
    const p = pages.get(id)!;
    Object.assign(p.properties, props);
    p.last_edited_time = clock();
  };
  return { client, pages, edit };
}

function memoryStore(lines: NotionLine[]) {
  const applied: { txn: string; change: Change }[] = [];
  const labels: Labels = { worth: new Map([["need", "Need"], ["want", "Want"]]) };
  const store: Store = {
    lines: () => Promise.resolve(structuredClone(lines)),
    labels: () => Promise.resolve(labels),
    apply(_u, txn, change) {
      applied.push({ txn, change });
      const l = lines.find((x) => x.id === txn)!;
      if ("category" in change) { l.category = change.category ?? "Uncategorised"; l.category_source = change.category ? "notion" : "rule"; }
      if ("group" in change) l.category_group = change.group ?? null;
      if (change.tags) for (const [d, v] of Object.entries(change.tags)) { if (v) l.tags[d] = v; else delete l.tags[d]; }
      if (change.reviewed !== undefined) {
        if (change.reviewed && l.tags.worth) { l.review_status = "confirmed"; return Promise.resolve({ confirmed: true }); }
        if (change.reviewed) return Promise.resolve({ missing_tag: "worth" });
        l.review_status = "needs_review";
      }
      return Promise.resolve({});
    },
    saveLink(_u, txn, pageId, view: View, status) {
      const l = lines.find((x) => x.id === txn)!;
      l.page_id = pageId; l.synced = structuredClone(view); l.link_status = status;
      return Promise.resolve();
    },
  };
  return { store, applied };
}

const line = (id: string, over: Partial<NotionLine> = {}): NotionLine => ({
  id, booked_on: "2026-11-03", amount: -42.5, merchant: `Shop ${id}`, payee: null, description: null, account: "ABN AMRO current",
  category: "Groceries", category_group: null, category_source: "rule", own: false, review_status: "auto", tags: {},
  page_id: null, synced: null, link_status: null, ...over,
});

Deno.test("run: the first fill goes in batches, then Notion edits come back and Nexus changes go out", async () => {
  let minute = 0;
  const clock = () => `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`;
  const now = () => new Date(clock());
  const notion = fakeNotion(clock);
  const lines = [line("a"), line("b"), line("c")];
  const { store, applied } = memoryStore(lines);

  // Run 1: no cursor yet, two of three pages made.
  let r = await runSync(store, notion.client, cfg, "u", "ds", {}, now);
  assertEquals([r.created, r.left, r.pulled], [2, 1, 0]);
  let cursor: Record<string, unknown> = r.cursor;

  // Run 2: reads back its own pages (no change), makes the third.
  minute = 10;
  r = await runSync(store, notion.client, cfg, "u", "ds", cursor, now);
  assertEquals([r.created, r.applied, r.updated, r.left], [1, 0, 0, 0]);
  cursor = r.cursor;

  // Dan, in Notion: line a to Rental, worth Need, Reviewed; line b's amount typed over.
  minute = 15;
  notion.edit("p1", { "Nexus category": { select: { name: "Rental" } }, "Worth it": { select: { name: "Need" } }, Reviewed: { checkbox: true } });
  notion.edit("p2", { Amount: { number: 1 } });
  // Nexus, meanwhile: a rule moves line c to Rental.
  lines[2].category = "Rental";

  minute = 20;
  r = await runSync(store, notion.client, cfg, "u", "ds", cursor, now);
  assertEquals(applied, [{ txn: "a", change: { category: "Rental", tags: { worth: "need" }, reviewed: true } }]);
  assertEquals([r.applied, r.confirmed], [1, 1]);
  // a: the group follows its new category; b: the amount is put back; c: Rental goes out.
  assertEquals(notion.pages.get("p1")!.properties.Category, { select: { name: "Housing" } });
  assertEquals(notion.pages.get("p2")!.properties.Amount, { number: 42.5 });
  assertEquals([r.updated, r.left], [2, 1]);
  cursor = r.cursor;

  // Run 4: c's Rental goes out in the next batch; our own writes read back change nothing.
  minute = 30;
  r = await runSync(store, notion.client, cfg, "u", "ds", cursor, now);
  assertEquals([r.applied, r.created, r.updated, r.left], [0, 0, 1, 0]);
  assertEquals(notion.pages.get("p3")!.properties["Nexus category"], { select: { name: "Rental" } });
  cursor = r.cursor;

  // Run 5: nothing left to do.
  minute = 40;
  r = await runSync(store, notion.client, cfg, "u", "ds", cursor, now);
  assertEquals([r.applied, r.created, r.updated, r.left], [0, 0, 0, 0]);
});

Deno.test("run: a Notion edit wins over a Nexus change to the same line", async () => {
  let minute = 0;
  const clock = () => `2026-12-01T11:${String(minute).padStart(2, "0")}:00.000Z`;
  const notion = fakeNotion(clock);
  const lines = [line("a")];
  const { store, applied } = memoryStore(lines);
  let r = await runSync(store, notion.client, cfg, "u", "ds", {}, () => new Date(clock()));
  minute = 5;
  notion.edit("p1", { "Nexus category": { select: { name: "Travel" } } });
  lines[0].category = "Rental";
  minute = 10;
  r = await runSync(store, notion.client, cfg, "u", "ds", r.cursor, () => new Date(clock()));
  assertEquals(applied, [{ txn: "a", change: { category: "Travel" } }]);
  assertEquals(lines[0].category, "Travel");
  assertEquals(notion.pages.get("p1")!.properties["Nexus category"], { select: { name: "Travel" } });
});

Deno.test("run: a page deleted in Notion is marked removed and not made again", async () => {
  let minute = 0;
  const clock = () => `2026-12-01T12:${String(minute).padStart(2, "0")}:00.000Z`;
  const notion = fakeNotion(clock);
  const lines = [line("a")];
  const { store } = memoryStore(lines);
  let r = await runSync(store, notion.client, cfg, "u", "ds", {}, () => new Date(clock()));
  notion.pages.get("p1")!.in_trash = true;
  lines[0].category = "Rental";
  minute = 10;
  r = await runSync(store, notion.client, cfg, "u", "ds", r.cursor, () => new Date(clock()));
  assertEquals([r.removed, r.failed], [1, 0]);
  assertEquals(lines[0].link_status, "removed");
  minute = 20;
  r = await runSync(store, notion.client, cfg, "u", "ds", r.cursor, () => new Date(clock()));
  assertEquals([r.created, r.updated, notion.pages.size], [0, 0, 1]);
});
