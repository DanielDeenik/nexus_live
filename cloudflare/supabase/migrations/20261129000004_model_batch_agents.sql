-- The model batch for the agents that read documents: the expense agent
-- (receipts and uploaded sales invoices), the spend reader (order mail and
-- receipt photos) and LinkedIn (profile analytics screenshots). There is no
-- API key, so each moves to the claude_batch provider: a run stores the
-- document in the documents bucket, queues the reading in model_jobs, and the
-- owner's scheduled Claude task reads it through the nexus MCP server.

-- 1. What a job carries besides the text the model reads: the stored files it
--    reads, and the context its applier needs to finish (never shown to the
--    model, only to nexus/model-batch).
alter table public.model_jobs add column if not exists files jsonb not null default '[]'::jsonb;
alter table public.model_jobs add column if not exists context jsonb not null default '{}'::jsonb;

-- 2. A LinkedIn screenshot waiting for the batch is a queued import.
alter table if exists public.li_imports drop constraint if exists li_imports_status_check;
alter table if exists public.li_imports add constraint li_imports_status_check
  check (status in ('running', 'queued', 'succeeded', 'partial', 'failed'));

-- 3. How the MCP model_jobs tool hands the batch a job's files.
insert into public.app_config (key, value, description) values
  ('mcp.model_job_file_url_seconds', '3600', 'Seconds a signed link to a model job''s file stays valid in the mcp model_jobs tool'),
  ('mcp.model_job_inline_max_bytes', '4000000', 'Most bytes of files the mcp model_jobs tool attaches to one answer; larger files are read from their link')
on conflict (key) do nothing;

-- 4. The three agents run through the batch: there is no Anthropic key.
update public.agent_configs
   set llm_provider = 'claude_batch', llm_model = 'batch', updated_at = now()
 where agent_id in ('expense', 'spend_reader', 'linkedin');
