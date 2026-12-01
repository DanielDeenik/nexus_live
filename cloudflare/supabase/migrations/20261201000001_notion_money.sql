-- Notion Money link: every bank line in a Notion database, classified there, two ways.
--   * Notion is the master for how a line is classified: its Nexus category, the group it
--     rolls up to, its tags and whether it is reviewed. Nexus follows what Notion says.
--   * The bank owns the facts: name, date, amount, type, account and description flow
--     from Nexus to Notion only; an edit to them in Notion is written back over.
--   * A category set in Notion stays: nx_reclassify and nx_reclassify_line skip it.
--     Clearing it in Notion hands the line back to the rules.
--   * The notion function (nexus/notion) pulls Notion edits, then pushes Nexus changes,
--     a batch per run, so the first fill runs over several runs within Notion's pace.
--   * Settings in app_config. The database, its start date and the group of each category
--     are personal and go in with SQL, not in this file: notion.data_source_id,
--     notion.sync_from, notion.category_groups.

-- 1. Provider.
alter table public.integration_connections drop constraint if exists integration_connections_provider_check;
alter table public.integration_connections add constraint integration_connections_provider_check
  check (provider in ('google', 'gmail', 'wise', 'etoro', 'enable_banking', 'moneybird', 'notion'));

-- 2. Who set the category, and a group set by hand.
alter table public.nx_transactions add column if not exists category_source text not null default 'rule';
alter table public.nx_transactions drop constraint if exists nx_transactions_category_source_check;
alter table public.nx_transactions add constraint nx_transactions_category_source_check
  check (category_source in ('rule', 'notion'));
alter table public.nx_transactions add column if not exists category_group text;
comment on column public.nx_transactions.category_source is 'rule: the category rules set the category; notion: set in the Notion Money database, the rules leave it alone';
comment on column public.nx_transactions.category_group is 'Group set in Notion when it differs from notion.category_groups for the category; null: the group follows the category';

-- 3. The rules leave a category set in Notion alone.
create or replace function public.nx_reclassify()
returns integer
language plpgsql security definer set search_path to 'public'
as $$
declare v_user uuid := auth.uid(); v_count integer;
begin
  if v_user is null then raise exception 'not signed in'; end if;
  with fresh as (
    select t.id, c.rule_id, c.category, c.class
    from nx_transactions t
    cross join lateral nx_parse_bank_line(t.source, t.description, t.payee, t.counterparty_iban) p
    left join lateral nx_classify(v_user, jsonb_build_object(
      'name', coalesce(t.merchant, ''), 'details', coalesce(p.details, ''),
      'type', coalesce(p.tx_type, ''), 'own', case when t.is_own_transfer then '1' else '0' end,
      'date', t.booked_on::text)) c on true
    where t.user_id = v_user and t.review_status <> 'confirmed' and t.category_source = 'rule'
  )
  update nx_transactions t
     set rule_id = fresh.rule_id,
         category = coalesce(fresh.category, 'Uncategorised'),
         class = coalesce(fresh.class, 'unmatched'),
         review_status = case when fresh.rule_id is null then 'needs_review' else 'auto' end
    from fresh
   where t.id = fresh.id;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create or replace function public.nx_reclassify_line(p_txn uuid)
returns void
language plpgsql security definer set search_path to 'public'
as $$
declare t record; p record; c record;
begin
  select * into t from nx_transactions where id = p_txn;
  if t is null or t.review_status = 'confirmed' or t.category_source <> 'rule' then return; end if;
  select * into p from nx_parse_bank_line(t.source, t.description, t.payee, t.counterparty_iban);
  select * into c from nx_classify(t.user_id, jsonb_build_object(
    'name', coalesce(t.merchant, ''), 'details', coalesce(p.details, ''),
    'type', coalesce(p.tx_type, ''), 'own', case when t.is_own_transfer then '1' else '0' end,
    'date', t.booked_on::text));
  update nx_transactions
     set rule_id = c.rule_id, category = coalesce(c.category, 'Uncategorised'), class = coalesce(c.class, 'unmatched'),
         review_status = case when c.rule_id is null then 'needs_review' else 'auto' end
   where id = p_txn;
end $$;
revoke all on function public.nx_reclassify_line(uuid) from public, anon, authenticated;

-- 4. Which Notion page holds which line, and what both sides last agreed on.
create table if not exists public.nx_notion_links (
  txn_id uuid primary key references public.nx_transactions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  page_id text not null unique,
  synced jsonb not null,
  status text not null default 'active' check (status in ('active', 'removed')),
  synced_at timestamptz not null default now()
);
comment on table public.nx_notion_links is 'One Notion Money page per bank line. synced: the line as both sides last agreed, in Notion terms; a field that differs from it on one side is an edit on that side. removed: the page was deleted in Notion and is not made again. Written by the notion function only.';
create index if not exists nx_notion_links_user on public.nx_notion_links (user_id);
alter table public.nx_notion_links enable row level security;
drop policy if exists nx_notion_links_select_own on public.nx_notion_links;
create policy nx_notion_links_select_own on public.nx_notion_links for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.nx_notion_links from anon;
grant select on public.nx_notion_links to authenticated;

-- 5. The lines the notion function works on, with their tags and their page.
create or replace function public.nx_notion_lines(p_user uuid, p_from date)
returns table(id uuid, booked_on date, amount numeric, merchant text, payee text, description text, account text,
              category text, category_group text, category_source text, own boolean, review_status text, tags jsonb,
              page_id text, synced jsonb, link_status text)
language sql stable security definer set search_path = ''
as $$
  select t.id, t.booked_on, t.amount, t.merchant, t.payee, t.description,
         coalesce(a.label, t.source || ' ' || t.account),
         t.category, t.category_group, t.category_source,
         coalesce(t.is_own_transfer, false) or t.class = 'own_transfer',
         t.review_status,
         coalesce((select jsonb_object_agg(g.dimension, g.value) from public.nx_line_tags g where g.txn_id = t.id), '{}'::jsonb),
         l.page_id, l.synced, l.status
  from public.nx_transactions t
  left join lateral (select x.label from public.nx_accounts x
                     where x.user_id = t.user_id and x.source = t.source and x.account = t.account
                     order by x.created_at limit 1) a on true
  left join public.nx_notion_links l on l.txn_id = t.id
  where t.user_id = p_user and t.booked_on >= p_from
  order by t.booked_on, t.id
$$;
revoke all on function public.nx_notion_lines(uuid, date) from public, anon, authenticated;

-- 6. Apply what was changed in Notion to one line. p_change keys, each optional:
--    category (null: back to the rules), group (null: follows the category),
--    tags {dimension: value or null}, reviewed (true confirms when the done tag is there).
create or replace function public.nx_notion_apply(p_user uuid, p_txn uuid, p_change jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t public.nx_transactions;
  v_class text; v_dim text; v_val text; v_done text;
  v_out jsonb := '{}'::jsonb;
begin
  select * into t from public.nx_transactions where id = p_txn and user_id = p_user for update;
  if t.id is null then raise exception 'line % is not a line of this user', p_txn; end if;

  if p_change ? 'category' then
    if p_change ->> 'category' is null then
      update public.nx_transactions set category_source = 'rule' where id = p_txn;
      perform public.nx_reclassify_line(p_txn);
    else
      -- the class the other lines of that category carry
      select x.class into v_class from public.nx_transactions x
       where x.user_id = p_user and x.category = p_change ->> 'category' and x.id <> p_txn
       group by x.class order by count(*) desc, x.class limit 1;
      update public.nx_transactions
         set category = p_change ->> 'category', class = coalesce(v_class, class), rule_id = null, category_source = 'notion'
       where id = p_txn;
    end if;
  end if;

  if p_change ? 'group' then
    update public.nx_transactions set category_group = p_change ->> 'group' where id = p_txn;
  end if;

  if p_change ? 'tags' then
    for v_dim, v_val in select key, value #>> '{}' from jsonb_each(p_change -> 'tags') loop
      if v_val is not null and not exists (select 1 from public.nx_tag_values(p_user, v_dim) v where v.value = v_val) then
        raise exception 'tag %=% is not a value of tags.dimensions', v_dim, v_val;
      end if;
      delete from public.nx_line_tags where txn_id = p_txn and dimension = v_dim;
      if v_val is not null then
        insert into public.nx_line_tags (user_id, txn_id, dimension, value, source) values (p_user, p_txn, v_dim, v_val, 'hand');
      end if;
    end loop;
    perform public.nx_tag_line(p_txn);
  end if;

  if p_change ? 'reviewed' then
    if (p_change ->> 'reviewed')::boolean then
      v_done := (select value from public.app_config where key = 'review.done_dimension');
      if exists (select 1 from public.nx_line_tags g where g.txn_id = p_txn and g.dimension = v_done) then
        update public.nx_transactions set review_status = 'confirmed' where id = p_txn;
        v_out := v_out || jsonb_build_object('confirmed', true);
      else
        v_out := v_out || jsonb_build_object('missing_tag', v_done);
      end if;
    elsif t.review_status = 'confirmed' then
      update public.nx_transactions set review_status = 'needs_review' where id = p_txn;
    end if;
  end if;
  return v_out;
end $$;
revoke all on function public.nx_notion_apply(uuid, uuid, jsonb) from public, anon, authenticated;

-- 7. Settings that are not personal.
insert into public.app_config (key, value, description) values
('notion.api_base', 'https://api.notion.com/v1', 'Notion API base URL'),
('notion.api_version', '2025-09-03', 'Notion-Version header; data sources need 2025-09-03 or later'),
('notion.requests_per_second', '3', 'Notion API pace (Notion allows about three requests a second)'),
('notion.max_writes_per_run', '120', 'Pages made or changed per run; the first fill spreads over several runs'),
('notion.max_reads_per_run', '500', 'Changed Notion pages read per run'),
('notion.run_lock_seconds', '300', 'A run holds the link this long at most, so a second run started beside it skips instead of making pages twice'),
('notion.pull_overlap_seconds', '120', 'Each run reads pages edited from this long before the last run, since Notion edit times are rounded to the minute'),
('notion.properties', '{"item": "Item", "date": "Date", "amount": "Amount", "type": "Type", "account": "Account", "description": "Description", "nexus_id": "Nexus ID", "category": "Nexus category", "group": "Category", "reviewed": "Reviewed", "tags": {"serves": "Serves", "project": "Project", "worth": "Worth it"}}',
 'Notion property name for each field of a bank line; tags: one property per tags.dimensions key'),
('notion.types', '{"income": "Income", "expense": "Expense", "transfer": "Transfer"}', 'Notion Type option for money in, money out and an own-account transfer')
on conflict (key) do update set value = excluded.value, description = excluded.description, updated_at = now();

-- 8. Its runs are logged as notion_sync (agent_runs.agent_id references agent_configs),
--    and Claude Code sees it in the agents registry.
insert into public.agent_configs
  (id, agent_id, display_name, system_prompt, llm_provider, llm_model, max_tokens, temperature, cache_ttl_seconds, rate_limit_per_day, enabled, runner)
values
('agent_notionsync_001', 'notion_sync', 'Notion Money sync',
 'Deterministic two-way link of bank lines with the Notion Money database. No model call.',
 'anthropic', 'none', 0, 0, 0, 300, true, 'dedicated')
on conflict (agent_id) do nothing;

update public.app_config
set value = (value::jsonb || jsonb_build_array(jsonb_build_object(
      'id', 'notion', 'label', 'Notion Money sync',
      'does', 'Puts every bank line in the Notion Money database and brings the classification set there back into Nexus',
      'route', 'nexus/notion', 'run_body', jsonb_build_object('mode', 'sync'), 'runs_as', 'notion_sync',
      'cron_job', 'nexus-notion', 'run_args', '[]'::jsonb)))::text,
    updated_at = now()
where key = 'mcp.agents'
  and not value::jsonb @> '[{"id": "notion"}]'::jsonb;

-- 9. Every ten minutes; a no-op until Notion is connected.
select cron.unschedule('nexus-notion') where exists (select 1 from cron.job where jobname = 'nexus-notion');
select cron.schedule('nexus-notion', '*/10 * * * *', $$select public.invoke_edge('nexus/notion')$$);
