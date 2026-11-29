-- Forecast plan: the forecast engine models every month from the calendar (working days on the
-- client calendar times the hours per day, at the latest invoice's rate) and replaces it with the
-- invoice once a month is billed. Where the model is wrong for a month, the owner sets the days or
-- the hours for that month on the Forecast page; that figure then drives the plan, the tax reserve
-- and next year's estimate. Deleting the row puts the month back on the model.
create table if not exists public.nx_forecast_overrides (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  days numeric check (days between 0 and 31),
  hours numeric check (hours between 0 and 744),
  note text check (length(note) <= 500),
  updated_at timestamptz not null default now(),
  primary key (user_id, month),
  check (days is not null or hours is not null)
);
comment on table public.nx_forecast_overrides is
  'The owner''s own days or hours for a month the calendar model gets wrong. Hours win over days. An invoice for the month wins over both.';
alter table public.nx_forecast_overrides enable row level security;
drop policy if exists nx_forecast_overrides_own on public.nx_forecast_overrides;
create policy nx_forecast_overrides_own on public.nx_forecast_overrides for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.nx_forecast_overrides from anon;

insert into public.app_config (key, value, description) values
  ('forecast.plan_next_year_months', '6', 'Months of next year the monthly forecast plan shows')
on conflict (key) do nothing;
