-- Task 4: credit reserve / settle (charge + refund) and free-credit expiry.
--
-- Model (see .kiro/steering/credits-and-billing.md):
--   * credit_ledger is append-only. Balance = sum of all entries.
--   * reserve  (-R)  holds credits before a job runs.
--   * settle   releases the hold with a 'refund' (+R) and records the real use as a 'charge' (-used),
--              in one transaction. used = 0 is a full refund. Net effect: -used.
--   * expire   (-remaining) forfeits the UNSPENT part of an expired free grant. Spending is applied
--              first-expiring-first, and only entries created before the expiry count, so spending
--              after a lot expired never revives it.
-- Every write has an idempotency key, and every function locks the user's profile row first so
-- parallel calls for one user are serialised: the balance cannot go below zero.

-- A grant that is already expired when created would never be forfeited.
alter table public.credit_ledger
  add constraint credit_ledger_expiry_after_creation check (expires_at is null or expires_at > created_at);

-- Balance is now a plain sum: expiry is written to the ledger by credit_expire_due().
create or replace function public.credit_balance(p_user uuid default auth.uid())
returns integer
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(l.amount), 0)::integer
  from public.credit_ledger l
  where l.user_id = p_user;
$$;

-- Forfeits the unspent part of every expired grant. Idempotent and deterministic.
-- Callable by the user for themselves, or by service_role for anyone.
create function public.credit_expire_due(p_user uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lot record;
  v_total integer;
  v_later integer;
  v_rem integer;
  v_forfeited integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' and p_user is distinct from auth.uid() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform 1 from public.profiles p where p.id = p_user for update;
  if not found then
    return 0;
  end if;

  for v_lot in
    select l.id, l.amount, l.expires_at
    from public.credit_ledger l
    where l.user_id = p_user
      and l.entry_type = 'grant'
      and l.expires_at is not null
      and l.expires_at <= now()
      and not exists (
        select 1 from public.credit_ledger e
        where e.user_id = p_user and e.idempotency_key = 'expire:' || l.id::text
      )
    order by l.expires_at, l.id
  loop
    -- Balance at the moment this lot expired.
    select coalesce(sum(l.amount), 0) into v_total
    from public.credit_ledger l
    where l.user_id = p_user and l.created_at <= v_lot.expires_at;

    -- Grants that outlive this lot (spent last, so they hold the balance up first).
    select coalesce(sum(l.amount), 0) into v_later
    from public.credit_ledger l
    where l.user_id = p_user
      and l.entry_type = 'grant'
      and l.created_at <= v_lot.expires_at
      and (l.expires_at is null or l.expires_at > v_lot.expires_at);

    v_rem := least(v_lot.amount, greatest(v_total - v_later, 0));
    if v_rem > 0 then
      insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key, reference, created_at)
      values (p_user, 'expire', -v_rem, 'expire:' || v_lot.id::text, 'free credits expired', v_lot.expires_at);
      v_forfeited := v_forfeited + v_rem;
    end if;
  end loop;

  return v_forfeited;
end;
$$;

-- Balance after applying any due expiry. This is what the app shows and checks.
create function public.credit_balance_fresh(p_user uuid default auth.uid())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.credit_expire_due(p_user);
  return (
    select coalesce(sum(l.amount), 0)::integer
    from public.credit_ledger l
    where l.user_id = p_user
  );
end;
$$;

-- Holds credits before a job. Returns the number of credits held.
-- p_allow_partial: when 0 < balance < p_amount, hold the whole balance instead of failing.
-- Raises 'insufficient_credits' (P0001) with DETAIL "required X, available Y" otherwise.
create function public.credit_reserve(
  p_user uuid,
  p_amount integer,
  p_key text,
  p_reference text default null,
  p_allow_partial boolean default false
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_held integer;
  v_type public.credit_entry_type;
  v_balance integer;
begin
  if p_amount is null or p_amount <= 0 or p_key is null or length(p_key) = 0 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  perform 1 from public.profiles p where p.id = p_user for update;
  if not found then
    raise exception 'unknown_user' using errcode = 'P0002';
  end if;

  -- Replay: the same key returns the original hold and writes nothing.
  select l.entry_type, -l.amount into v_type, v_held
  from public.credit_ledger l
  where l.user_id = p_user and l.idempotency_key = p_key;
  if found then
    if v_type <> 'reserve' then
      raise exception 'idempotency_key_conflict' using errcode = '23505';
    end if;
    return v_held;
  end if;

  perform public.credit_expire_due(p_user);

  select coalesce(sum(l.amount), 0)::integer into v_balance
  from public.credit_ledger l
  where l.user_id = p_user;

  if v_balance >= p_amount then
    v_held := p_amount;
  elsif p_allow_partial and v_balance > 0 then
    v_held := v_balance;
  else
    raise exception 'insufficient_credits'
      using errcode = 'P0001', detail = format('required %s, available %s', p_amount, v_balance);
  end if;

  insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key, reference)
  values (p_user, 'reserve', -v_held, p_key, p_reference);

  return v_held;
end;
$$;

-- Settles a hold: releases it in full and charges p_used. Returns the credits charged.
-- p_key identifies this settlement; replaying it returns the original charge and writes nothing.
-- Use p_used = 0 for a failed job (full refund).
create function public.credit_settle(
  p_user uuid,
  p_reserve_key text,
  p_used integer,
  p_key text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_held integer;
begin
  if p_used is null or p_used < 0 or p_key is null or length(p_key) = 0 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  perform 1 from public.profiles p where p.id = p_user for update;
  if not found then
    raise exception 'unknown_user' using errcode = 'P0002';
  end if;

  select -l.amount into v_held
  from public.credit_ledger l
  where l.user_id = p_user and l.idempotency_key = p_reserve_key and l.entry_type = 'reserve';
  if not found then
    raise exception 'reservation_not_found' using errcode = 'P0002';
  end if;

  -- Replay.
  if exists (
    select 1 from public.credit_ledger l
    where l.user_id = p_user and l.idempotency_key = p_key || ':release'
  ) then
    return coalesce((
      select -l.amount from public.credit_ledger l
      where l.user_id = p_user and l.idempotency_key = p_key || ':charge'
    ), 0);
  end if;

  if p_used > v_held then
    raise exception 'used_exceeds_reserved' using errcode = '22023',
      detail = format('used %s, reserved %s', p_used, v_held);
  end if;

  insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key, reference)
  values (p_user, 'refund', v_held, p_key || ':release', 'release of ' || p_reserve_key);

  if p_used > 0 then
    insert into public.credit_ledger (user_id, entry_type, amount, idempotency_key, reference)
    values (p_user, 'charge', -p_used, p_key || ':charge', 'charge for ' || p_reserve_key);
  end if;

  return p_used;
end;
$$;

-- Privileges: reserve and settle are server-only. Expiry and fresh balance are safe for users
-- (the function itself only lets a user act on their own id).
revoke all on function public.credit_expire_due(uuid) from public, anon, authenticated;
revoke all on function public.credit_balance_fresh(uuid) from public, anon, authenticated;
revoke all on function public.credit_reserve(uuid, integer, text, text, boolean) from public, anon, authenticated;
revoke all on function public.credit_settle(uuid, text, integer, text) from public, anon, authenticated;

grant execute on function public.credit_expire_due(uuid) to authenticated, service_role;
grant execute on function public.credit_balance_fresh(uuid) to authenticated, service_role;
grant execute on function public.credit_reserve(uuid, integer, text, text, boolean) to service_role;
grant execute on function public.credit_settle(uuid, text, integer, text) to service_role;
