-- The model batch: agents whose provider is of kind "batch" need no API key.
-- Instead of calling a model they queue the call here with their own system
-- prompt, input and result schema. The owner's scheduled Claude task reads
-- the queue through the nexus MCP server (model_jobs), does the work, and
-- sends each result to nexus/model-batch, which checks it against the schema
-- and applies it where a direct call would have. Approvals stay in Nexus.

-- 1. The queue. Signed-in users read their own jobs; only the edge functions
--    (service role) write, so a result always passes the schema check.
create table if not exists public.model_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  agent_id text not null references public.agent_configs(agent_id),
  agent_run_id uuid references public.agent_runs(id) on delete set null,
  kind text not null,
  subject_table text not null,
  subject_id uuid not null,
  system_prompt text not null,
  input text not null,
  tool jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'done', 'failed', 'expired')),
  attempts integer not null default 0,
  result jsonb,
  error text,
  applied_run_id uuid references public.agent_runs(id) on delete set null,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

-- One pending job per subject: a newer run expires the older one first.
create unique index if not exists model_jobs_one_pending
  on public.model_jobs (user_id, kind, subject_table, subject_id) where status = 'pending';
create index if not exists model_jobs_user_status on public.model_jobs (user_id, status, created_at);

alter table public.model_jobs enable row level security;
drop policy if exists model_jobs_select_own on public.model_jobs;
create policy model_jobs_select_own on public.model_jobs for select using (user_id = auth.uid());
grant select on public.model_jobs to authenticated;

-- 2. A run that applies a batch result is logged with trigger 'batch'.
alter table public.agent_runs drop constraint if exists agent_runs_trigger_check;
alter table public.agent_runs add constraint agent_runs_trigger_check
  check (trigger in ('cron', 'manual', 'upload', 'review_feedback', 'batch'));

-- 3. The batch provider. No key_env: nothing is called from the edge functions.
update public.app_config
   set value = (value::jsonb || '{"claude_batch": {"kind": "batch", "key_env": ""}}'::jsonb)::text,
       updated_at = now()
 where key = 'llm.providers' and not (value::jsonb ? 'claude_batch');

-- 4. Settings for the two MCP tools the batch uses.
insert into public.app_config (key, value, description) values
  ('mcp.model_jobs_max', '20', 'Most pending model jobs the mcp function hands the Claude batch in one call')
on conflict (key) do nothing;

-- 5. The tax drafter runs through the batch: there is no Anthropic key.
update public.agent_configs
   set llm_provider = 'claude_batch', llm_model = 'batch', updated_at = now()
 where agent_id = 'tax_drafter';
