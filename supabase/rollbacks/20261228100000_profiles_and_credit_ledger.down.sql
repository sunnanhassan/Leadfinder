-- Rollback for 20261228100000_profiles_and_credit_ledger.sql
drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_user();
drop function if exists public.credit_balance(uuid);
drop table if exists public.credit_ledger;
drop type if exists public.credit_entry_type;
drop table if exists public.profiles;