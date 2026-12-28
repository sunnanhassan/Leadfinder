-- Task 7: search jobs, the businesses they find, and which search found which business.
-- Everything is written by the server (service_role). Signed-in users can only read their own rows.
--
-- Status flow: queued -> searching -> enriching -> completed, or failed at any point.
-- 'enriching' means results are stored (and credits are about to settle); the enrichment worker
-- arrives in later tasks.

create table public.searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  keyword text not null check (length(btrim(keyword)) between 1 and 100),
  exact_category_key text references public.categories (key),
  location_id bigint not null references public.locations (id),
  depth integer not null check (depth in (100, 300, 500, 700)),
  status text not null default 'queued' check (status in ('queued', 'searching', 'enriching', 'completed', 'failed')),
  provider text,
  attempts integer not null default 0 check (attempts >= 0),
  credits_reserved integer not null default 0 check (credits_reserved >= 0),
  credits_charged integer check (credits_charged >= 0),
  results_count integer check (results_count >= 0),
  provider_cost_usd numeric(12, 6),
  error_code text,
  error_message text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

create index searches_user_created_idx on public.searches (user_id, created_at desc);
create index searches_active_idx on public.searches (status, updated_at) where status in ('queued', 'searching', 'enriching');

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- 'cid:<google cid>' or 'place:<place id>': one row per business per account.
  identity text not null,
  cid text,
  place_id text,
  name text not null,
  category text,
  additional_categories text[] not null default '{}',
  phone text,
  website text,
  domain text,
  address text,
  city text,
  region text,
  postal_code text,
  country_code text,
  latitude numeric(9, 6),
  longitude numeric(9, 6),
  rating numeric(3, 1),
  review_count integer,
  rating_distribution jsonb,
  is_claimed boolean,
  main_image text,
  total_photos integer,
  snippet text,
  work_hours jsonb,
  first_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint businesses_identity_unique unique (user_id, identity)
);

create index businesses_user_domain_idx on public.businesses (user_id, domain);

create table public.search_results (
  search_id uuid not null references public.searches (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  rank integer not null default 0,
  primary key (search_id, business_id)
);

create index search_results_business_idx on public.search_results (business_id);

alter table public.searches enable row level security;
alter table public.businesses enable row level security;
alter table public.search_results enable row level security;

create policy "searches_select_own" on public.searches for select to authenticated using (user_id = (select auth.uid()));
create policy "businesses_select_own" on public.businesses for select to authenticated using (user_id = (select auth.uid()));
create policy "search_results_select_own" on public.search_results for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.searches, public.businesses, public.search_results from anon, authenticated;
grant select on public.searches, public.businesses, public.search_results to authenticated;

-- Creates a queued search. Atomic per user: at most 3 searches may be active at once.
create function public.search_create(
  p_user uuid,
  p_keyword text,
  p_exact_category_key text,
  p_location_id bigint,
  p_depth integer,
  p_provider text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active integer;
  v_id uuid;
begin
  perform 1 from public.profiles p where p.id = p_user for update;
  if not found then
    raise exception 'unknown_user' using errcode = 'P0002';
  end if;

  if not exists (select 1 from public.locations l where l.id = p_location_id and l.kind = 'city') then
    raise exception 'unknown_location' using errcode = 'P0002';
  end if;

  select count(*) into v_active
  from public.searches s
  where s.user_id = p_user and s.status in ('queued', 'searching', 'enriching');
  if v_active >= 3 then
    raise exception 'too_many_active_searches' using errcode = 'P0001', detail = 'limit 3';
  end if;

  insert into public.searches (user_id, keyword, exact_category_key, location_id, depth, provider)
  values (p_user, btrim(p_keyword), p_exact_category_key, p_location_id, p_depth, p_provider)
  returning id into v_id;

  return v_id;
end;
$$;

-- Stores a search's businesses and moves it from 'searching' to 'enriching', all in one transaction.
-- Safe to call again: if the results are already stored it changes nothing and returns the stored count.
-- p_businesses is a JSON array using snake_case keys; every item needs a cid or a place_id.
create function public.search_store_results(p_search uuid, p_businesses jsonb, p_cost numeric)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_search public.searches%rowtype;
  v_count integer;
begin
  select * into v_search from public.searches s where s.id = p_search for update;
  if not found then
    raise exception 'unknown_search' using errcode = 'P0002';
  end if;

  if v_search.status in ('enriching', 'completed') then
    return coalesce(v_search.results_count, 0);
  end if;
  if v_search.status <> 'searching' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = v_search.status;
  end if;

  if p_businesses is null or jsonb_typeof(p_businesses) <> 'array' or jsonb_array_length(p_businesses) > 700 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  with items as (
    select distinct on (identity) *
    from (
      select
        coalesce('cid:' || x.cid, 'place:' || x.place_id) as identity,
        x.*
      from jsonb_to_recordset(p_businesses) as x (
        cid text, place_id text, name text, category text, additional_categories jsonb, phone text,
        website text, domain text, address text, city text, region text, postal_code text, country_code text,
        latitude numeric, longitude numeric, rating numeric, review_count integer, rating_distribution jsonb,
        is_claimed boolean, main_image text, total_photos integer, snippet text, work_hours jsonb, rank integer
      )
    ) raw
    order by identity, coalesce(rank, 2147483647)
  ),
  saved as (
    insert into public.businesses as b (
      user_id, identity, cid, place_id, name, category, additional_categories, phone, website, domain, address,
      city, region, postal_code, country_code, latitude, longitude, rating, review_count, rating_distribution,
      is_claimed, main_image, total_photos, snippet, work_hours
    )
    select
      v_search.user_id, i.identity, i.cid, i.place_id, i.name, i.category,
      coalesce(array(select jsonb_array_elements_text(i.additional_categories)), '{}'::text[]),
      i.phone, i.website, i.domain, i.address, i.city, i.region, i.postal_code, i.country_code,
      i.latitude, i.longitude, i.rating, i.review_count, i.rating_distribution,
      i.is_claimed, i.main_image, i.total_photos, i.snippet, i.work_hours
    from items i
    where i.identity is not null and i.name is not null
    on conflict (user_id, identity) do update set
      name = excluded.name, category = excluded.category, additional_categories = excluded.additional_categories,
      phone = excluded.phone, website = excluded.website, domain = excluded.domain, address = excluded.address,
      city = excluded.city, region = excluded.region, postal_code = excluded.postal_code,
      country_code = excluded.country_code, latitude = excluded.latitude, longitude = excluded.longitude,
      rating = excluded.rating, review_count = excluded.review_count, rating_distribution = excluded.rating_distribution,
      is_claimed = excluded.is_claimed, main_image = excluded.main_image, total_photos = excluded.total_photos,
      snippet = excluded.snippet, work_hours = excluded.work_hours, updated_at = now()
    returning b.id, b.identity
  )
  insert into public.search_results (search_id, business_id, user_id, rank)
  select p_search, s.id, v_search.user_id, coalesce(i.rank, 0)
  from saved s
  join items i on i.identity = s.identity
  on conflict do nothing;

  select count(*) into v_count from public.search_results r where r.search_id = p_search;

  update public.searches
  set status = 'enriching', results_count = v_count, provider_cost_usd = p_cost, updated_at = now()
  where id = p_search;

  return v_count;
end;
$$;

revoke all on function public.search_create(uuid, text, text, bigint, integer, text) from public, anon, authenticated;
revoke all on function public.search_store_results(uuid, jsonb, numeric) from public, anon, authenticated;
grant execute on function public.search_create(uuid, text, text, bigint, integer, text) to service_role;
grant execute on function public.search_store_results(uuid, jsonb, numeric) to service_role;
