-- Task 7: global domain-keyed crawl cache with a single-flight lease.
-- One row per domain. Server-only: RLS is on with no policies, anon and authenticated have no
-- access, and only service_role may call the functions. The claim is one atomic upsert, so
-- concurrent callers get exactly one lease.

create table public.domain_crawls (
  domain text primary key check (domain = lower(domain) and domain ~ '^[a-z0-9.-]+$'),
  status text not null check (status in ('crawling', 'ok', 'blocked', 'error')),
  pages jsonb not null default '[]',
  failures jsonb not null default '[]',
  fetched_at timestamptz,
  expires_at timestamptz,
  lease_until timestamptz,
  lease_token uuid
);

alter table public.domain_crawls enable row level security;
revoke all on public.domain_crawls from anon, authenticated;

-- Claims a crawl lease. Returns the lease token, or null when a fresh entry or an active lease exists.
create function public.crawl_claim(p_domain text, p_lease_seconds integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token uuid;
begin
  if p_domain is null or length(p_domain) = 0 or p_lease_seconds is null or p_lease_seconds <= 0 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  insert into public.domain_crawls as d (domain, status, lease_until, lease_token)
  values (p_domain, 'crawling', now() + make_interval(secs => p_lease_seconds), gen_random_uuid())
  on conflict (domain) do update
    set status = 'crawling',
        lease_until = excluded.lease_until,
        lease_token = excluded.lease_token
    where (d.expires_at is null or d.expires_at <= now())
      and (d.lease_until is null or d.lease_until <= now())
  returning d.lease_token into v_token;

  return v_token;
end;
$$;

-- Stores a crawl result and releases the lease. Returns false when the token does not match
-- (wrong token, expired and reclaimed lease, or a repeated call), leaving stored data unchanged.
create function public.crawl_store(
  p_domain text,
  p_token uuid,
  p_status text,
  p_pages jsonb,
  p_failures jsonb,
  p_ttl_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  if p_domain is null or p_token is null or p_status not in ('ok', 'blocked', 'error')
     or p_ttl_seconds is null or p_ttl_seconds <= 0 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  update public.domain_crawls d
  set status = p_status,
      pages = coalesce(p_pages, '[]'::jsonb),
      failures = coalesce(p_failures, '[]'::jsonb),
      fetched_at = now(),
      expires_at = now() + make_interval(secs => p_ttl_seconds),
      lease_until = null,
      lease_token = null
  where d.domain = p_domain and d.lease_token = p_token;

  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;

revoke all on function public.crawl_claim(text, integer) from public, anon, authenticated;
revoke all on function public.crawl_store(text, uuid, text, jsonb, jsonb, integer) from public, anon, authenticated;
grant execute on function public.crawl_claim(text, integer) to service_role;
grant execute on function public.crawl_store(text, uuid, text, jsonb, jsonb, integer) to service_role;
