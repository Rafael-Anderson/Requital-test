import { haversineDistanceKm } from '../../common/geo';
import { isWithinUae } from './slider-caps';

// Where a Slider dropoff goes when the order carries no usable map pin.
//
// A typed address such as "Motiwala Warehouse 12, International City, dubai,
// Dubai" finds nothing in OpenStreetMap as one string (the warehouse name is
// not mapped), so one full-text lookup answered "No location found" and the
// merchant was stuck. The lookup now tries progressively simpler queries and
// stops at the first single confident match:
//   1. full      the whole typed address + area + region + UAE
//   2. building  the first part of the address + the area + the city
//   3. area      the area + the city
//   4. locality  the area on its own (city-level area only)
// No tier is a guess: a lookup that returns places far apart from each other
// is ambiguous and the next tier is tried; none at all ends in the merchant
// choosing the point on a map.

export type DropoffTier = 'full' | 'building' | 'area' | 'locality';

export interface DropoffQuery {
  tier: DropoffTier;
  query: string;
}

export interface GeoCandidate {
  latitude: number;
  longitude: number;
}

// Words that name the country, never an area inside it. City names (the
// emirates) come from the region table, passed in by the caller.
const COUNTRY_WORDS = ['uae', 'united arab emirates'];

// Results further apart than this answer different places, not one place.
const CONFIDENT_SPREAD_KM = 3;

function clean(s: string | null | undefined): string {
  return (s ?? '').replace(/\s+/g, ' ').trim();
}

function key(s: string): string {
  return s.toLowerCase();
}

export function buildDropoffQueries(input: {
  address: string | null;
  area: string | null;
  regionName: string | null;
  // English names of the country's regions (the region table), so "dubai"
  // typed in an address is read as the city, not as an area.
  cityNames?: string[];
}): DropoffQuery[] {
  const CITY_WORDS = new Set([
    ...COUNTRY_WORDS,
    ...(input.cityNames ?? []).map((c) => clean(c).toLowerCase()),
    ...(input.regionName ? [clean(input.regionName).toLowerCase()] : []),
  ]);
  const address = clean(input.address);
  const areaField = clean(input.area);
  const region = clean(input.regionName);

  const parts: string[] = [];
  const seen = new Set<string>();
  for (const raw of address.split(',')) {
    const p = clean(raw);
    if (!p || seen.has(key(p))) continue;
    seen.add(key(p));
    parts.push(p);
  }
  const cityInAddress = parts.find(
    (p) => CITY_WORDS.has(key(p)) && !COUNTRY_WORDS.includes(key(p)),
  );
  const city = region || cityInAddress || '';
  const places = parts.filter((p) => !CITY_WORDS.has(key(p)));
  // The area: the order's own area field, else the most general named part of
  // the typed address (the last one before the city).
  const area =
    areaField || (places.length > 1 ? places[places.length - 1] : '');
  // The building: the named part just before the area ("Flat 4, Motiwala
  // Warehouse, International City" -> "Motiwala Warehouse"), dropping a flat or
  // unit number OpenStreetMap never knows.
  const building =
    places.length >= 3 ? places[places.length - 2] : (places[0] ?? '');

  const join = (...xs: string[]) => {
    const out: string[] = [];
    const s = new Set<string>();
    for (const x of xs) {
      const c = clean(x);
      if (!c || s.has(key(c))) continue;
      s.add(key(c));
      out.push(c);
    }
    return out.join(', ');
  };

  const tiers: DropoffQuery[] = [];
  const add = (tier: DropoffTier, query: string, minParts = 1) => {
    if (!query) return;
    // A query that is only "Dubai, UAE" would put the rider at the city centre.
    const named = query
      .split(',')
      .map((x) => key(clean(x)))
      .filter((x) => x && !CITY_WORDS.has(x));
    if (named.length < minParts) return;
    if (tiers.some((t) => key(t.query) === key(query))) return;
    tiers.push({ tier, query });
  };
  add('full', join(...parts, areaField, region, 'UAE'));
  if (building && area && key(building) !== key(area)) {
    add('building', join(building, area, city, 'UAE'), 2);
  }
  if (area) {
    add('area', join(area, city, 'UAE'));
    add('locality', join(area, 'UAE'));
  }
  return tiers;
}

// One place: every result inside the UAE and close to the first one.
export function confidentMatch(results: GeoCandidate[]): GeoCandidate | null {
  const inUae = results.filter(
    (r) =>
      Number.isFinite(r.latitude) &&
      Number.isFinite(r.longitude) &&
      isWithinUae(r.latitude, r.longitude),
  );
  if (inUae.length === 0) return null;
  const first = inUae[0];
  const spread = Math.max(
    ...inUae.map((r) =>
      haversineDistanceKm(
        first.latitude,
        first.longitude,
        r.latitude,
        r.longitude,
      ),
    ),
  );
  return spread <= CONFIDENT_SPREAD_KM ? first : null;
}

export async function resolveDropoffByTiers(
  queries: DropoffQuery[],
  lookup: (query: string) => Promise<GeoCandidate[]>,
): Promise<{ tier: DropoffTier; point: GeoCandidate } | null> {
  for (const q of queries) {
    const point = confidentMatch(await lookup(q.query));
    if (point) return { tier: q.tier, point };
  }
  return null;
}
