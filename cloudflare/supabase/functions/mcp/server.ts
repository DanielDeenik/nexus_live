// The Nexus agents MCP server: its six tools, built per request for one signed-in user.
// model_jobs and submit_model_result serve the owner's scheduled Claude batch, which does
// the model work of agents that run without an API key.
// Settings are read per request, so a change in app_config needs no deploy.
import { McpServer } from "npm:@modelcontextprotocol/server@^2.4.0";
import type { SupabaseClient } from "npm:@supabase/supabase-js@^2.119.2";
import { z } from "npm:zod@^4.1.13";
import { type Agent, clampLimit, clip, intSetting, overview, parseRegistry, type RunRow, runRequest, type Schedule } from "./agents.ts";

const SETTINGS = [
  "mcp.agents", "mcp.runs_default", "mcp.runs_max", "mcp.reviews_max", "mcp.result_max_chars", "mcp.model_jobs_max",
  "mcp.model_job_file_url_seconds", "mcp.model_job_inline_max_bytes",
];
const JOB_COLUMNS = "id, agent_id, kind, created_at, attempts, error, system_prompt, input, tool, files";

/** A document a job's model work reads, as model_jobs stores it. */
interface JobFile { bucket: string; path: string; media_type: string }
type Content =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }
  | { type: "resource"; resource: { uri: string; mimeType: string; blob: string } };

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
/** The model batch's own route, inside this project. */
export const MODEL_BATCH_ROUTE = "nexus/model-batch";
const RUN_COLUMNS = "id, agent_id, trigger, status, started_at, finished_at, metrics, error_message";

const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const failure = (message: string) => ({ isError: true, content: [{ type: "text" as const, text: message }] });

/** The server for one request. supabase is the client scoped to the caller;
 *  authorization is the caller's own bearer, passed to an agent's route on a
 *  run; functionsBase is this project's functions address. */
export async function nexusServer(
  supabase: SupabaseClient,
  authorization: string,
  functionsBase: string,
  fetcher: typeof fetch = fetch,
): Promise<McpServer> {
  const { data: rows, error } = await supabase.from("app_config").select("key, value").in("key", SETTINGS);
  if (error) throw new Error(`settings: ${error.message}`);
  const cfg = new Map((rows ?? []).map((r) => [r.key as string, r.value as unknown]));
  const agents: Agent[] = parseRegistry(cfg.get("mcp.agents"));
  const byId = new Map(agents.map((a) => [a.id, a]));
  const ids = agents.map((a) => a.id) as [string, ...string[]];
  const runsDefault = intSetting(cfg, "mcp.runs_default");
  const runsMax = intSetting(cfg, "mcp.runs_max");
  const reviewsMax = intSetting(cfg, "mcp.reviews_max");
  const resultMax = intSetting(cfg, "mcp.result_max_chars");
  const jobsMax = intSetting(cfg, "mcp.model_jobs_max");
  const fileUrlSeconds = intSetting(cfg, "mcp.model_job_file_url_seconds");
  const inlineMax = intSetting(cfg, "mcp.model_job_inline_max_bytes");

  /** Each job's files: a short-lived link for every file, and the file itself
   *  attached after the listing while the call stays within inlineMax bytes.
   *  Images attach as images, PDFs as embedded documents. Read as the caller,
   *  so only their own folder in the bucket is reachable. */
  const withFiles = async (jobs: Record<string, unknown>[]): Promise<{ listed: Record<string, unknown>[]; attached: Content[] }> => {
    const attached: Content[] = [];
    let budget = inlineMax;
    const listed = [];
    for (const j of jobs) {
      const files = (Array.isArray(j.files) ? j.files : []) as JobFile[];
      const out = [];
      for (const f of files) {
        const store = supabase.storage.from(f.bucket);
        const signed = await store.createSignedUrl(f.path, fileUrlSeconds);
        const entry: Record<string, unknown> = { path: f.path, media_type: f.media_type, url: signed.data?.signedUrl ?? null, attached: false };
        if (signed.error) entry.url_error = signed.error.message;
        const dl = await store.download(f.path);
        if (dl.error || !dl.data) {
          entry.download_error = dl.error?.message ?? "not found";
        } else if (dl.data.size <= budget) {
          const data = base64(new Uint8Array(await dl.data.arrayBuffer()));
          budget -= dl.data.size;
          attached.push({ type: "text", text: `File for job ${j.id}: ${f.path}` });
          attached.push(f.media_type.startsWith("image/")
            ? { type: "image", data, mimeType: f.media_type }
            : { type: "resource", resource: { uri: `nexus://model_jobs/${j.id}/${f.path}`, mimeType: f.media_type, blob: data } });
          entry.attached = true;
        }
        out.push(entry);
      }
      listed.push({ ...j, files: out });
    }
    return { listed, attached };
  };

  const latestRun = async (a: Agent, since?: string): Promise<RunRow | null> => {
    let q = supabase.from("agent_runs").select(RUN_COLUMNS).eq("agent_id", a.runs_as);
    if (since) q = q.gte("started_at", since);
    const { data, error } = await q.order("started_at", { ascending: false }).limit(1);
    if (error) throw new Error(`agent_runs: ${error.message}`);
    return (data?.[0] as RunRow | undefined) ?? null;
  };

  const server = new McpServer({ name: "nexus-agents", version: "1.0.0" });

  server.registerTool(
    "list_agents",
    {
      title: "Nexus agents",
      description: `The Nexus agents (${ids.join(", ")}): what each does, its schedule, and its latest run for you, with the count of review items waiting for your decision in Nexus.`,
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const [sched, latest, open] = await Promise.all([
        supabase.rpc("nx_agent_schedules"),
        Promise.all(agents.map((a) => latestRun(a))),
        supabase.from("review_items").select("item_type").eq("status", "open"),
      ]);
      if (sched.error) throw new Error(`schedules: ${sched.error.message}`);
      if (open.error) throw new Error(`review_items: ${open.error.message}`);
      const counts: Record<string, number> = {};
      for (const r of open.data ?? []) counts[r.item_type as string] = (counts[r.item_type as string] ?? 0) + 1;
      return text(overview(agents, (sched.data ?? []) as Schedule[], latest.filter((r): r is RunRow => !!r), counts));
    },
  );

  server.registerTool(
    "agent_runs",
    {
      title: "Runs of one agent",
      description: `Recent runs of one agent for you, newest first, with status, metrics and errors; with_steps adds the step trace of each run. At most ${runsMax} runs.`,
      inputSchema: z.object({
        agent: z.enum(ids),
        limit: z.number().int().min(1).max(runsMax).optional(),
        with_steps: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ agent, limit, with_steps }) => {
      const a = byId.get(agent)!;
      const { data, error } = await supabase.from("agent_runs")
        .select(with_steps ? `${RUN_COLUMNS}, steps` : RUN_COLUMNS)
        .eq("agent_id", a.runs_as)
        .order("started_at", { ascending: false })
        .limit(clampLimit(limit, runsDefault, runsMax));
      if (error) throw new Error(`agent_runs: ${error.message}`);
      return text(clip(JSON.stringify({ agent: a.id, runs: data ?? [] }, null, 2), resultMax));
    },
  );

  server.registerTool(
    "review_queue",
    {
      title: "Review items waiting for you",
      description: `Open review items the agents raised (expenses, assets, filings, invoice anomalies), newest first, at most ${reviewsMax}. Read only: you decide them in Nexus.`,
      inputSchema: z.object({
        item_type: z.enum(["expense", "asset", "filing", "invoice_anomaly"]).optional(),
        limit: z.number().int().min(1).max(reviewsMax).optional(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ item_type, limit }) => {
      let q = supabase.from("review_items")
        .select("id, item_type, summary, reason_codes, proposed, agent_run_id, created_at")
        .eq("status", "open");
      if (item_type) q = q.eq("item_type", item_type);
      const { data, error } = await q.order("created_at", { ascending: false }).limit(clampLimit(limit, reviewsMax, reviewsMax));
      if (error) throw new Error(`review_items: ${error.message}`);
      return text(clip(JSON.stringify({ open: data ?? [], decide_in: "Nexus, the Review screen" }, null, 2), resultMax));
    },
  );

  server.registerTool(
    "run_agent",
    {
      title: "Run an agent now",
      description:
        "Runs one Nexus agent now for you, the same run the schedule does, and returns its result and run record. " +
        "Agents read your mail, banks, Moneybird or job sources as their schedule does and write only to your Nexus data; " +
        "anything that needs a decision opens a review item in Nexus. " +
        agents.map((a) => `${a.id}: ${a.does}${a.run_args.length ? ` (takes ${a.run_args.join(", ")})` : ""}`).join(". ") + ".",
      inputSchema: z.object({
        agent: z.enum(ids),
        args: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ agent, args }) => {
      const a = byId.get(agent)!;
      let call: { url: string; body: Record<string, unknown> };
      try {
        call = runRequest(a, args, functionsBase);
      } catch (e) {
        return failure((e as Error).message);
      }
      const started = new Date().toISOString();
      const res = await fetcher(call.url, {
        method: "POST",
        headers: { Authorization: authorization, "content-type": "application/json" },
        body: JSON.stringify(call.body),
      });
      const body = await res.text();
      const run = await latestRun(a, started);
      const out = { agent: a.id, http_status: res.status, run, result: (() => { try { return JSON.parse(body); } catch { return body; } })() };
      const shown = clip(JSON.stringify(out, null, 2), resultMax);
      return res.ok ? text(shown) : failure(shown);
    },
  );

  server.registerTool(
    "model_jobs",
    {
      title: "Model work waiting for the batch",
      description:
        `Model work the Nexus agents queued for you because they run without an API key, oldest first, at most ${jobsMax}. ` +
        "For each job: act as the agent under its system_prompt exactly, read its input, and answer with one JSON value that matches tool.input_schema; " +
        "then send it with submit_model_result. A job with an error was answered before and failed the check; the error says why. " +
        "A job with files reads those documents (a receipt, an invoice, a screenshot): each comes with a short-lived url, and is attached after the list " +
        `when the call stays within ${inlineMax} bytes of files; a file not attached is read from its url, or with a smaller limit.`,
      inputSchema: z.object({ limit: z.number().int().min(1).max(jobsMax).optional() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ limit }) => {
      const { data, error } = await supabase.from("model_jobs").select(JOB_COLUMNS).eq("status", "pending")
        .order("created_at", { ascending: true }).limit(clampLimit(limit, jobsMax, jobsMax));
      if (error) throw new Error(`model_jobs: ${error.message}`);
      const { listed, attached } = await withFiles((data ?? []) as Record<string, unknown>[]);
      const head = text(clip(JSON.stringify({ pending: listed }, null, 2), resultMax));
      return { content: [...head.content, ...attached] as Content[] };
    },
  );

  server.registerTool(
    "submit_model_result",
    {
      title: "Send one batch result",
      description:
        "Sends the result for one job from model_jobs. Nexus checks it against the job's schema and applies it where the agent's own model call would have " +
        "(the tax drafter: the warnings on the draft; the expense agent: the receipt or sales invoice booked or sent to review; the spend reader: the order or receipt; " +
        "LinkedIn: the screenshot's snapshot). A result that fails the check comes back with the problems and the job stays open. " +
        "Nothing is approved: review items stay with you in Nexus.",
      inputSchema: z.object({
        job_id: z.string().uuid(),
        result: z.record(z.string(), z.unknown()),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ job_id, result }) => {
      const res = await fetcher(`${functionsBase.replace(/\/+$/, "")}/${MODEL_BATCH_ROUTE}`, {
        method: "POST",
        headers: { Authorization: authorization, "content-type": "application/json" },
        body: JSON.stringify({ job_id, result }),
      });
      const body = await res.text();
      const shown = clip(body, resultMax);
      return res.ok ? text(shown) : failure(`HTTP ${res.status}: ${shown}`);
    },
  );

  return server;
}
