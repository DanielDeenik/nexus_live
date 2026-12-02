-- Money now: an invoice whose payment is already in the bank is no longer counted as still to come.
-- A sent invoice counts as paid when a line of a class in money.payment_match.classes, booked on or
-- after the invoice period, is within money.payment_match.tolerance of its euro amount (currency
-- moves and fees). It leaves "Free once invoices are paid" and shows as paid in the bank, still
-- open in the books, until Moneybird or Nexus marks it paid.

insert into public.app_config (key, value, description) values
('money.payment_match', '{"classes": ["income"], "tolerance": 0.03}',
 'When a sent invoice counts as paid on Money now: a bank line of these classes within this share of its euro amount, on or after its period')
on conflict (key) do update set value = excluded.value, description = excluded.description, updated_at = now();

do $$
declare d text;
begin
  d := pg_get_functiondef('public.nx_money_now()'::regprocedure);

  d := replace(d,
    $r$v_labels jsonb; v_recv numeric; v_followed jsonb;$r$,
    $r$v_labels jsonb; v_recv numeric; v_followed jsonb; v_match jsonb; v_recv_rows jsonb; v_paid jsonb;$r$);

  d := replace(d,
    $r$  v_recv := coalesce((v_g -> 'hold' ->> 'receivable')::numeric, 0);$r$,
    $r$  -- Invoices still to come: those without a matching payment in the bank.
  select value::jsonb into v_match from app_config where key = 'money.payment_match';
  if v_match is null then raise exception 'app_config money.payment_match is missing'; end if;
  with r as (
    select e from jsonb_array_elements(coalesce(v_g -> 'hold' -> 'receivables', '[]'::jsonb)) e
  ), m as (
    select r.e, (
      select x.booked_on from nx_transactions x
      where x.user_id = v_user and x.amount > 0
        and x.class in (select jsonb_array_elements_text(v_match -> 'classes'))
        and x.booked_on >= coalesce((r.e ->> 'period')::date, v_year_start)
        and abs(x.amount - (r.e ->> 'amount_eur')::numeric) <= (r.e ->> 'amount_eur')::numeric * (v_match ->> 'tolerance')::numeric
      order by abs(x.amount - (r.e ->> 'amount_eur')::numeric)
      limit 1) as paid_on
    from r
  )
  select coalesce(jsonb_agg(e) filter (where paid_on is null), '[]'::jsonb),
         coalesce(sum((e ->> 'amount_eur')::numeric) filter (where paid_on is null), 0),
         coalesce(jsonb_agg(e || jsonb_build_object('paid_on', paid_on)) filter (where paid_on is not null), '[]'::jsonb)
    into v_recv_rows, v_recv, v_paid
  from m;$r$);

  d := replace(d,
    $r$    'receivable', v_g -> 'hold' -> 'receivable',
    'receivables', v_g -> 'hold' -> 'receivables',$r$,
    $r$    'receivable', round(v_recv, 2),
    'receivables', v_recv_rows,
    'receivables_paid', v_paid,$r$);

  if position('v_recv_rows, v_recv, v_paid' in d) = 0 or position($r$'receivables_paid', v_paid$r$ in d) = 0 then
    raise exception 'nx_money_now paid invoices not replaced';
  end if;
  execute d;
end $$;
