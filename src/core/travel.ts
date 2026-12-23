/**
 * Travel. A short list of towns with no fee, and one flat fee everywhere
 * else, as Beezy set it on 2026-12-23 (DECISIONS.md#0026, #0028). Decided on the
 * town the customer types, so it needs no maps provider.
 */

export const FREE_TRAVEL_CITIES = [
  'New Orleans',
  'Metairie',
  'Kenner',
  'Jefferson',
  'Harahan',
  'Gretna',
  'Destrehan',
  'Luling',
] as const;
export const TRAVEL_FEE_CENTS = 4500;

const normalise = (city: string) =>
  city
    .toLowerCase()
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/ (la|louisiana)$/, '');

const FREE = new Set<string>([...FREE_TRAVEL_CITIES.map(normalise), 'nola']);

export function travelFeeCents(city: string): number {
  const name = normalise(city);
  return !name || FREE.has(name) ? 0 : TRAVEL_FEE_CENTS;
}
