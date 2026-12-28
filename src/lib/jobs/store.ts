import type { SupabaseClient } from '@supabase/supabase-js';
import type { Business } from '../providers/types';
import { InvalidSearchError, SEARCH_COLUMNS, TooManyActiveSearchesError, type SearchStatus, type SearchSummary } from './types';

/** Database access for search jobs. Takes a service-role client (server only). */

export interface SearchJob extends SearchSummary {
  user_id: string;
  attempts: number;
  location: { id: number; name: string; region_name: string; country_code: 'US' | 'CA'; latitude: number | null; longitude: number | null; provider_code: number | null };
  category: { display_name: string } | null;
}

const JOB_SELECT = `${SEARCH_COLUMNS}, user_id, attempts, location:locations(id, name, region_name, country_code, latitude, longitude, provider_code), category:categories(display_name)`;

export async function createSearch(
  client: SupabaseClient,
  input: { userId: string; keyword: string; exactCategoryKey: string | null; locationId: number; depth: number; provider: string }
): Promise<string> {
  const { data, error } = await client.rpc('search_create', {
    p_user: input.userId,
    p_keyword: input.keyword,
    p_exact_category_key: input.exactCategoryKey,
    p_location_id: input.locationId,
    p_depth: input.depth,
    p_provider: input.provider,
  });
  if (error) {
    if (error.message === 'too_many_active_searches') throw new TooManyActiveSearchesError();
    if (error.message === 'unknown_location') throw new InvalidSearchError('unknown_location');
    throw new Error(`search_create failed: ${error.message}`);
  }
  if (typeof data !== 'string') throw new Error('search_create returned an unexpected value');
  return data;
}

export async function getCategoryName(client: SupabaseClient, key: string): Promise<string | null> {
  const { data, error } = await client.from('categories').select('display_name').eq('key', key).maybeSingle();
  if (error) throw new Error(`category lookup failed: ${error.message}`);
  return data?.display_name ?? null;
}

export async function loadSearch(client: SupabaseClient, id: string): Promise<SearchJob | null> {
  const { data, error } = await client.from('searches').select(JOB_SELECT).eq('id', id).maybeSingle();
  if (error) throw new Error(`search load failed: ${error.message}`);
  return (data as unknown as SearchJob) ?? null;
}

async function update(client: SupabaseClient, id: string, values: Record<string, unknown>, onlyFrom: SearchStatus[]): Promise<boolean> {
  const { data, error } = await client
    .from('searches')
    .update({ ...values, updated_at: new Date().toISOString() })
    .eq('id', id)
    .in('status', onlyFrom)
    .select('id');
  if (error) throw new Error(`search update failed: ${error.message}`);
  return (data?.length ?? 0) > 0;
}

export const setReserved = (client: SupabaseClient, id: string, credits: number) => update(client, id, { credits_reserved: credits }, ['queued']);

export async function discardSearch(client: SupabaseClient, id: string): Promise<void> {
  const { error } = await client.from('searches').delete().eq('id', id).eq('status', 'queued');
  if (error) throw new Error(`search discard failed: ${error.message}`);
}

export const markSearching = (client: SupabaseClient, id: string, attempt: number) =>
  update(client, id, { status: 'searching', attempts: attempt, started_at: new Date().toISOString() }, ['queued', 'searching']);

export const finishSearch = (client: SupabaseClient, id: string, charged: number) =>
  update(client, id, { status: 'completed', credits_charged: charged, completed_at: new Date().toISOString() }, ['enriching']);

export const failSearch = (client: SupabaseClient, id: string, code: string, message: string) =>
  update(client, id, { status: 'failed', credits_charged: 0, error_code: code, error_message: message.slice(0, 200), completed_at: new Date().toISOString() }, [
    'queued',
    'searching',
    'enriching',
  ]);

/** Maps our Business shape to the snake_case JSON that search_store_results expects. */
export function toStoredBusiness(business: Business, rank: number) {
  return {
    cid: business.cid,
    place_id: business.placeId,
    name: business.name,
    category: business.category,
    additional_categories: business.additionalCategories,
    phone: business.phone,
    website: business.website,
    domain: business.domain,
    address: business.address,
    city: business.city,
    region: business.region,
    postal_code: business.postalCode,
    country_code: business.countryCode,
    latitude: business.latitude,
    longitude: business.longitude,
    rating: business.rating,
    review_count: business.reviewCount,
    rating_distribution: business.ratingDistribution,
    is_claimed: business.isClaimed,
    main_image: business.mainImage,
    total_photos: business.totalPhotos,
    snippet: business.snippet,
    work_hours: business.workHours,
    rank: business.rank ?? rank,
  };
}

export async function storeResults(client: SupabaseClient, id: string, businesses: Business[], costUsd: number | null): Promise<number> {
  const { data, error } = await client.rpc('search_store_results', {
    p_search: id,
    p_businesses: businesses.map((b, i) => toStoredBusiness(b, i + 1)),
    p_cost: costUsd,
  });
  if (error) throw new Error(`search_store_results failed: ${error.message}`);
  if (typeof data !== 'number') throw new Error('search_store_results returned an unexpected value');
  return data;
}
