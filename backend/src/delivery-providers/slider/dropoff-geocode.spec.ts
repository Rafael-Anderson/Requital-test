// The region table's UAE names, as the service passes them.
const EMIRATES = ['Abu Dhabi', 'Dubai', 'Sharjah', 'Ajman', 'Fujairah'];

import {
  buildDropoffQueries,
  confidentMatch,
  resolveDropoffByTiers,
} from './dropoff-geocode';

const INTL_CITY = { latitude: 25.165, longitude: 55.41 };

describe('buildDropoffQueries', () => {
  it('builds the tiers for the reported address (building equals full there)', () => {
    const q = buildDropoffQueries({
      address: 'Motiwala Warehouse 12, International City, dubai, Dubai',
      area: null,
      regionName: 'Dubai',
      cityNames: EMIRATES,
    });
    expect(q).toEqual([
      {
        tier: 'full',
        query: 'Motiwala Warehouse 12, International City, dubai, UAE',
      },
      { tier: 'area', query: 'International City, Dubai, UAE' },
      { tier: 'locality', query: 'International City, UAE' },
    ]);
  });

  it('builds full, building, area and locality tiers, dropping the flat number', () => {
    const q = buildDropoffQueries({
      address:
        'Flat 4, Motiwala Warehouse 12, International City, dubai, Dubai',
      area: null,
      regionName: 'Dubai',
      cityNames: EMIRATES,
    });
    expect(q).toEqual([
      {
        tier: 'full',
        query: 'Flat 4, Motiwala Warehouse 12, International City, dubai, UAE',
      },
      {
        tier: 'building',
        query: 'Motiwala Warehouse 12, International City, Dubai, UAE',
      },
      { tier: 'area', query: 'International City, Dubai, UAE' },
      { tier: 'locality', query: 'International City, UAE' },
    ]);
  });

  it('uses the order area field and never a city-only query', () => {
    const q = buildDropoffQueries({
      address: 'Villa 3, Street 12',
      area: 'Al Barsha',
      regionName: 'Dubai',
      cityNames: EMIRATES,
    });
    expect(q.map((x) => x.tier)).toEqual([
      'full',
      'building',
      'area',
      'locality',
    ]);
    expect(q[1].query).toBe('Villa 3, Al Barsha, Dubai, UAE');
    expect(q.every((x) => x.query !== 'Dubai, UAE')).toBe(true);
    expect(
      buildDropoffQueries({
        address: 'Dubai',
        area: null,
        regionName: 'Dubai',
        cityNames: EMIRATES,
      }),
    ).toEqual([]);
  });

  it('drops duplicate tiers', () => {
    const q = buildDropoffQueries({
      address: 'International City Dubai',
      area: null,
      regionName: null,
      cityNames: EMIRATES,
    });
    expect(q).toEqual([
      { tier: 'full', query: 'International City Dubai, UAE' },
    ]);
  });
});

describe('confidentMatch', () => {
  it('accepts one place, rejects places far apart or outside the UAE', () => {
    expect(confidentMatch([INTL_CITY])).toEqual(INTL_CITY);
    expect(
      confidentMatch([INTL_CITY, { latitude: 25.17, longitude: 55.412 }]),
    ).toEqual(INTL_CITY);
    expect(
      confidentMatch([INTL_CITY, { latitude: 24.45, longitude: 54.37 }]),
    ).toBeNull();
    expect(confidentMatch([{ latitude: 51.5, longitude: -0.1 }])).toBeNull();
    expect(confidentMatch([])).toBeNull();
  });
});

describe('resolveDropoffByTiers', () => {
  it('stops at the first tier with a single confident match', async () => {
    const asked: string[] = [];
    const lookup = (query: string) => {
      asked.push(query);
      return Promise.resolve(
        query.startsWith('International City') ? [INTL_CITY] : [],
      );
    };
    const queries = buildDropoffQueries({
      address: 'Motiwala Warehouse 12, International City, dubai, Dubai',
      area: null,
      regionName: 'Dubai',
      cityNames: EMIRATES,
    });
    const r = await resolveDropoffByTiers(queries, lookup);
    expect(r).toEqual({ tier: 'area', point: INTL_CITY });
    expect(asked).toEqual([
      'Motiwala Warehouse 12, International City, dubai, UAE',
      'International City, Dubai, UAE',
    ]);
  });

  it('returns null when every tier fails', async () => {
    const r = await resolveDropoffByTiers([{ tier: 'full', query: 'x' }], () =>
      Promise.resolve([]),
    );
    expect(r).toBeNull();
  });
});
