-- Every expense is reviewed and tagged. From review.every_line_from on, each outgoing bank
-- line (own transfers aside) comes in as needs_review, whatever rule filed it, and stays in
-- the review queue until it is confirmed and has a tag in review.done_dimension. The rules
-- still pick the category; they no longer wave a line through. Empty from-date: off.

-- 1. Settings. No date or dimension sits in code.
insert into public.app_config (key, value, description) values
  ('review.every_line_from', '2026-11-01', 'Outgoing bank lines booked on or after this date always need review, whatever rule filed them; empty turns it off'),
  ('review.done_dimension', 'worth', 'The tags.dimensions key a line must carry before it leaves the review queue')
on conflict (key) do nothing;

-- 2. Is this line one that must be reviewed? Pure, so the trigger, the queue and the
--    backfill agree.
create or replace function public.nx_review_every_line(p_amount numeric, p_own boolean, p_booked date)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((
    select case when nullif(c.value, '') is null then false
                else p_amount < 0 and not coalesce(p_own, false) and p_booked >= c.value::date end
    from public.app_config c where c.key = 'review.every_line_from'), false)
$$;

-- 3. A rule may file the line but may not mark it done: auto becomes needs_review.
--    Confirmed stays confirmed, so a reclassify never reopens your decision.
create or replace function public.nx_transactions_review_every_line()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.review_status = 'auto' and public.nx_review_every_line(new.amount, new.is_own_transfer, new.booked_on) then
    new.review_status := 'needs_review';
  end if;
  return new;
end $$;

drop trigger if exists nx_transactions_review_every_line on public.nx_transactions;
create trigger nx_transactions_review_every_line before insert or update of review_status, rule_id, category, amount, booked_on, is_own_transfer
  on public.nx_transactions for each row execute function public.nx_transactions_review_every_line();

-- 4. The queue: your lines that still need you, oldest first. A line is open while it is
--    not confirmed, or while it has no tag in the done dimension.
create or replace function public.nx_review_queue()
returns table (id uuid, booked_on date, amount numeric, currency text, merchant text, payee text, category text,
               review_status text, tags jsonb)
language sql
stable
security invoker
set search_path = ''
as $$
  select t.id, t.booked_on, t.amount, t.currency, t.merchant, t.payee, t.category, t.review_status,
         coalesce((select jsonb_object_agg(g.dimension, g.value) from public.nx_line_tags g where g.txn_id = t.id), '{}'::jsonb)
  from public.nx_transactions t
  where t.user_id = auth.uid()
    and public.nx_review_every_line(t.amount, t.is_own_transfer, t.booked_on)
    and (t.review_status <> 'confirmed'
         or not exists (select 1 from public.nx_line_tags g where g.txn_id = t.id
                        and g.dimension = (select value from public.app_config where key = 'review.done_dimension')))
  order by t.booked_on, t.id
$$;
revoke all on function public.nx_review_queue() from public, anon;
grant execute on function public.nx_review_queue() to authenticated;

-- 5. Confirm lines. Only your own, and only those with a tag in the done dimension; the
--    rest are returned so the screen can say which still need a tag.
create or replace function public.nx_confirm_lines(p_txns uuid[])
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_dim text := (select value from public.app_config where key = 'review.done_dimension');
  v_done uuid[];
  v_missing uuid[];
begin
  if v_user is null then raise exception 'not signed in'; end if;
  if coalesce(v_dim, '') = '' then raise exception 'app_config review.done_dimension is missing'; end if;
  select coalesce(array_agg(t.id) filter (where g.txn_id is not null), '{}'),
         coalesce(array_agg(t.id) filter (where g.txn_id is null), '{}')
    into v_done, v_missing
  from public.nx_transactions t
  left join public.nx_line_tags g on g.txn_id = t.id and g.dimension = v_dim
  where t.user_id = v_user and t.id = any(p_txns);
  update public.nx_transactions set review_status = 'confirmed' where user_id = v_user and id = any(v_done);
  return jsonb_build_object('confirmed', cardinality(v_done), 'missing_tag', to_jsonb(v_missing), 'dimension', v_dim);
end $$;
revoke all on function public.nx_confirm_lines(uuid[]) from public, anon;
grant execute on function public.nx_confirm_lines(uuid[]) to authenticated;

-- 6. Lines already in from the from-date on, filed by a rule, join the queue now.
update public.nx_transactions
   set review_status = 'needs_review'
 where review_status = 'auto'
   and public.nx_review_every_line(amount, is_own_transfer, booked_on);
