-- Money now: one page that starts from what the bank says you have.
--   * Every account shows its balance, where it comes from and how old it is: the bank's own
--     figure; or the lines Nexus has, plus every transfer seen on another account since the last
--     line (money.followed_accounts: a savings account the bank feed cannot show, followed through
--     the current account it moves money with); else the lines alone. Closed accounts at zero
--     without a feed are left out.
--   * Free to spend: cash, less the tax to set aside, less the fixed costs still due this month;
--     and the same once the invoices you sent are paid.
--   * This month in and out by the Notion Category you classify with; own transfers left out.
--   * Business costs from the expense agent, with the ones still missing a receipt.
--   * Tax, investments and a daily net worth snapshot for the trend.
--   * Freshness of every feed, so no number is read without its date.
-- Settings in app_config: accounts.refresh_min_minutes, money.transfer_groups, money.trend_days, money.feed_labels,
-- and (personal, loaded with SQL) money.followed_accounts: [{"source", "account", "iban_match": "<regex on counterparty IBAN>"}].

create or replace function public.nx_money_now()
returns jsonb
language plpgsql stable security definer set search_path = 'public'
as $$
declare
  v_user uuid := auth.uid();
  v_today date := current_date;
  v_month date := date_trunc('month', current_date)::date;
  v_year_start date := date_trunc('year', current_date)::date;
  v_groups jsonb; v_transfer text[]; v_stale integer; v_trend integer; v_since date;
  v_g jsonb; v_accounts jsonb; v_cash numeric; v_tax numeric; v_fixed numeric;
  v_month_rows jsonb; v_in numeric; v_out numeric;
  v_business jsonb; v_fresh jsonb; v_trend_rows jsonb; v_labels jsonb; v_recv numeric; v_followed jsonb;
begin
  if v_user is null then raise exception 'not signed in'; end if;
  select value::jsonb into v_groups from app_config where key = 'notion.category_groups';
  select array(select jsonb_array_elements_text(value::jsonb)) into v_transfer from app_config where key = 'money.transfer_groups';
  select value::integer into v_stale from app_config where key = 'accounts.stale_days';
  select value::integer into v_trend from app_config where key = 'money.trend_days';
  if v_transfer is null or v_stale is null or v_trend is null then raise exception 'app_config money.transfer_groups, accounts.stale_days or money.trend_days is missing'; end if;
  select value::date into v_since from app_config where key = 'moneybird.sync_from';
  select coalesce(value::jsonb, '{}'::jsonb) into v_labels from app_config where key = 'money.feed_labels';
  select coalesce(value::jsonb, '[]'::jsonb) into v_followed from app_config where key = 'money.followed_accounts';

  -- Tax, fixed costs and investments as the rest of Nexus counts them.
  v_g := nx_glance_facts();

  -- Accounts: the bank's own balance where the bank feeds it, else the lines.
  with acc as (
    select a.label, a.kind, a.source, a.account, a.include_in_cash,
           round(a.opening_balance + coalesce(t.total, 0), 2) as from_lines, t.last_booked,
           b.balance as bank_balance, b.synced_at as bank_at, mv.moved, mv.moved_to
    from nx_accounts a
    left join lateral (
      select sum(x.amount) as total, max(x.booked_on) as last_booked
      from nx_transactions x
      where x.user_id = a.user_id and x.source = a.source and x.account = a.account and x.booked_on >= a.opening_date
    ) t on true
    left join lateral (
      select (e ->> 'balance')::numeric as balance, l.last_sync_at as synced_at
      from nx_bank_links l, jsonb_array_elements(l.accounts) e
      where l.user_id = a.user_id and l.status <> 'revoked' and e ->> 'source' = a.source and e ->> 'account' = a.account
      limit 1
    ) b on true
    left join lateral (
      -- A followed account: money that moved to or from it on your other accounts since its last line.
      select sum(-y.amount) as moved, max(y.booked_on) as moved_to
      from jsonb_array_elements(coalesce(v_followed, '[]'::jsonb)) r
      join nx_transactions y on y.user_id = a.user_id and not (y.source = a.source and y.account = a.account)
        and y.counterparty_iban ~* (r ->> 'iban_match') and y.booked_on > coalesce(t.last_booked, a.opening_date)
      where r ->> 'source' = a.source and r ->> 'account' = a.account
    ) mv on true
    where a.user_id = v_user
  ), shown as (
    select *, coalesce(bank_balance, from_lines + coalesce(moved, 0)) as balance,
           case when bank_balance is not null then 'bank' when moved is not null then 'transfers' else 'lines' end as balance_from,
           coalesce(bank_at, greatest(last_booked, moved_to)::timestamptz) as as_of
    from acc
    where bank_balance is not null or from_lines + coalesce(moved, 0) <> 0
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'label', label, 'kind', kind, 'balance', balance, 'balance_from', balance_from, 'as_of', as_of,
           'stale', as_of is null or as_of < now() - make_interval(days => v_stale), 'in_cash', include_in_cash)
           order by include_in_cash desc, balance desc), '[]'::jsonb),
         coalesce(sum(balance) filter (where include_in_cash), 0)
    into v_accounts, v_cash
  from shown;

  v_tax := coalesce((v_g -> 'hold' ->> 'tax')::numeric, 0);
  v_fixed := coalesce((v_g -> 'hold' ->> 'fixed_left')::numeric, 0);
  v_recv := coalesce((v_g -> 'hold' ->> 'receivable')::numeric, 0);

  -- This month by the Notion Category, own transfers left out.
  with m as (
    select coalesce(x.category_group, v_groups ->> x.category, x.category) as grp, x.amount
    from nx_transactions x
    where x.user_id = v_user and x.booked_on >= v_month
      and not coalesce(x.is_own_transfer, false) and x.class is distinct from 'own_transfer'
  ), g as (
    select grp, sum(-amount) filter (where amount < 0) as out_eur, sum(amount) filter (where amount > 0) as in_eur, count(*) as n
    from m where grp <> all(v_transfer) group by grp
  )
  select coalesce(jsonb_agg(jsonb_build_object('group', grp, 'out', round(coalesce(out_eur, 0), 2), 'in', round(coalesce(in_eur, 0), 2), 'lines', n)
           order by coalesce(out_eur, 0) desc, grp), '[]'::jsonb),
         round(coalesce(sum(in_eur), 0), 2), round(coalesce(sum(out_eur), 0), 2)
    into v_month_rows, v_in, v_out
  from g;

  -- Business costs as the expense agent books them, and the ones without a receipt.
  select jsonb_build_object(
           'month', round(coalesce(sum(abs(coalesce(e.amount_eur, e.amount))) filter (where e.date >= v_month), 0), 2),
           'year', round(coalesce(sum(abs(coalesce(e.amount_eur, e.amount))), 0), 2),
           'lines_year', count(*),
           'missing_receipts', count(*) filter (where e.evidence_path is null and (v_since is null or e.date >= v_since)),
           'missing_eur', round(coalesce(sum(abs(coalesce(e.amount_eur, e.amount))) filter (where e.evidence_path is null and (v_since is null or e.date >= v_since)), 0), 2),
           'receipts_since', v_since)
    into v_business
  from expenses e
  where e.user_id = v_user and e.status <> 'rejected' and e.date >= v_year_start;

  -- How fresh every feed is.
  select coalesce(jsonb_agg(f order by f ->> 'source'), '[]'::jsonb) into v_fresh
  from (
    select jsonb_build_object('source', l.aspsp_name, 'at', l.last_sync_at, 'status', l.status, 'valid_until', l.valid_until) as f
    from nx_bank_links l where l.user_id = v_user and l.status <> 'revoked'
    union all
    select jsonb_build_object('source', coalesce(v_labels ->> c.provider, initcap(replace(c.provider, '_', ' '))), 'status', c.status,
             'at', coalesce(c.cursor ->> 'as_of', c.cursor ->> 'synced_at', c.cursor ->> 'pulled_until'))
    from integration_connections c
    where c.user_id = v_user and c.status <> 'revoked' and c.provider in ('etoro', 'wise', 'moneybird', 'notion')
    union all
    select jsonb_build_object('source', 'Tax forecast', 'at', v_g -> 'hold' ->> 'tax_computed_at', 'status', 'active')
  ) s(f);

  select coalesce(jsonb_agg(jsonb_build_object('date', s.as_of, 'total', s.total, 'cash', s.cash, 'investments', s.investments, 'tax', s.liabilities) order by s.as_of), '[]'::jsonb)
    into v_trend_rows
  from nx_net_worth_snapshots s
  where s.user_id = v_user and s.as_of >= v_today - v_trend;

  return jsonb_build_object(
    'as_of', now(),
    'currency', v_g ->> 'currency',
    'accounts', v_accounts,
    'cash', round(v_cash, 2),
    'tax_set_aside', round(v_tax, 2),
    'tax_label', v_g -> 'hold' ->> 'tax_label',
    'fixed_left', round(v_fixed, 2),
    'free_to_spend', round(v_cash - v_tax - v_fixed, 2),
    'free_after_receivables', round(v_cash + v_recv - v_tax - v_fixed, 2),
    'receivable', v_g -> 'hold' -> 'receivable',
    'receivables', v_g -> 'hold' -> 'receivables',
    'investments', v_g -> 'hold' -> 'investments',
    'investment_rows', v_g -> 'hold' -> 'investment_rows',
    'net_worth', round(v_cash + coalesce((v_g -> 'hold' ->> 'investments')::numeric, 0) + coalesce((v_g -> 'hold' ->> 'receivable')::numeric, 0) - v_tax, 2),
    'month', jsonb_build_object('from', v_month, 'in', v_in, 'out', v_out, 'groups', v_month_rows),
    'business', v_business,
    'tax', jsonb_build_object(
      'year', v_g -> 'tax' -> 'year', 'owed_to_date', v_g -> 'tax' -> 'to_date' -> 'to_pay',
      'owed_year_end', v_g -> 'tax' -> 'year_end' -> 'to_pay', 'file_before', v_g -> 'tax' -> 'timeline' -> 'file_before',
      'computed_at', v_g -> 'tax' -> 'computed_at'),
    'fresh', v_fresh,
    'trend', v_trend_rows);
end $$;
revoke all on function public.nx_money_now() from public, anon;
grant execute on function public.nx_money_now() to authenticated;

-- A net worth snapshot a day for every user, from the same figures Money now shows.
create or replace function public.nx_net_worth_snapshot_all()
returns integer
language plpgsql security definer set search_path = 'public'
as $$
declare r record; m jsonb; n integer := 0;
begin
  for r in select id from profiles loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub', r.id, 'role', 'authenticated')::text, true);
    m := nx_money_now();
    delete from nx_net_worth_snapshots where user_id = r.id and as_of = current_date;
    insert into nx_net_worth_snapshots (user_id, as_of, cash, investments, liabilities, total, currency)
    values (r.id, current_date, (m ->> 'cash')::numeric, coalesce((m ->> 'investments')::numeric, 0), (m ->> 'tax_set_aside')::numeric,
            (m ->> 'net_worth')::numeric, coalesce(m ->> 'currency', 'EUR'));
    n := n + 1;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  return n;
end $$;
revoke all on function public.nx_net_worth_snapshot_all() from public, anon, authenticated;

insert into public.app_config (key, value, description) values
('accounts.refresh_min_minutes', '15', 'When Nexus opens, the banks are fetched again if the last fetch is at least this old'),
('money.transfer_groups', '["Internal Transfer"]', 'Notion Categories Money now leaves out of money in and out: moves between your own accounts'),
('money.trend_days', '90', 'Days of daily net worth snapshots Money now shows'),
('money.feed_labels', '{"etoro": "eToro", "wise": "Wise", "moneybird": "Moneybird", "notion": "Notion"}', 'How Money now names each feed in its freshness list')
on conflict (key) do update set value = excluded.value, description = excluded.description, updated_at = now();

-- eToro every quarter hour, Moneybird every quarter hour, a net worth snapshot every night.
select cron.unschedule('nexus-etoro') where exists (select 1 from cron.job where jobname = 'nexus-etoro');
select cron.schedule('nexus-etoro', '*/15 * * * *', $$select public.invoke_edge('nexus/accounts', '{"action": "etoro"}'::jsonb)$$);
select cron.alter_job((select jobid from cron.job where jobname = 'nexus-sync-moneybird'), schedule := '7,22,37,52 * * * *')
  where exists (select 1 from cron.job where jobname = 'nexus-sync-moneybird');
select cron.unschedule('nexus-net-worth') where exists (select 1 from cron.job where jobname = 'nexus-net-worth');
select cron.schedule('nexus-net-worth', '55 22 * * *', $$select public.nx_net_worth_snapshot_all()$$);
