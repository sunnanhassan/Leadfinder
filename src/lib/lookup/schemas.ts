import { z } from 'zod';

/** Query string for GET /api/locations. */
export const locationQuerySchema = z.object({
  q: z.string().trim().min(2).max(80),
  country: z.enum(['US', 'CA']).optional(),
  kind: z.enum(['city', 'region']).default('city'),
  limit: z.coerce.number().int().min(1).max(25).default(8),
});

/** Query string for GET /api/categories. */
export const categoryQuerySchema = z.object({
  q: z.string().trim().min(2).max(80),
  limit: z.coerce.number().int().min(1).max(25).default(8),
});

export interface LocationOption {
  id: number;
  kind: string;
  name: string;
  region_code: string | null;
  region_name: string | null;
  country_code: string;
  full_name: string;
  population: number;
}

export interface CategoryOption {
  category_key: string;
  display_name: string;
}

/** Turns URLSearchParams into a plain object for Zod, ignoring empty values. */
export function queryToObject(params: URLSearchParams): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of params) if (value !== '') out[key] = value;
  return out;
}