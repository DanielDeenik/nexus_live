// model-batch: takes one result from the owner's scheduled Claude batch.
//   POST { job_id, result }   the signed-in user; their own pending job only
//
// The result is checked against the schema the job was queued with, then
// handed to the agent's applier, exactly where a direct model call would have
// put it. A result that fails the check leaves the job pending with the
// problems listed, so the batch can correct it. Nothing here approves or
// decides anything: review items stay with the owner in Nexus.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { adminClient, authorize } from "../_shared/client.ts";
import { json, preflight } from "../_shared/cors.ts";
import { AgentRun } from "../_shared/harness.ts";
import { ResultProblem, schemaProblems, StaleJob } from "../_shared/modelBatch.ts";
import { applyTaxWarnings } from "../tax-agent/index.ts";
import { applyExpenseReceipt, applySalesInvoice } from "../expense-agent/index.ts";
import { applySpendReading } from "../spend/index.ts";
import { applyLinkedInScreenshot } from "../linkedin/index.ts";

export interface Job {
  id: string;
  user_id: string;
  agent_id: string;
  kind: string;
  subject_table: string;
  subject_id: string;
  tool: { input_schema: Record<string, unknown> };
  status: string;
  /** What the applier needs to finish the work, stored when the job was queued. */
  context: Record<string, unknown>;
}

/** Applies one checked result. run is the batch run it is logged under. */
type Applier = (db: SupabaseClient, job: Job, value: unknown, run: AgentRun) => Promise<Record<string, unknown>>;

/** One applier per job kind; a kind without one is refused. */
export const APPLIERS: Record<string, Applier> = {
  tax_warnings: applyTaxWarnings,
  expense_receipt: applyExpenseReceipt,
  expense_sales_invoice: applySalesInvoice,
  spend_reading: applySpendReading,
  linkedin_screenshot: applyLinkedInScreenshot,
};

/** Checks and applies one submitted result for its owner. */
export async function submit(db: SupabaseClient, userId: string, jobId: string, result: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const { data: job, error } = await db.from("model_jobs")
    .select("id, user_id, agent_id, kind, subject_table, subject_id, tool, status, attempts, context")
    .eq("id", jobId).eq("user_id", userId).maybeSingle();
  if (error) throw new Error(`model_jobs: ${error.message}`);
  if (!job) return { status: 404, body: { error: "no such job for you" } };
  if (job.status !== "pending") return { status: 409, body: { error: `job is ${job.status}, not pending` } };
  const apply = APPLIERS[job.kind];
  if (!apply) return { status: 422, body: { error: `no applier for job kind '${job.kind}'` } };

  const problems = schemaProblems(result, (job as Job).tool.input_schema);
  if (problems.length) {
    await db.from("model_jobs").update({ attempts: Number(job.attempts ?? 0) + 1, error: problems.join("; ").slice(0, 2000) }).eq("id", job.id);
    return { status: 422, body: { error: "result does not match the schema; the job stays pending", problems } };
  }

  const run = await AgentRun.start(db, userId, job.agent_id, "batch", { model_job_id: job.id, kind: job.kind });
  const now = () => new Date().toISOString();
  try {
    const summary = await run.step(`apply:${job.kind}`, () => apply(db, job as Job, result, run), { summarize: (r) => r });
    await db.from("model_jobs").update({ status: "done", result, error: null, finished_at: now(), applied_run_id: run.id }).eq("id", job.id);
    await run.finish();
    return { status: 200, body: { job_id: job.id, status: "done", run_id: run.id, applied: summary } };
  } catch (e) {
    const msg = (e as Error).message;
    if (e instanceof ResultProblem) {
      // The agent's own check refused the result before anything was written.
      await db.from("model_jobs").update({ attempts: Number(job.attempts ?? 0) + 1, error: msg.slice(0, 2000) }).eq("id", job.id);
      await run.finish(e);
      return { status: 422, body: { error: "result fails the agent's check; the job stays pending", problems: e.problems } };
    }
    if (e instanceof StaleJob) {
      await db.from("model_jobs").update({ status: "expired", error: msg, finished_at: now(), applied_run_id: run.id }).eq("id", job.id);
      await run.finish();
      return { status: 409, body: { job_id: job.id, status: "expired", reason: msg } };
    }
    await db.from("model_jobs").update({ status: "failed", error: msg.slice(0, 2000), finished_at: now(), applied_run_id: run.id }).eq("id", job.id);
    await run.finish(e);
    return { status: 500, body: { job_id: job.id, status: "failed", error: msg } };
  }
}

export async function handler(req: Request): Promise<Response> {
  const pf = preflight(req);
  if (pf) return pf;
  const db = adminClient();
  try {
    const who = await authorize(req, db);
    if (!who || who.kind !== "user") return json({ error: "sign in as the owner of the job" }, 401);
    const body = await req.json().catch(() => ({}));
    if (typeof body.job_id !== "string" || body.result === undefined) return json({ error: "send job_id and result" }, 400);
    const out = await submit(db, who.id, body.job_id, body.result);
    return json(out.body, out.status);
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
}

if (import.meta.main) Deno.serve(handler);
