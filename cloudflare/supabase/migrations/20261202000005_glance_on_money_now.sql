-- The rings and the look-through read the same money as Money now.
--   * What you hold and owe (facts.hold) took cash from the transaction lines and counted every
--     open invoice. Money now takes the bank's own balance where it has one, follows a savings
--     account through its transfers, and leaves out an invoice whose payment is already in the
--     bank. The rings on the phone and the web, Today's answer and the look-through now take
--     cash, the accounts, the invoices still to come and free to spend from Money now, so no
--     figure counts one payment twice and every screen agrees.
--   * nx_money_now_from(facts) is Money now worked out from facts already read, so a caller that
--     has the facts does not read them again; nx_money_now() still answers on its own.
--   * nx_glance_hold(facts, money_now) lays Money now over the hold facts: cash, accounts, the
--     invoices still to come and paid, what you hold, what is yours, free to spend; and moves the
--     assignment's pot and runway by the same difference. Pure, so it is tested on its own.

do $$
declare d text;
begin
  d := pg_get_functiondef('public.nx_money_now()'::regprocedure);
  d := replace(d, 'FUNCTION public.nx_money_now()', 'FUNCTION public.nx_money_now_from(p_facts jsonb)');
  d := replace(d, $r$  v_g := nx_glance_facts();$r$, $r$  v_g := p_facts;$r$);
  if position('nx_money_now_from(p_facts jsonb)' in d) = 0 or position('v_g := p_facts;' in d) = 0 then
    raise exception 'nx_money_now_from not derived from nx_money_now';
  end if;
  execute d;
end $$;
revoke all on function public.nx_money_now_from(jsonb) from public, anon, authenticated;

create or replace function public.nx_money_now()
returns jsonb
language sql stable security definer set search_path = 'public'
as $$
  select public.nx_money_now_from(public.nx_glance_facts())
$$;
revoke all on function public.nx_money_now() from public, anon;
grant execute on function public.nx_money_now() to authenticated;

create or replace function public.nx_glance_hold(f jsonb, m jsonb)
returns jsonb
language plpgsql immutable set search_path = 'public'
as $$
declare
  h jsonb := f -> 'hold';
  a jsonb := f -> 'assignment';
  v_cash numeric := (m ->> 'cash')::numeric;
  v_recv numeric := coalesce((m ->> 'receivable')::numeric, 0);
  v_inv numeric;
  v_tax numeric;
  v_hold numeric;
  v_moved numeric;
  v_pot numeric;
begin
  if h is null or v_cash is null then return f; end if;
  v_inv := coalesce((h ->> 'investments')::numeric, 0);
  v_tax := coalesce((h ->> 'tax')::numeric, 0);
  v_hold := v_cash + v_recv + v_inv;
  v_moved := v_hold - coalesce((h ->> 'hold')::numeric, v_hold);
  h := h || jsonb_build_object(
    'cash', round(v_cash, 2),
    'receivable', round(v_recv, 2),
    'hold', round(v_hold, 2),
    'yours', round(v_hold - v_tax, 2),
    'safe_to_spend', m -> 'free_to_spend',
    'fixed_left', m -> 'fixed_left',
    'receivables', coalesce(m -> 'receivables', '[]'::jsonb),
    'receivables_paid', coalesce(m -> 'receivables_paid', '[]'::jsonb),
    'accounts', (
      select coalesce(jsonb_agg(e.v || jsonb_build_object('last_booked', left(e.v ->> 'as_of', 10)) order by e.n), '[]'::jsonb)
      from jsonb_array_elements(coalesce(m -> 'accounts', '[]'::jsonb)) with ordinality e(v, n)));
  if a is not null and jsonb_typeof(a -> 'pot') = 'number' then
    v_pot := (a ->> 'pot')::numeric + v_moved;
    a := a || jsonb_build_object(
      'pot', round(v_pot, 2),
      'runway_now', round(v_pot / nullif((f -> 'spend' ->> 'living_avg')::numeric, 0), 1),
      'runway_budget', round(v_pot / nullif((f -> 'spend' ->> 'living_budget')::numeric, 0), 1));
    return f || jsonb_build_object('hold', h, 'assignment', a);
  end if;
  return f || jsonb_build_object('hold', h);
end $$;
revoke all on function public.nx_glance_hold(jsonb, jsonb) from public, anon, authenticated;

create or replace function public.nx_glance_facts_now()
returns jsonb
language plpgsql stable security definer set search_path = 'public'
as $$
declare f jsonb := public.nx_glance_facts();
begin
  return public.nx_glance_hold(f, public.nx_money_now_from(f));
end $$;
revoke all on function public.nx_glance_facts_now() from public, anon, authenticated;

create or replace function public.nx_glance()
returns jsonb
language plpgsql stable security definer set search_path = 'public'
as $$
begin
  return public.nx_glance_tags(public.nx_glance_view(public.nx_glance_facts_now()), public.nx_tag_facts());
end $$;

create or replace function public.nx_look()
returns jsonb
language plpgsql stable security definer set search_path = 'public'
as $$
declare
  f jsonb := public.nx_glance_facts_now();
  t jsonb := public.nx_tag_facts();
begin
  return jsonb_build_object('version', 1, 'glance', public.nx_glance_tags(public.nx_glance_view(f), t), 'facts', f || jsonb_build_object('tags', t));
end $$;
