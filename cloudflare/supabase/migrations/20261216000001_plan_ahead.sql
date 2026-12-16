-- Plan ahead: holidays and bigger costs, and the month each one fits.
--   * nx_planned_costs: what you want to pay for later (a holiday, a bigger cost), how much,
--     the month you want it (or none: as soon as it fits) and where it stands (planned, booked,
--     paid, dropped). Planned and booked costs still need the money; paid ones are already out
--     of your balances and dropped ones are gone. You add them on the web; the phone shows them.
--   * nx_plan_ahead_fit(start, months, buffer, costs) is the arithmetic, pure so it is tested on
--     its own: free money month by month from free to spend now, the room left in each month
--     that never takes a later month below the buffer, and for each cost the first month it fits,
--     the month it is paid, and how much less to invest a month to have it by the month wanted.
--   * nx_plan_ahead() feeds it from what Nexus already knows: free to spend now (Money now),
--     the invoices still to come with their due dates (Money now), the invoices not billed yet
--     with their tax (the stored forecast), and living costs and investing a month (the stored
--     forecast). The buffer is plan_ahead.buffer_months months of living costs.

insert into public.app_config (key, value, description) values
('plan_ahead.buffer_months', '1',
 'Plan ahead: months of living costs that stay untouched before a holiday or bigger cost counts as affordable'),
('plan_ahead.kinds', '[{"key": "holiday", "label": "Holiday"}, {"key": "big_cost", "label": "Bigger cost"}]',
 'Plan ahead: the kinds of planned cost you can add, and their labels on the web and the phone')
on conflict (key) do nothing;

create table if not exists public.nx_planned_costs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null,
  title text not null check (length(btrim(title)) > 0),
  amount_eur numeric(14,2) not null check (amount_eur > 0),
  wanted_month date check (wanted_month is null or extract(day from wanted_month) = 1),
  status text not null default 'planned' check (status in ('planned', 'booked', 'paid', 'dropped')),
  note text,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.nx_planned_costs is 'Plan ahead: holidays and bigger costs you want to pay for later. Planned and booked ones count against the free money to come; paid and dropped ones do not.';
create index if not exists nx_planned_costs_user on public.nx_planned_costs (user_id, status);

alter table public.nx_planned_costs enable row level security;
drop policy if exists own_rows on public.nx_planned_costs;
create policy own_rows on public.nx_planned_costs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create or replace function public.nx_planned_costs_touch()
returns trigger language plpgsql set search_path = 'public' as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists nx_planned_costs_touch on public.nx_planned_costs;
create trigger nx_planned_costs_touch before update on public.nx_planned_costs
  for each row execute function public.nx_planned_costs_touch();

-- The arithmetic. Months: [{month 'YYYY-MM', in_eur, living_eur, invest_eur}] from this month on.
-- Costs: [{id, amount_eur, wanted_month 'YYYY-MM' or null}] in the order they are served.
-- Free (k) is start plus every month's money in less living and investing up to month k.
-- Room (k) is the least free money from month k on, after the costs already placed, less the
-- buffer: what month k can pay without any later month dropping below the buffer.
create or replace function public.nx_plan_ahead_fit(p_start numeric, p_months jsonb, p_buffer numeric, p_costs jsonb)
returns jsonb
language plpgsql immutable set search_path = 'public'
as $$
declare
  n integer := coalesce(jsonb_array_length(p_months), 0);
  v_month text[] := array[]::text[];
  v_in numeric[] := array[]::numeric[];
  v_living numeric[] := array[]::numeric[];
  v_invest numeric[] := array[]::numeric[];
  v_free numeric[] := array[]::numeric[];
  v_spent numeric[] := array[]::numeric[];
  v_room numeric[];
  v_run numeric := coalesce(p_start, 0);
  v_buffer numeric := greatest(coalesce(p_buffer, 0), 0);
  v_costs jsonb := '[]'::jsonb;
  v_rows jsonb := '[]'::jsonb;
  c jsonb;
  v_amount numeric;
  v_wanted text;
  w integer;
  v_after boolean;
  v_fits integer;
  v_pay integer;
  v_state text;
  v_need numeric;
  v_count integer;
  v_least numeric;
  v_cut numeric;
  v_min numeric;
  i integer;
  j integer;
begin
  for i in 1..n loop
    v_month := v_month || (p_months -> (i - 1) ->> 'month');
    v_in := v_in || coalesce((p_months -> (i - 1) ->> 'in_eur')::numeric, 0);
    v_living := v_living || coalesce((p_months -> (i - 1) ->> 'living_eur')::numeric, 0);
    v_invest := v_invest || coalesce((p_months -> (i - 1) ->> 'invest_eur')::numeric, 0);
    v_run := v_run + v_in[i] - v_living[i] - v_invest[i];
    v_free := v_free || v_run;
    v_spent := v_spent || 0::numeric;
  end loop;

  for c in select value from jsonb_array_elements(coalesce(p_costs, '[]'::jsonb)) loop
    v_amount := coalesce((c ->> 'amount_eur')::numeric, 0);
    v_wanted := nullif(c ->> 'wanted_month', '');
    v_fits := null; v_pay := null; v_cut := null; v_after := false; w := null;

    -- Room in each month with the costs placed so far.
    v_room := array_fill(0::numeric, array[greatest(n, 1)]);
    v_least := null;
    for i in reverse n..1 loop
      v_least := least(coalesce(v_least, v_free[i] - v_spent[i]), v_free[i] - v_spent[i]);
      v_room[i] := v_least - v_buffer;
    end loop;
    for i in 1..n loop
      if v_room[i] >= v_amount then v_fits := i; exit; end if;
    end loop;

    if v_wanted is not null and n > 0 then
      -- A month before the first is this month; one after the last counts at the last month.
      w := 1;
      for i in 1..n loop
        if v_month[i] <= v_wanted then w := i; end if;
      end loop;
      v_after := v_wanted > v_month[n];
    end if;

    if v_fits is null then
      v_state := 'not_yet';
    elsif w is null then
      v_state := 'fits'; v_pay := v_fits;
    elsif v_fits <= w then
      v_state := 'fits'; v_pay := w;
    else
      v_state := 'later'; v_pay := v_fits;
    end if;

    -- Investing less from next month up to the month wanted: by how much a month, at least,
    -- for the cost to fit then. None when it already fits, there is no month wanted, the month
    -- wanted is this month, or not even investing nothing would do.
    if v_state <> 'fits' and w is not null and w > 1 then
      v_need := null;
      for j in w..n loop
        v_need := greatest(coalesce(v_need, v_buffer + v_spent[j] + v_amount - v_free[j]), v_buffer + v_spent[j] + v_amount - v_free[j]);
      end loop;
      v_count := 0; v_min := null;
      for i in 2..w loop
        if v_invest[i] > 0 then
          v_count := v_count + 1;
          v_min := least(coalesce(v_min, v_invest[i]), v_invest[i]);
        end if;
      end loop;
      if v_count > 0 and v_need > 0 and ceil(v_need / v_count) <= v_min then
        v_cut := ceil(v_need / v_count);
      end if;
    end if;

    if v_pay is not null then
      for j in v_pay..n loop v_spent[j] := v_spent[j] + v_amount; end loop;
    end if;

    v_costs := v_costs || jsonb_build_object(
      'id', c -> 'id',
      'state', v_state,
      'fits_from', case when v_fits is null then null else v_month[v_fits] end,
      'paid_in', case when v_pay is null then null else v_month[v_pay] end,
      'wanted_after_horizon', v_after,
      'invest_cut_eur', v_cut);
  end loop;

  -- The months, with the costs placed.
  v_least := null;
  v_room := array_fill(0::numeric, array[greatest(n, 1)]);
  for i in reverse n..1 loop
    v_least := least(coalesce(v_least, v_free[i] - v_spent[i]), v_free[i] - v_spent[i]);
    v_room[i] := v_least - v_buffer;
  end loop;
  for i in 1..n loop
    v_rows := v_rows || jsonb_build_object(
      'month', v_month[i],
      'in_eur', round(v_in[i], 2),
      'living_eur', round(v_living[i], 2),
      'invest_eur', round(v_invest[i], 2),
      'planned_eur', round(v_spent[i] - case when i = 1 then 0 else v_spent[i - 1] end, 2),
      'free_eur', round(v_free[i] - v_spent[i], 2),
      'room_eur', round(greatest(v_room[i], 0), 2));
  end loop;

  return jsonb_build_object('months', v_rows, 'costs', v_costs);
end $$;
revoke all on function public.nx_plan_ahead_fit(numeric, jsonb, numeric, jsonb) from public, anon;
grant execute on function public.nx_plan_ahead_fit(numeric, jsonb, numeric, jsonb) to authenticated;

-- The months the arithmetic runs on, from Money now and the stored forecast. Pure, so tested.
-- Invoices already sent come from Money now (its due date; overdue or undated counts this
-- month), so one paid into the bank is never counted again. Invoices not sent yet come from the
-- forecast at their payment month, less their tax. Living costs and investing are the forecast's.
create or replace function public.nx_plan_ahead_months(p_money jsonb, p_forecast jsonb)
returns jsonb
language sql immutable set search_path = 'public'
as $$
  with cash as (
    select row_number() over () as k, r ->> 'month' as month,
           coalesce((r ->> 'living_eur')::numeric, 0) as living_eur,
           coalesce((r ->> 'invest_eur')::numeric, 0) as invest_eur
    from jsonb_array_elements(coalesce(p_forecast -> 'cash', '[]'::jsonb)) r
  ),
  first as (select min(month) as month from cash),
  sent as (
    select greatest(coalesce(left(r ->> 'due', 7), (select month from first)), (select month from first)) as month,
           coalesce((r ->> 'amount_eur')::numeric, 0) as amount
    from jsonb_array_elements(coalesce(p_money -> 'receivables', '[]'::jsonb)) r
  ),
  projected as (
    select greatest(left(r ->> 'payment_date', 7), (select month from first)) as month,
           coalesce((r ->> 'revenue_eur')::numeric, 0) - coalesce((r ->> 'tax_eur')::numeric, 0) as amount
    from jsonb_array_elements(coalesce(p_forecast -> 'months', '[]'::jsonb)) r
    where coalesce(r ->> 'status', '') <> 'invoiced'
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'month', c.month,
           'in_eur', round(coalesce((select sum(s.amount) from sent s where s.month = c.month), 0)
                         + coalesce((select sum(p.amount) from projected p where p.month = c.month), 0), 2),
           'living_eur', c.living_eur,
           'invest_eur', c.invest_eur) order by c.k), '[]'::jsonb)
  from cash c
$$;
revoke all on function public.nx_plan_ahead_months(jsonb, jsonb) from public, anon;
grant execute on function public.nx_plan_ahead_months(jsonb, jsonb) to authenticated;

-- Plan ahead for the signed-in user: the web page and the phone read this one answer.
create or replace function public.nx_plan_ahead()
returns jsonb
language plpgsql stable security definer set search_path = 'public'
as $$
declare
  v_user uuid := auth.uid();
  v_money jsonb;
  v_forecast jsonb;
  v_computed timestamptz;
  v_months jsonb;
  v_living numeric;
  v_buffer_months numeric := coalesce((select value::numeric from app_config where key = 'plan_ahead.buffer_months'), 0);
  v_costs jsonb;
  v_fit jsonb;
begin
  if v_user is null then raise exception 'not signed in'; end if;
  v_money := public.nx_money_now();
  select f.figures, f.computed_at into v_forecast, v_computed
  from nx_tax_forecast_live f
  where f.user_id = v_user and f.figures ? 'cash'
  order by f.year desc limit 1;

  v_months := public.nx_plan_ahead_months(v_money, v_forecast);
  select max((m ->> 'living_eur')::numeric) into v_living from jsonb_array_elements(v_months) m;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'kind', p.kind, 'title', p.title, 'amount_eur', p.amount_eur,
           'wanted_month', to_char(p.wanted_month, 'YYYY-MM'), 'status', p.status, 'note', p.note)
         order by p.wanted_month nulls last, p.position, p.created_at), '[]'::jsonb)
  into v_costs
  from nx_planned_costs p
  where p.user_id = v_user and p.status in ('planned', 'booked');

  v_fit := public.nx_plan_ahead_fit((v_money ->> 'free_to_spend')::numeric, v_months, v_buffer_months * coalesce(v_living, 0), v_costs);

  return jsonb_build_object(
    'as_of', v_money ->> 'as_of',
    'forecast_at', v_computed,
    'currency', v_money ->> 'currency',
    'start_eur', round(coalesce((v_money ->> 'free_to_spend')::numeric, 0), 2),
    'buffer_months', v_buffer_months,
    'buffer_eur', round(v_buffer_months * coalesce(v_living, 0), 2),
    'kinds', coalesce((select value::jsonb from app_config where key = 'plan_ahead.kinds'), '[]'::jsonb),
    'months', v_fit -> 'months',
    'costs', (
      select coalesce(jsonb_agg(c || coalesce((select f from jsonb_array_elements(v_fit -> 'costs') f where f -> 'id' = c -> 'id'), '{}'::jsonb) order by o), '[]'::jsonb)
      from jsonb_array_elements(v_costs) with ordinality as x(c, o)),
    'done', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', p.id, 'kind', p.kind, 'title', p.title, 'amount_eur', p.amount_eur,
               'wanted_month', to_char(p.wanted_month, 'YYYY-MM'), 'status', p.status, 'note', p.note)
             order by p.updated_at desc), '[]'::jsonb)
      from nx_planned_costs p where p.user_id = v_user and p.status in ('paid', 'dropped')));
end $$;
revoke all on function public.nx_plan_ahead() from public, anon;
grant execute on function public.nx_plan_ahead() to authenticated;
