// Notion Money link on made-up lines and pages: what a line looks like in Notion, how
// a Notion edit is told apart from a Nexus change, which side wins, and the pace.
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import {
  type Labels, lineView, missingProperties, type NotionLine, notionClient, type NotionSettings, pageView, parseSettings, planPull, planPush, toProperties, type View,
} from "../functions/_shared/notion.ts";

const settings: NotionSettings = parseSettings({
  "notion.properties": JSON.stringify({
    item: "Item", date: "Date", amount: "Amount", type: "Type", account: "Account", description: "Description",
    nexus_id: "Nexus ID", category: "Nexus category", group: "Category", reviewed: "Reviewed",
    tags: { serves: "Serves", worth: "Worth it" },
  }),
  "notion.types": JSON.stringify({ income: "Income", expense: "Expense", transfer: "Transfer" }),
  "notion.category_groups": JSON.stringify({ Groceries: "Living", Rental: "Housing", "Own account transfer": "Cash" }),
});
const labels: Labels = { serves: new Map([["life", "Life"], ["the_business", "The business"]]), worth: new Map([["need", "Need"], ["want", "Want"]]) };

const line = (over: Partial<NotionLine> = {}): NotionLine => ({
  id: "t1", booked_on: "2026-11-03", amount: -42.5, merchant: "Albert Heijn", payee: null, description: "AH 1234 Amsterdam",
  account: "ABN AMRO current", category: "Groceries", category_group: null, category_source: "rule", own: false,
  review_status: "auto", tags: { serves: "life" }, page_id: null, synced: null, link_status: null, ...over,
});

const view = (over: Partial<View> = {}): View => ({ ...lineView(line(), settings, labels), ...over });

/** A Notion page as the API returns it, built from a view. */
function page(v: View, id = "p1", nexusId = "t1", edited = "2026-11-04T10:00:00.000Z") {
  const sel = (name: string | null) => ({ type: "select", select: name ? { name } : null });
  const txt = (s: string) => ({ type: "rich_text", rich_text: s ? [{ plain_text: s }] : [] });
  return {
    id, last_edited_time: edited, in_trash: false,
    properties: {
      Item: { type: "title", title: [{ plain_text: v.item }] }, Date: { type: "date", date: { start: v.date } },
      Amount: { type: "number", number: v.amount }, Type: sel(v.type), Account: txt(v.account), Description: txt(v.description),
      "Nexus ID": txt(nexusId), "Nexus category": sel(v.category), Category: sel(v.group), Reviewed: { type: "checkbox", checkbox: v.reviewed },
      Serves: sel(v.tags.serves), "Worth it": sel(v.tags.worth),
    },
  };
}

Deno.test("view: a card payment shows as an expense with its group and tag labels", () => {
  assertEquals(lineView(line(), settings, labels), {
    item: "Albert Heijn", date: "2026-11-03", amount: 42.5, type: "Expense", account: "ABN AMRO current", description: "AH 1234 Amsterdam",
    category: "Groceries", group: "Living", reviewed: false, tags: { serves: "Life", worth: null },
  });
});

Deno.test("view: own transfers are transfers, money in is income, a group set by hand wins, confirmed is reviewed", () => {
  assertEquals(lineView(line({ own: true, amount: 300, category: "Own account transfer" }), settings, labels).type, "Transfer");
  assertEquals(lineView(line({ amount: 18 }), settings, labels).type, "Income");
  assertEquals(lineView(line({ category_group: "Tools and AI" }), settings, labels).group, "Tools and AI");
  assertEquals(lineView(line({ review_status: "confirmed" }), settings, labels).reviewed, true);
  assertEquals(lineView(line({ category: "Travel" }), settings, labels).group, null);
});

Deno.test("view: the name falls back to the payee, then the description", () => {
  assertEquals(lineView(line({ merchant: null, payee: "J. de Vries" }), settings, labels).item, "J. de Vries");
  assertEquals(lineView(line({ merchant: " ", payee: null }), settings, labels).item, "AH 1234 Amsterdam");
});

Deno.test("properties: written and read back unchanged", () => {
  const v = view({ tags: { serves: "Life", worth: "Need" }, reviewed: true });
  const props = toProperties(v, "t1", settings);
  assertEquals(props["Nexus ID"], { rich_text: [{ text: { content: "t1" } }] });
  assertEquals(props["Worth it"], { select: { name: "Need" } });
  assertEquals(toProperties(view(), "t1", settings)["Worth it"], { select: null });
  assertEquals(pageView(page(v), settings), { nexusId: "t1", pageId: "p1", edited: "2026-11-04T10:00:00.000Z", view: v });
});

Deno.test("pull: a category changed in Notion goes to Nexus, with the group left to follow it", () => {
  const s = view();
  const l = line({ page_id: "p1", synced: s, link_status: "active" });
  const p = page(view({ category: "Rental", group: "Living" }));
  const r = planPull([l], [p], settings, labels);
  assertEquals(r.applies, [{ txn: "t1", change: { category: "Rental" } }]);
});

Deno.test("pull: a group changed on its own is kept; set back to the category's group it is cleared", () => {
  const s = view();
  const l = line({ page_id: "p1", synced: s, link_status: "active" });
  assertEquals(planPull([l], [page(view({ group: "Tools and AI" }))], settings, labels).applies, [{ txn: "t1", change: { group: "Tools and AI" } }]);
  const set = line({ page_id: "p1", category_group: "Tools and AI", synced: view({ group: "Tools and AI" }), link_status: "active" });
  assertEquals(planPull([set], [page(view({ group: "Living" }))], settings, labels).applies, [{ txn: "t1", change: { group: null } }]);
});

Deno.test("pull: tags go back as their values, a cleared category goes back to the rules, Reviewed confirms", () => {
  const l = line({ page_id: "p1", synced: view(), link_status: "active" });
  const p = page(view({ category: null, tags: { serves: null, worth: "Want" }, reviewed: true }));
  assertEquals(planPull([l], [p], settings, labels).applies, [{ txn: "t1", change: { category: null, tags: { serves: null, worth: "want" }, reviewed: true } }]);
});

Deno.test("pull: a page that matches what both sides agreed is our own write and changes nothing", () => {
  const l = line({ page_id: "p1", synced: view(), link_status: "active", category: "Rental" });
  const r = planPull([l], [page(view())], settings, labels);
  assertEquals(r.applies, []);
  assertEquals(r.repush, []);
});

Deno.test("pull: an edited amount or name is put back; a tag Nexus does not know is reported, not applied", () => {
  const l = line({ page_id: "p1", synced: view(), link_status: "active" });
  const r = planPull([l], [page(view({ amount: 10, tags: { serves: "Holiday", worth: null } }))], settings, labels);
  assertEquals(r.applies, []);
  assertEquals(r.repush, ["t1"]);
  assertEquals(r.unknown, [{ txn: "t1", field: "Serves", value: "Holiday" }]);
});

Deno.test("pull: pages Nexus did not make are left alone", () => {
  const l = line({ page_id: "p1", synced: view(), link_status: "active" });
  const own = page(view({ category: "Rental" }), "p9", "");
  const unsynced = page(view({ category: "Rental" }), "p2", "t2");
  assertEquals(planPull([l], [own, unsynced], settings, labels).applies, []);
});

Deno.test("push: new lines are made, changed lines updated, our own pages only recorded", () => {
  const fresh = line({ id: "n" });
  const changed = line({ id: "c", page_id: "pc", synced: view(), link_status: "active", category: "Rental" });
  const same = line({ id: "s", page_id: "ps", synced: view(), link_status: "active" });
  const gone = line({ id: "g", page_id: "pg", synced: view({ amount: 1 }), link_status: "removed" });
  const seen = new Map<string, View>([["s", view()]]);
  const ops = planPush([fresh, changed, same, gone], seen, new Set(), settings, labels, 10);
  assertEquals(ops.writes.map((o) => [o.kind, o.txn, o.pageId]), [["create", "n", null], ["update", "c", "pc"]]);
  assertEquals(ops.writes[1].view.group, "Housing");
  assertEquals(ops.left, 0);
});

Deno.test("push: a page read this run that already shows the line is recorded without a write", () => {
  const l = line({ id: "c", page_id: "pc", synced: view(), link_status: "active", category: "Rental" });
  const seen = new Map<string, View>([["c", view({ category: "Rental", group: "Housing" })]]);
  const ops = planPush([l], seen, new Set(), settings, labels, 10);
  assertEquals(ops.writes, []);
  assertEquals(ops.recordOnly.map((o) => o.txn), ["c"]);
});

Deno.test("push: an edited bank fact is written back; the batch stops at the limit and counts the rest", () => {
  const a = line({ id: "a", page_id: "pa", synced: view(), link_status: "active" });
  const ops = planPush([a, line({ id: "b" }), line({ id: "c" })], new Map(), new Set(["a"]), settings, labels, 2);
  assertEquals(ops.writes.map((o) => o.txn), ["a", "b"]);
  assertEquals(ops.left, 1);
});

Deno.test("connect: names the properties the database lacks or has with another type", () => {
  const schema: Record<string, { type: string }> = Object.fromEntries(
    [["Item", "title"], ["Date", "date"], ["Amount", "number"], ["Type", "select"], ["Account", "rich_text"], ["Description", "rich_text"],
      ["Nexus ID", "rich_text"], ["Nexus category", "select"], ["Category", "select"], ["Reviewed", "checkbox"], ["Serves", "select"], ["Worth it", "select"]]
      .map(([n, t]) => [n, { type: t }]),
  );
  assertEquals(missingProperties(schema, settings), []);
  delete schema["Reviewed"];
  schema["Serves"] = { type: "multi_select" };
  assertEquals(missingProperties(schema, settings), ["Reviewed (checkbox)", "Serves (select)"]);
});

Deno.test("settings: a missing setting says which", () => {
  let msg = "";
  try { parseSettings({}); } catch (e) { msg = (e as Error).message; }
  assertEquals(msg, "app_config notion.properties is missing");
});

Deno.test("client: keeps the pace, retries once on 429 and names the failing call", async () => {
  const calls: { at: number; url: string; version: string | null }[] = [];
  let n = 0;
  const fake = (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ at: Date.now(), url: String(url), version: new Headers(init?.headers).get("Notion-Version") });
    n++;
    if (n === 1) return Promise.resolve(new Response("{}", { status: 429, headers: { "retry-after": "0" } }));
    if (n === 4) return Promise.resolve(new Response(JSON.stringify({ code: "object_not_found", message: "gone" }), { status: 404 }));
    return Promise.resolve(new Response(JSON.stringify({ ok: n }), { status: 200 }));
  };
  const c = notionClient("https://api.example/v1", "2025-09-03", "secret", 20, fake as typeof fetch);
  assertEquals(await c.call("GET", "/data_sources/x"), { ok: 2 });
  await c.call("PATCH", "/pages/p", { properties: {} });
  await assertRejects(() => c.call("PATCH", "/pages/q", {}), Error, "Notion PATCH /pages/q: 404 object_not_found");
  assertEquals(calls[0].version, "2025-09-03");
  for (let i = 1; i < calls.length; i++) assertEquals(calls[i].at - calls[i - 1].at >= 45, true);
});

Deno.test("signed amount: written only when configured, minus for money out, plus for money in, put back when edited", () => {
  const withSigned = { ...settings, props: { ...settings.props, signed: "Signed amount" } };
  const out = lineView(line(), withSigned, labels);
  assertEquals([out.amount, out.signed], [42.5, -42.5]);
  assertEquals(lineView(line({ amount: 18 }), withSigned, labels).signed, 18);
  assertEquals(toProperties(out, "t1", withSigned)["Signed amount"], { number: -42.5 });
  assertEquals("signed" in lineView(line(), settings, labels), false);
  assertEquals("Signed amount" in toProperties(view(), "t1", settings), false);
  const l = line({ page_id: "p1", synced: out, link_status: "active" });
  const p = page(out);
  const withEdit = { ...p, properties: { ...p.properties, "Signed amount": { type: "number", number: 5 } } };
  assertEquals(planPull([l], [withEdit], withSigned, labels).repush, ["t1"]);
  assertEquals(missingProperties({}, withSigned).includes("Signed amount (number)"), true);
});
