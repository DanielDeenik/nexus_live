// Every id an agent logs its runs under must have an agent_configs row, because
// agent_runs.agent_id references agent_configs and a refused run row fails the run itself.
// Run: deno test supabase/tests/agent_run_ids_test.ts
import { assertEquals } from "jsr:@std/assert@1";

const here = new URL("../", import.meta.url);
const files = (dir: string) => [...Deno.readDirSync(new URL(dir, here))].filter((e) => e.isFile).map((e) => e.name);
const read = (path: string) => Deno.readTextFileSync(new URL(path, here));

const migrations = files("migrations/").filter((f) => f.endsWith(".sql")).map((f) => read(`migrations/${f}`)).join("\n");
const seeded = new Set([...migrations.matchAll(/\('agent_[a-z0-9_]+',\s*'([a-z_]+)'/g)].map((m) => m[1]));

function walk(dir: string): string[] {
  return [...Deno.readDirSync(new URL(dir, here))].flatMap((e) =>
    e.isDirectory ? walk(`${dir}${e.name}/`) : e.name.endsWith(".ts") ? [`${dir}${e.name}`] : []
  );
}
const code = walk("functions/").map(read).join("\n");
const logged = new Set([...code.matchAll(/asRun\(\s*\w+,\s*[\w.]+,\s*"([a-z_]+)"/g)].map((m) => m[1]));

const registry = /'mcp\.agents',\s*'(\[[\s\S]*?\])',/.exec(read("migrations/20261128000004_agents_mcp.sql"))![1];
const runsAs = new Set((JSON.parse(registry) as { runs_as: string }[]).map((a) => a.runs_as));

Deno.test("every id a function logs runs under has an agent_configs row", () => {
  assertEquals([...logged].filter((id) => !seeded.has(id)).sort(), []);
});

Deno.test("every agent Claude Code lists has an agent_configs row", () => {
  assertEquals([...runsAs].filter((id) => !seeded.has(id)).sort(), []);
});

Deno.test("the check sees the run ids it guards", () => {
  for (const id of ["forecast", "accounts_sync", "spend", "moneybird_sync"]) assertEquals(logged.has(id), true, id);
});
