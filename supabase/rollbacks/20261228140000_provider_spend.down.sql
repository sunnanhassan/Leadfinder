-- Rollback for 20261228140000_provider_spend.sql
drop function if exists public.provider_spend_today(text);
drop function if exists public.provider_budget_adjust(text, numeric);
drop function if exists public.provider_budget_try_spend(text, numeric, numeric);
drop table if exists public.provider_spend;
