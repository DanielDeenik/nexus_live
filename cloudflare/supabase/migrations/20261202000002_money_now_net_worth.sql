-- Money now: net worth is cash plus investments less the tax to set aside, the same sum
-- nx_net_worth_snapshots.total works out itself (a generated column), so the page and the
-- trend never disagree. Invoices still due stay out of it; "Free once invoices are paid" shows them.

do $$
declare d text;
begin
  d := pg_get_functiondef('public.nx_money_now()'::regprocedure);
  d := replace(d,
    $r$'net_worth', round(v_cash + coalesce((v_g -> 'hold' ->> 'investments')::numeric, 0) + coalesce((v_g -> 'hold' ->> 'receivable')::numeric, 0) - v_tax, 2),$r$,
    $r$'net_worth', round(v_cash + coalesce((v_g -> 'hold' ->> 'investments')::numeric, 0) - v_tax, 2),$r$);
  if position($r$+ coalesce((v_g -> 'hold' ->> 'receivable')::numeric, 0) - v_tax$r$ in d) > 0 then
    raise exception 'nx_money_now net worth not replaced';
  end if;
  execute d;
end $$;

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
    insert into nx_net_worth_snapshots (user_id, as_of, cash, investments, liabilities, currency)
    values (r.id, current_date, (m ->> 'cash')::numeric, coalesce((m ->> 'investments')::numeric, 0), (m ->> 'tax_set_aside')::numeric,
            coalesce(m ->> 'currency', 'EUR'));
    n := n + 1;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  return n;
end $$;
revoke all on function public.nx_net_worth_snapshot_all() from public, anon, authenticated;
