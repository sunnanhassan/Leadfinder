-- Rollback for 20261228120000_credit_functions.sql
drop function if exists public.credit_settle(uuid, text, integer, text);
drop function if exists public.credit_reserve(uuid, integer, text, text, boolean);
drop function if exists public.credit_balance_fresh(uuid);
drop function if exists public.credit_expire_due(uuid);

alter table public.credit_ledger drop constraint if exists credit_ledger_expiry_after_creation;

-- Restore the Task 3 balance definition (excludes expired entries).
create or replace function public.credit_balance(p_user uuid default auth.uid())
returns integer
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(l.amount), 0)::integer
  from public.credit_ledger l
  where l.user_id = p_user
    and (l.expires_at is null or l.expires_at > now());
$$;
