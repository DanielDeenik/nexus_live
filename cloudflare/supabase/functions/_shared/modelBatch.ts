// The model batch. An agent whose provider is of kind "batch" (app_config
// llm.providers) needs no API key: instead of calling a model it queues the
// call in public.model_jobs with the agent's own system prompt, its input and
// the result schema. The owner's scheduled Claude task reads the queue through
// the nexus MCP server, does the work under that prompt, and submits a result.
// nexus/model-batch checks the result against the schema and hands it to the
// agent's applier, so the result lands exactly where a direct call would have.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type { ToolSpec } from "./llm.ts";

export interface QueuedCall {
  userId: string;
  agentId: string;
  runId: string;
  /** What the result is for; picks the applier in nexus/model-batch. */
  kind: string;
  /** Where the result goes: a table and row the applier knows. */
  subject: { table: string; id: string };
  system: string;
  /** The text the model would have been given. */
  input: string;
  tool: ToolSpec;
}

/** Queues one call. A newer call for the same subject replaces a pending older
 *  one, so the batch only ever works on the latest input. Returns the job id. */
export async function queueModelJob(db: SupabaseClient, c: QueuedCall): Promise<string> {
  const { error: expErr } = await db.from("model_jobs")
    .update({ status: "expired", error: "replaced by a newer run", finished_at: new Date().toISOString() })
    .eq("user_id", c.userId).eq("kind", c.kind).eq("subject_table", c.subject.table).eq("subject_id", c.subject.id)
    .eq("status", "pending");
  if (expErr) throw new Error(`model_jobs expire: ${expErr.message}`);
  const { data, error } = await db.from("model_jobs").insert({
    user_id: c.userId, agent_id: c.agentId, agent_run_id: c.runId, kind: c.kind,
    subject_table: c.subject.table, subject_id: c.subject.id,
    system_prompt: c.system, input: c.input, tool: c.tool,
  }).select("id").single();
  if (error) throw new Error(`model_jobs insert: ${error.message}`);
  return data.id as string;
}

/** Thrown by an applier when the subject was decided or replaced after the job
 *  was queued: the result is no longer wanted and the job expires. */
export class StaleJob extends Error {}

type Schema = Record<string, unknown>;

/** Checks a value against the JSON schema subset the agents' tools use (type,
 *  required, properties, items, enum). Returns the problems, empty when valid. */
export function schemaProblems(value: unknown, schema: Schema, path = "result"): string[] {
  const out: string[] = [];
  const type = schema.type as string | undefined;
  const isObj = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
  if (Array.isArray(schema.enum) && !schema.enum.includes(value as never)) {
    out.push(`${path} must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(", ")}`);
    return out;
  }
  switch (type) {
    case "object": {
      if (!isObj(value)) return [`${path} must be an object`];
      const v = value as Record<string, unknown>;
      for (const k of (schema.required as string[] | undefined) ?? []) {
        if (v[k] === undefined) out.push(`${path}.${k} is required`);
      }
      const props = (schema.properties as Record<string, Schema> | undefined) ?? {};
      for (const [k, s] of Object.entries(props)) {
        if (v[k] !== undefined && v[k] !== null) out.push(...schemaProblems(v[k], s, `${path}.${k}`));
      }
      return out;
    }
    case "array":
      if (!Array.isArray(value)) return [`${path} must be a list`];
      if (schema.items) value.forEach((x, i) => out.push(...schemaProblems(x, schema.items as Schema, `${path}[${i}]`)));
      return out;
    case "string":
      return typeof value === "string" ? [] : [`${path} must be text`];
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? [] : [`${path} must be a number`];
    case "integer":
      return Number.isInteger(value) ? [] : [`${path} must be a whole number`];
    case "boolean":
      return typeof value === "boolean" ? [] : [`${path} must be true or false`];
    default:
      return out;
  }
}
