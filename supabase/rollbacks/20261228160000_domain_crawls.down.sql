-- Rollback for 20261228160000_domain_crawls.sql
drop function if exists public.crawl_store(text, uuid, text, jsonb, jsonb, integer);
drop function if exists public.crawl_claim(text, integer);
drop table if exists public.domain_crawls;
