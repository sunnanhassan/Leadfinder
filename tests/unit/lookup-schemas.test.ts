import { describe, expect, it } from 'vitest';
import { categoryQuerySchema, locationQuerySchema, queryToObject } from '@/lib/lookup/schemas';

describe('locationQuerySchema', () => {
  it('applies defaults and trims', () => {
    expect(locationQuerySchema.parse({ q: '  austin tx ' })).toEqual({ q: 'austin tx', kind: 'city', limit: 8 });
  });

  it('accepts a country filter and a numeric limit given as text', () => {
    expect(locationQuerySchema.parse({ q: 'vancouver', country: 'CA', limit: '3' })).toMatchObject({ country: 'CA', limit: 3 });
  });

  it.each([
    { q: 'a' },
    { q: '' },
    { q: 'x'.repeat(81) },
    { q: 'austin', country: 'MX' },
    { q: 'austin', limit: '0' },
    { q: 'austin', limit: '26' },
    { q: 'austin', kind: 'country' },
    {},
  ])('rejects %j', (input) => {
    expect(locationQuerySchema.safeParse(input).success).toBe(false);
  });
});

describe('categoryQuerySchema', () => {
  it('requires at least two characters', () => {
    expect(categoryQuerySchema.safeParse({ q: 'p' }).success).toBe(false);
    expect(categoryQuerySchema.parse({ q: 'pl' })).toEqual({ q: 'pl', limit: 8 });
  });
});

describe('queryToObject', () => {
  it('drops empty values', () => {
    expect(queryToObject(new URLSearchParams('q=austin&country='))).toEqual({ q: 'austin' });
  });
});