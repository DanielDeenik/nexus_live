-- Shop rules for the Notion Category (group). Some groups follow the shop rather than the
-- Nexus category: Marktplaats fees are advertising while other online shopping is not.
--   * app_config notion.shop_groups: [{"match": "<regex on shop, payee or description>", "group": "<Notion Category>",
--     "direction": "out" or "in" (optional: only money out or only money in)}], first match wins. Personal, loaded with SQL, not in this file.
--   * A new bank line gets its group from the first matching rule.
--   * nx_apply_shop_groups sets the group on lines that have none yet; a group set in
--     Notion is never touched.

create or replace function public.nx_shop_group(p_merchant text, p_payee text, p_description text, p_amount numeric)
returns text
language sql stable set search_path = ''
as $$
  select r ->> 'group'
  from jsonb_array_elements(coalesce((select value::jsonb from public.app_config where key = 'notion.shop_groups'), '[]'::jsonb))
       with ordinality as x(r, n)
  where concat_ws(' ', p_merchant, p_payee, p_description) ~* (r ->> 'match')
    and (r ->> 'direction' is null or (r ->> 'direction' = 'out' and p_amount < 0) or (r ->> 'direction' = 'in' and p_amount > 0))
  order by n limit 1
$$;

create or replace function public.nx_transactions_shop_group()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.category_group is null then
    begin
      new.category_group := public.nx_shop_group(new.merchant, new.payee, new.description, new.amount);
    exception when others then
      -- A bad rule never stops a bank line from coming in; the line keeps the group of its category.
      raise warning 'notion.shop_groups: %', sqlerrm;
    end;
  end if;
  return new;
end $$;

drop trigger if exists nx_transactions_shop_group on public.nx_transactions;
create trigger nx_transactions_shop_group before insert on public.nx_transactions
  for each row execute function public.nx_transactions_shop_group();

create or replace function public.nx_apply_shop_groups(p_user uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  update public.nx_transactions t
     set category_group = g.grp
    from (select id, public.nx_shop_group(merchant, payee, description, amount) grp
            from public.nx_transactions where user_id = p_user and category_group is null) g
   where t.id = g.id and g.grp is not null;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.nx_apply_shop_groups(uuid) from public, anon, authenticated;

comment on function public.nx_shop_group(text, text, text, numeric) is 'The Notion Category a shop rule in app_config notion.shop_groups gives a bank line, or null';
