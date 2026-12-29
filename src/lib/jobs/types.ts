import { z } from 'zod';

/** Body of POST /api/searches. A keyword, a category, or both. Depth defaults to 300 (one-off search). */
export const searchRequestSchema = z
  .object({
    keyword: z.string().trim().min(1).max(100).optional(),
    exact_category_key: z
      .string()
      .regex(/^[a-z0-9_]{1,80}$/)
      .nullish(),
    location_id: z.number().int().positive(),
    depth: z.union([z.literal(100), z.literal(300), z.literal(500), z.literal(700)]).default(300),
  })
  .refine((v) => Boolean(v.keyword) || Boolean(v.exact_category_key), { message: 'keyword or exact_category_key is required' });

export type SearchRequest = z.output<typeof searchRequestSchema>;

/** What the queue carries. Everything else is read from the database. */
export const searchMessageSchema = z.object({
  searchId: z.uuid(),
  attempt: z.number().int().min(1).max(10),
});
export type SearchMessage = z.infer<typeof searchMessageSchema>;

export type SearchOutcome = { done: true } | { retry: true; delaySeconds: number };

export type SearchStatus = 'queued' | 'searching' | 'enriching' | 'completed' | 'failed';

/** The fields of a search that the API returns. */
export const SEARCH_COLUMNS =
  'id, keyword, exact_category_key, location_id, depth, status, credits_reserved, credits_charged, results_count, error_code, error_message, created_at, started_at, completed_at';

/** The same columns plus the place name, for list and detail responses. */
export const SEARCH_SELECT = `${SEARCH_COLUMNS}, location:locations(name, region_code)`;

export interface SearchSummary {
  id: string;
  keyword: string;
  exact_category_key: string | null;
  location_id: number;
  depth: number;
  status: SearchStatus;
  credits_reserved: number;
  credits_charged: number | null;
  results_count: number | null;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
}

export class TooManyActiveSearchesError extends Error {
  readonly code = 'too_many_active_searches';
  constructor() {
    super('Too many searches are running. Wait for one to finish.');
    this.name = 'TooManyActiveSearchesError';
  }
}

export class InvalidSearchError extends Error {
  constructor(readonly code: 'unknown_location' | 'unknown_category') {
    super(code === 'unknown_location' ? 'Unknown location' : 'Unknown category');
    this.name = 'InvalidSearchError';
  }
}
