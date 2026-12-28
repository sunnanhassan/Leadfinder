-- Rollback for 20261228130000_locations_and_categories.sql
drop function if exists public.search_categories(text, integer);
drop function if exists public.search_locations(text, text, text[], integer);
drop function if exists public.escape_like(text);
drop table if exists public.categories;
drop table if exists public.locations;
