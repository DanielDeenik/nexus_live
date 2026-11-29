// The Documents page: the folders the migration seeds, where each upload is stored (always in
// the owner's own folder, in a form the expense agent's upload check accepts), the Important
// folders shown, and what the page says about a Business file. File names here are made up.
// Run: deno test --allow-read supabase/tests/documents_web_test.ts
import { assert, assertEquals, assertThrows } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.6.0";
import {
  businessStatus, importantFolders, parseFolders, pathFor, shownName, uploadResult,
} from "../../apps/web/src/lib/documents.ts";

const U = "11111111-1111-4111-8111-111111111111";
const migration = Deno.readTextFileSync(new URL("../migrations/20261129000005_documents.sql", import.meta.url));

async function seeded(): Promise<Map<string, string>> {
  const db = new PGlite();
  await db.exec("create table app_config (key text primary key, value text not null, description text, updated_at timestamptz not null default now());");
  await db.exec(migration);
  await db.exec(migration);
  const rows = (await db.query<{ key: string; value: string }>("select key, value from app_config")).rows;
  await db.close();
  return new Map(rows.map((r) => [r.key, r.value]));
}

Deno.test("the migration seeds the folders once, with the expense agent's two upload kinds", async () => {
  const cfg = await seeded();
  assertEquals([...cfg.keys()].sort(), ["documents.folders", "documents.link_seconds", "documents.list_max"]);
  const f = parseFolders(cfg.get("documents.folders"));
  assertEquals(f.business.kinds.map((k) => k.kind), ["receipt", "sales_invoice"]);
  assertEquals(f.important.folders, ["Contracts", "Tax and government", "Insurance", "Personal"]);
});

Deno.test("a broken folders value is refused", () => {
  assertThrows(() => parseFolders(undefined), Error, "missing");
  assertThrows(() => parseFolders('{"business": {"path": "business", "kinds": []}, "important": {"path": "important", "folders": []}}'), Error, "kind");
  assertThrows(() => parseFolders('{"business": {"path": "../x", "kinds": [{"kind": "receipt"}]}, "important": {"path": "important", "folders": []}}'), Error, "business");
});

Deno.test("every upload lands in the owner's folder, in a path the expense agent's upload check accepts", async () => {
  const f = parseFolders((await seeded()).get("documents.folders"));
  const b = pathFor(U, f, { area: "business" }, "Receipt 12 (copy).pdf", 1764400000000);
  assertEquals(b, `${U}/business/1764400000000_Receipt_12__copy_.pdf`);
  const i = pathFor(U, f, { area: "important", folder: "Contracts" }, "Rental contract.pdf", 1764400000001);
  assertEquals(i, `${U}/important/contracts/1764400000001_Rental_contract.pdf`);
  const odd = pathFor(U, f, { area: "important", folder: "../Car & bike" }, "a.pdf", 2);
  assertEquals(odd, `${U}/important/car-bike/2_a.pdf`);
  for (const p of [b, i, odd]) {
    assert(p.startsWith(`${U}/`));
    assert(!p.split("/").some((seg) => seg === ".." || seg === ""), p);
  }
  assertThrows(() => pathFor(U, f, { area: "important", folder: "  " }, "a.pdf", 1), Error, "name");
});

Deno.test("Important shows the configured folders first, then any made on the page", async () => {
  const f = parseFolders((await seeded()).get("documents.folders"));
  const shown = importantFolders(f, ["insurance", "car-and-bike"]);
  assertEquals(shown.map((x) => x.name), ["Contracts", "Tax and government", "Insurance", "Personal", "Car and bike"]);
  assertEquals(shown.map((x) => x.slug).at(1), "tax-and-government");
  assertEquals(shownName("1764400000000_Receipt.pdf"), "Receipt.pdf");
});

Deno.test("a Business file says whether it is booked, in Review, waiting for the batch, or not booked", () => {
  const seen = {
    expenses: new Map([["a", "booked"], ["b", "needs_review"]]),
    invoices: new Map([["c", "confirmed"]]),
    waiting: new Set(["d"]),
  };
  assertEquals(["a", "b", "c", "d", "e"].map((p) => businessStatus(p, seen)),
    ["Booked", "In Review", "In income", "Waiting for the Claude batch", "Not booked"]);
  assertEquals(uploadResult({ model_jobs_queued: 1 }, "succeeded"), "queued for the Claude batch (daily 07:15)");
  assertEquals(uploadResult({ duplicates: 1 }, "succeeded"), "already in the ledger");
});
