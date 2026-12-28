-- Task 3: profiles and the append-only credit ledger, with RLS on every table.
-- Credit reserve/charge/refund functions arrive in Task 4. This migration only creates the tables,
-- the signup grant, and a read-only balance function.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  display_name text,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Users may only change their display name; everything else is managed by the server.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

create type public.credit_entry_type as enum ('grant', 'reserve', 'charge', 'refund', 'expire', 'adjust');

-- Append-only. Positive amount adds credits, negative removes them.
-- Only the server (service_role / SECURITY DEFINER functions) writes; users can read their own rows.
create table public.credit_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  entry_type public.credit_entry_type not null,
  amount integer not null check (amount <> 0),
  idempotency_key text not null,
  reference text,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  constraint credit_ledger_grant_positive check (entry_type <> 'grant' or amount > 0),
  constraint credit_ledger_idempotency unique (user_id, idempotency_key)
);

create index credit_ledger_user_created_idx on public.credit_ledger (user_id, created_at desc);

alter table public.credit_ledger enable row level security;

create policy "credit_ledger_select_own" on public.credit_ledger
  for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.credit_ledger from anon, authenticated;
grant select on public.credit_ledger to authenticated;

-- Spendable balance: sum of non-expired entries. SECURITY INVOKER, so RLS limits it to the caller's rows.
create function public.credit_balance(p_user uuid default auth.uid())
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

revoke all on function public.credit_balance(uuid) from public, anon;
grant execute on function public.credit_balance(uuid) to authenticated;

-- On signup: create the profile and grant the free credits (100, expiring after 28 days).
-- The fixed idempotency key makes a replayed trigger a no-op.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name')
  )
  on conflict (id) do nothing;

  insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key, reference, expires_at)
  values (new.id, 'grant', 100, 'signup-grant', 'free plan signup grant', now() + interval '28 days')
  on conflict (user_id, idempotency_key) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();