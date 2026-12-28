-- Task 6: daily spend cap for the paid Maps data provider.
-- One row per UTC day and provider. Server-only: RLS is on with no policies, and only service_role
-- may call the functions. The cap check and the increment are one atomic statement, so parallel
-- searches can never push the day's total above the cap.

create table public.provider_spend (
  day date not null,
  provider text not null check (length(provider) > 0),
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  calls integer not null default 0 check (calls >= 0),
  primary key (day, provider)
);

alter table public.provider_spend enable row level security;
revoke all on public.provider_spend from anon, authenticated;

-- Reserves p_amount against today's cap. Returns false (and writes nothing) when it would exceed p_cap.
create function public.provider_budget_try_spend(p_provider text, p_amount numeric, p_cap numeric)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_ok boolean;
begin
  if p_provider is null or length(p_provider) = 0 or p_amount is null or p_amount < 0 or p_cap is null or p_cap <= 0 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_amount > p_cap then
    return false;
  end if;

  insert into public.provider_spend as s (day, provider, cost_usd, calls)
  values (v_day, p_provider, p_amount, 1)
  on conflict (day, provider) do update
    set cost_usd = s.cost_usd + excluded.cost_usd,
        calls = s.calls + 1
    where s.cost_usd + excluded.cost_usd <= p_cap
  returning true into v_ok;

  return coalesce(v_ok, false);
end;
$$;

-- Corrects today's total after the real cost is known (negative delta refunds a failed call).
create function public.provider_budget_adjust(p_provider text, p_delta numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_provider is null or length(p_provider) = 0 or p_delta is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.provider_spend s
  set cost_usd = greatest(0, s.cost_usd + p_delta)
  where s.day = (now() at time zone 'utc')::date and s.provider = p_provider;
end;
$$;

create function public.provider_spend_today(p_provider text)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select s.cost_usd from public.provider_spend s
    where s.day = (now() at time zone 'utc')::date and s.provider = p_provider
  ), 0);
$$;

revoke all on function public.provider_budget_try_spend(text, numeric, numeric) from public, anon, authenticated;
revoke all on function public.provider_budget_adjust(text, numeric) from public, anon, authenticated;
revoke all on function public.provider_spend_today(text) from public, anon, authenticated;
grant execute on function public.provider_budget_try_spend(text, numeric, numeric) to service_role;
grant execute on function public.provider_budget_adjust(text, numeric) to service_role;
grant execute on function public.provider_spend_today(text) to service_role;
