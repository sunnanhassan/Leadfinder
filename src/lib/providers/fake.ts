import { ProviderError } from './errors';
import { providerSearchInputSchema, type Business, type Provider, type ProviderSearchInput, type ProviderSearchResult } from './types';

/**
 * Deterministic stand-in for a paid provider: same keyword and location give the same businesses.
 * Used for local development, tests and demos. Costs nothing. All websites use the reserved
 * ".example" domain, so nothing real is ever crawled.
 */

const SURNAMES = [
  'Summit', 'Lone Star', 'Hill Country', 'Capital', 'Riverside', 'Oak Hill', 'Texas Pro', 'Barton Creek',
  'Maple', 'Cedar', 'Harbor', 'Pioneer', 'Liberty', 'Eagle', 'Granite', 'Bluebonnet', 'Northside',
  'Westlake', 'Evergreen', 'Redwood',
];
const TEMPLATES: ((surname: string, keyword: string) => string)[] = [
  (s, k) => `${s} ${k}`,
  (s, k) => `${s} ${k} Services`,
  (s, k) => `${s} & Sons ${k}`,
  (s, k) => `${k} Pros of ${s}`,
];
const STREETS = ['Main St', 'Oak Ave', 'Elm St', 'Commerce Dr', 'Ranch Rd', 'Mill Rd', 'Park Blvd', 'Cedar Ln'];

function hash(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const titleCase = (text: string) => text.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
const slug = (text: string) => text.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export interface FakeProviderOptions {
  /** Exact number of businesses to produce (before the depth limit). Default: 12 to 60 by seed. */
  total?: number;
  /** Throw this error from every search (to test failure paths). */
  failWith?: ProviderError;
  /** Pretend cost per 100 results, to exercise spend tracking. Default 0. */
  costPer100Usd?: number;
}

export class FakeProvider implements Provider {
  readonly name = 'fake';
  constructor(private readonly options: FakeProviderOptions = {}) {}

  async search(input: ProviderSearchInput): Promise<ProviderSearchResult> {
    const parsed = providerSearchInputSchema.safeParse(input);
    if (!parsed.success) throw new ProviderError('bad_request', 'Invalid search input');
    if (this.options.failWith) throw this.options.failWith;

    const { keyword, location, depth } = parsed.data;
    const seed = hash(`${keyword.toLowerCase()}|${location.id}`);
    const rand = random(seed);
    const total = this.options.total ?? 12 + (seed % 49);
    const count = Math.min(depth, total);
    const category = titleCase(keyword);
    const offset = seed % SURNAMES.length;

    const businesses: Business[] = [];
    for (let i = 0; i < count; i += 1) {
      const surname = SURNAMES[(offset + i) % SURNAMES.length];
      const template = TEMPLATES[Math.floor(i / SURNAMES.length) % TEMPLATES.length];
      // 20 surnames x 4 templates = 80 distinct names; later ones get a number so names stay unique.
      const cycle = Math.floor(i / (SURNAMES.length * TEMPLATES.length));
      const name = cycle === 0 ? template(surname, category) : `${template(surname, category)} ${cycle + 1}`;
      const hasWebsite = rand() < 0.75;
      const hasPhone = rand() < 0.9;
      const reviews = Math.floor(rand() ** 2 * 800);
      const domain = hasWebsite ? `www.${slug(name)}.example` : null;
      const street = `${100 + Math.floor(rand() * 9000)} ${STREETS[Math.floor(rand() * STREETS.length)]}`;
      const id = `${seed.toString(16)}${i.toString(16).padStart(3, '0')}`;
      businesses.push({
        placeId: `fake_${id}`,
        cid: String(BigInt(seed) * 1_000_003n + BigInt(i)),
        name,
        category,
        additionalCategories: rand() < 0.3 ? [`${category} supply`] : [],
        phone: hasPhone ? `+1${200 + Math.floor(rand() * 700)}-555-01${String(Math.floor(rand() * 100)).padStart(2, '0')}` : null,
        website: hasWebsite ? `https://${domain}/` : null,
        domain: hasWebsite ? domain!.replace(/^www\./, '') : null,
        address: `${street}, ${location.name}, ${location.regionName}`,
        city: location.name,
        region: location.regionName,
        postalCode: String(10000 + Math.floor(rand() * 89999)),
        countryCode: location.countryCode,
        latitude: location.latitude ?? null,
        longitude: location.longitude ?? null,
        rating: reviews === 0 ? null : Math.round((3 + rand() * 2) * 10) / 10,
        reviewCount: reviews === 0 ? null : reviews,
        ratingDistribution: null,
        isClaimed: rand() < 0.8,
        rank: i + 1,
        mainImage: null,
        totalPhotos: Math.floor(rand() * 40),
        snippet: street,
        workHours: null,
      });
    }

    return {
      businesses,
      rawCount: businesses.length,
      droppedCount: 0,
      costUsd: Math.ceil(depth / 100) * (this.options.costPer100Usd ?? 0),
    };
  }
}
