-- Run ids for the four deterministic agents that log their runs since 393ed37 (forecast,
-- accounts sync, spend, Moneybird sync). agent_runs.agent_id references agent_configs, so
-- without these rows every logged run is refused and the run itself fails. No model call:
-- llm_model 'none' and runner 'dedicated' keep them out of the swarm, like the role monitor.
insert into public.agent_configs
  (id, agent_id, display_name, system_prompt, llm_provider, llm_model, max_tokens, temperature, cache_ttl_seconds, rate_limit_per_day, enabled, runner)
values
('agent_forecast_001', 'forecast', 'Forecast',
 'Deterministic recompute of the live tax reserve, payments, investing and BV forecast. No model call.',
 'anthropic', 'none', 0, 0, 0, 100, true, 'dedicated'),
('agent_accounts_001', 'accounts_sync', 'Accounts sync',
 'Deterministic pull of balances and lines from the linked banks, Wise and eToro. No model call.',
 'anthropic', 'none', 0, 0, 0, 100, true, 'dedicated'),
('agent_spend_001', 'spend', 'Spend agent',
 'Daily spend run: order mail, receipt matching, line reviews and stop lists. Reading a receipt uses the spend_reader agent.',
 'anthropic', 'none', 0, 0, 0, 100, true, 'dedicated'),
('agent_mbsync_001', 'moneybird_sync', 'Moneybird sync',
 'Deterministic read of Moneybird documents paired with cost lines and invoices. No model call.',
 'anthropic', 'none', 0, 0, 0, 100, true, 'dedicated')
on conflict (agent_id) do nothing;
