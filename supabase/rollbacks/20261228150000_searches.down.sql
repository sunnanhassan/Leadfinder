-- Rollback for 20261228150000_searches.sql
drop function if exists public.search_store_results(uuid, jsonb, numeric);
drop function if exists public.search_create(uuid, text, text, bigint, integer, text);
drop table if exists public.search_results;
drop table if exists public.businesses;
drop table if exists public.searches;
