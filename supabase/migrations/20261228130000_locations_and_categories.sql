-- Task 5: reference data for the search form: locations (US and Canada) and business categories.
-- Locations are loaded from supabase/seeds/locations.sql (GeoNames, CC BY 4.0).
-- Both tables are read-only reference data: signed-in users may read, nobody but the server writes.

create table public.locations (
  id bigint primary key,
  kind text not null check (kind in ('country', 'region', 'city')),
  name text not null,
  ascii_name text not null,
  country_code text not null check (country_code in ('US', 'CA')),
  region_code text,
  region_name text,
  parent_id bigint references public.locations (id),
  population integer not null default 0,
  latitude numeric(9, 6),
  longitude numeric(9, 6),
  -- DataForSEO location_code, filled in when the provider adapter is added (Task 6).
  provider_code integer unique,
  -- Lowercase words used for matching: name, ascii name, region name and code, country code.
  search_text text not null,
  constraint locations_parent_rule check ((kind = 'country' and parent_id is null) or (kind <> 'country' and parent_id is not null))
);

create index locations_parent_idx on public.locations (parent_id);
create index locations_country_kind_idx on public.locations (country_code, kind);

alter table public.locations enable row level security;
create policy "locations_select_signed_in" on public.locations for select to authenticated using (true);
revoke all on public.locations from anon, authenticated;
grant select on public.locations to authenticated;

create table public.categories (
  key text primary key check (key ~ '^[a-z0-9_]+$'),
  display_name text not null unique
);

alter table public.categories enable row level security;
create policy "categories_select_signed_in" on public.categories for select to authenticated using (true);
revoke all on public.categories from anon, authenticated;
grant select on public.categories to authenticated;

-- Escapes LIKE wildcards so user input is always matched literally.
create function public.escape_like(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select replace(replace(replace(p_text, '\', '\\'), '%', '\%'), '_', '\_');
$$;

-- Fuzzy location lookup. Every word typed must appear somewhere in the name, region or country
-- ("austin texas", "austin tx", "new york ny"). Exact city-name matches rank first, then names that
-- start with the first word, then bigger cities. SECURITY INVOKER: RLS applies.
create function public.search_locations(
  p_query text,
  p_country text default null,
  p_kinds text[] default array['city'],
  p_limit integer default 8
)
returns table (
  id bigint,
  kind text,
  name text,
  region_code text,
  region_name text,
  country_code text,
  full_name text,
  population integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select (array_remove(regexp_split_to_array(lower(btrim(coalesce(p_query, ''))), '[\s,]+'), ''))[1:6] as tokens
  )
  select
    l.id, l.kind, l.name, l.region_code, l.region_name, l.country_code,
    case l.kind
      when 'country' then l.name
      when 'region' then l.name || ', ' || l.country_code
      else l.name || ', ' || l.region_name || ', ' || l.country_code
    end as full_name,
    l.population
  from public.locations l
  cross join q
  where coalesce(cardinality(q.tokens), 0) > 0
    and l.kind = any (p_kinds)
    and (p_country is null or l.country_code = upper(p_country))
    and not exists (
      select 1
      from unnest(q.tokens) as t (token)
      where l.search_text not like '%' || public.escape_like(t.token) || '%'
    )
  order by
    (lower(l.ascii_name) = any (
      select array_to_string(q.tokens[1:n], ' ') from generate_series(1, cardinality(q.tokens)) as n
    )) desc,
    (lower(l.ascii_name) like public.escape_like(q.tokens[1]) || '%') desc,
    l.population desc,
    l.name
  limit least(greatest(coalesce(p_limit, 8), 1), 25);
$$;

-- Category lookup: exact name first, then names that start with the text, then names that contain it.
create function public.search_categories(p_query text, p_limit integer default 8)
returns table (category_key text, display_name text)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (select lower(btrim(coalesce(p_query, ''))) as text)
  select c.key, c.display_name
  from public.categories c
  cross join q
  where length(q.text) >= 2
    and (
      lower(c.display_name) like '%' || public.escape_like(q.text) || '%'
      or c.key like '%' || public.escape_like(replace(q.text, ' ', '_')) || '%'
    )
  order by
    (lower(c.display_name) = q.text) desc,
    (lower(c.display_name) like public.escape_like(q.text) || '%') desc,
    c.display_name
  limit least(greatest(coalesce(p_limit, 8), 1), 25);
$$;

revoke all on function public.escape_like(text) from public, anon;
revoke all on function public.search_locations(text, text, text[], integer) from public, anon;
revoke all on function public.search_categories(text, integer) from public, anon;
grant execute on function public.escape_like(text) to authenticated, service_role;
grant execute on function public.search_locations(text, text, text[], integer) to authenticated, service_role;
grant execute on function public.search_categories(text, integer) to authenticated, service_role;

-- Curated starter list of local business categories (keys are stable; names are sentence case).
insert into public.categories (key, display_name)
select
  k,
  case k
    when 'hvac_contractor' then 'HVAC contractor'
    when 'rv_dealer' then 'RV dealer'
    when 'it_services' then 'IT services'
    else upper(left(replace(k, '_', ' '), 1)) || substr(replace(k, '_', ' '), 2)
  end
from unnest(array[
  -- Home services
  'plumber', 'electrician', 'hvac_contractor', 'roofing_contractor', 'general_contractor', 'landscaper',
  'lawn_care_service', 'tree_service', 'pest_control_service', 'garage_door_service', 'pool_cleaning_service',
  'pool_contractor', 'water_damage_restoration_service', 'septic_system_service', 'appliance_repair_service',
  'fence_contractor', 'painter', 'house_cleaning_service', 'carpet_cleaning_service', 'handyman',
  'pressure_washing_service', 'home_inspector', 'window_installer', 'flooring_contractor', 'concrete_contractor',
  'masonry_contractor', 'siding_contractor', 'gutter_service', 'insulation_contractor', 'solar_energy_contractor',
  'locksmith', 'moving_company', 'junk_removal_service', 'interior_designer', 'kitchen_remodeler',
  'bathroom_remodeler', 'drywall_contractor', 'paving_contractor', 'chimney_sweep', 'well_drilling_contractor',
  'security_system_installer', 'water_softener_service', 'foundation_repair_service', 'deck_builder',
  'cabinet_maker', 'tile_contractor', 'home_builder', 'landscape_designer', 'irrigation_service',
  -- Health and medical
  'dentist', 'orthodontist', 'chiropractor', 'physical_therapist', 'optometrist', 'dermatologist', 'veterinarian',
  'medical_spa', 'massage_therapist', 'acupuncturist', 'psychologist', 'pediatrician', 'family_practice_physician',
  'urgent_care_center', 'pharmacy', 'podiatrist', 'plastic_surgeon', 'oral_surgeon', 'periodontist',
  'cosmetic_dentist', 'counselor', 'nutritionist', 'weight_loss_service', 'dental_clinic',
  -- Professional services
  'lawyer', 'personal_injury_attorney', 'divorce_lawyer', 'criminal_justice_attorney', 'estate_planning_attorney',
  'immigration_attorney', 'accountant', 'tax_preparation_service', 'insurance_agency', 'real_estate_agency',
  'real_estate_agent', 'mortgage_broker', 'financial_planner', 'notary_public', 'website_designer',
  'marketing_agency', 'architect', 'photographer', 'videographer', 'wedding_planner', 'event_planner',
  'printing_service', 'advertising_agency', 'it_services', 'bookkeeping_service', 'property_management_company',
  'staffing_agency', 'consultant',
  -- Auto
  'auto_repair_shop', 'car_dealer', 'used_car_dealer', 'auto_body_shop', 'tire_shop', 'car_wash',
  'auto_detailing_service', 'towing_service', 'oil_change_station', 'auto_glass_shop', 'motorcycle_dealer',
  'rv_dealer', 'car_rental_agency', 'auto_parts_store', 'transmission_shop',
  -- Food and drink
  'restaurant', 'pizza_restaurant', 'cafe', 'bakery', 'bar', 'coffee_shop', 'catering_service', 'food_truck',
  'ice_cream_shop', 'fast_food_restaurant', 'mexican_restaurant', 'italian_restaurant', 'chinese_restaurant',
  'sushi_restaurant', 'barbecue_restaurant', 'brewery', 'winery',
  -- Beauty and fitness
  'hair_salon', 'barber_shop', 'nail_salon', 'day_spa', 'beauty_salon', 'tattoo_shop', 'gym', 'yoga_studio',
  'pilates_studio', 'martial_arts_school', 'personal_trainer', 'dance_school', 'tanning_salon', 'waxing_salon',
  -- Retail and local services
  'florist', 'jewelry_store', 'furniture_store', 'clothing_store', 'pet_store', 'pet_groomer', 'dog_trainer',
  'pet_boarding_service', 'hardware_store', 'grocery_store', 'daycare_center', 'preschool', 'tutoring_service',
  'driving_school', 'music_school', 'church', 'funeral_home', 'self_storage_facility', 'hotel',
  'bed_and_breakfast', 'travel_agency', 'limousine_service', 'taxi_service', 'computer_repair_service',
  'cell_phone_repair_service', 'dry_cleaner', 'laundromat', 'tailor', 'shoe_repair_shop', 'bike_shop',
  'sporting_goods_store', 'mattress_store', 'appliance_store', 'electronics_store'
]) as k
on conflict (key) do nothing;
