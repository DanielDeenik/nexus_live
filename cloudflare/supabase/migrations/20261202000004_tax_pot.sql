-- Tax pot: the Wise jar that holds the tax to set aside, against what is needed.
--   * money.tax_pot.jar_match: a regex on the Wise jar name; every matching jar is the pot,
--     converted to euro at the newest cached ECB rate.
--   * Money now shows the pot, the tax to set aside and what is still short, and the tax pot
--     alerts of the last money.tax_pot.alert_days days not yet marked done: the accounts sync
--     raises one when a client payment lands in Wise, saying what goes in the jar.
--   * The quarter-hour job reads Wise as well as eToro.

insert into public.app_config (key, value, description) values
('money.tax_pot', '{"jar_match": "tax|belasting", "alert_days": 45}',
 'The tax pot on Money now: a regex on the Wise jar names that hold the tax to set aside, and how many days a payment alert stays up')
on conflict (key) do update set value = excluded.value, description = excluded.description, updated_at = now();

do $$
declare d text;
begin
  d := pg_get_functiondef('public.nx_money_now()'::regprocedure);
  d := replace(d,
    $r$    'fresh', v_fresh,$r$,
    $r$    'tax_pot', (
      select case when count(*) = 0 then null else jsonb_build_object(
               'balance', round(sum(w.balance * f.rate), 2),
               'jars', jsonb_agg(coalesce(w.label, w.currency) order by w.label),
               'missing_rate', jsonb_agg(w.currency) filter (where f.rate is null),
               'target', round(v_tax, 2),
               'short', round(greatest(v_tax - coalesce(sum(w.balance * f.rate), 0), 0), 2),
               'as_of', (select c.cursor ->> 'as_of' from integration_connections c where c.user_id = v_user and c.provider = 'wise' and c.status <> 'revoked')) end
      from wise_accounts w
      left join lateral nx_fx_latest(w.currency) f on true
      where w.user_id = v_user and w.is_jar
        and coalesce(w.label, '') ~* coalesce((select value::jsonb ->> 'jar_match' from app_config where key = 'money.tax_pot'), '$^')),
    'wise_connected', exists (select 1 from integration_connections c where c.user_id = v_user and c.provider = 'wise' and c.status <> 'revoked'),
    'alerts', (
      select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'detail', a.detail, 'at', a.created_at) order by a.created_at desc), '[]'::jsonb)
      from nx_alerts a
      where a.user_id = v_user and a.kind = 'tax_pot' and a.seen_at is null
        and a.created_at > now() - make_interval(days => coalesce((select (value::jsonb ->> 'alert_days')::integer from app_config where key = 'money.tax_pot'), 0))),
    'fresh', v_fresh,$r$);
  if position($r$'tax_pot', ($r$ in d) = 0 then raise exception 'nx_money_now tax pot not added'; end if;
  execute d;
end $$;

select cron.alter_job((select jobid from cron.job where jobname = 'nexus-etoro'),
  command := $c$select public.invoke_edge('nexus/accounts', '{"action": "quick"}'::jsonb)$c$)
  where exists (select 1 from cron.job where jobname = 'nexus-etoro');
