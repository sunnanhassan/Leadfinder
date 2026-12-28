import { z } from 'zod';

/** Maximum provider results per search. Campaigns always use 100. */
export const SEARCH_DEPTHS = [100, 300, 500, 700] as const;
export type SearchDepth = (typeof SEARCH_DEPTHS)[number];

/** A place to search, as stored in our `locations` table. */
export interface ProviderLocation {
  /** Our own location id (GeoNames id). */
  id: number;
  name: string;
  regionName: string;
  countryCode: 'US' | 'CA';
  /** Provider's own location code, when we have mapped it. Preferred over the name. */
  providerCode?: number | null;
  latitude?: number | null;
  longitude?: number | null;
}

export interface ProviderSearchInput {
  keyword: string;
  location: ProviderLocation;
  depth: SearchDepth;
}

export const providerSearchInputSchema = z.object({
  keyword: z.string().trim().min(1).max(100),
  location: z.object({
    id: z.number().int().positive(),
    name: z.string().min(1).max(200),
    regionName: z.string().min(1).max(200),
    countryCode: z.enum(['US', 'CA']),
    providerCode: z.number().int().positive().nullish(),
    latitude: z.number().min(-90).max(90).nullish(),
    longitude: z.number().min(-180).max(180).nullish(),
  }),
  depth: z.union([z.literal(100), z.literal(300), z.literal(500), z.literal(700)]),
});

/** One business as returned by any provider, in our own shape. Provider-specific fields stay out. */
export interface Business {
  /** Google place id. At least one of placeId and cid is always set. */
  placeId: string | null;
  /** Google Maps CID, the stable id used for de-duplication. */
  cid: string | null;
  name: string;
  /** Primary category as Google shows it (for example "Plumber"). */
  category: string | null;
  additionalCategories: string[];
  /** Phone exactly as the provider gave it. Normalised later (Task 10). */
  phone: string | null;
  website: string | null;
  /** Lowercase host without "www.". */
  domain: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  countryCode: string | null;
  latitude: number | null;
  longitude: number | null;
  rating: number | null;
  reviewCount: number | null;
  /** Star counts keyed "1".."5". */
  ratingDistribution: Record<string, number> | null;
  /** null when the provider does not say. */
  isClaimed: boolean | null;
  /** Position in the Maps results, starting at 1. */
  rank: number | null;
  mainImage: string | null;
  totalPhotos: number | null;
  snippet: string | null;
  workHours: { currentStatus: string | null; timetable: unknown } | null;
}

export interface ProviderSearchResult {
  businesses: Business[];
  /** Items the provider returned before our filtering. */
  rawCount: number;
  /** Items dropped because they were malformed or had no identity. */
  droppedCount: number;
  /** What the provider charged for this call, when it says. */
  costUsd: number | null;
}

export interface Provider {
  readonly name: string;
  search(input: ProviderSearchInput): Promise<ProviderSearchResult>;
}
