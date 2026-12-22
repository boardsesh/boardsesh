import { describe, expect, it } from 'vitest';
import type { FinderGym } from '@boardsesh/gym-finder';
import { mapSearchIndex, mapSearchMatches } from '../map-search';

const LONDON = { lat: 51.5, lng: -0.12 };

function gym(slug: string, name: string, overrides: Partial<FinderGym> = {}): FinderGym {
  return {
    slug,
    name,
    lat: 51.5,
    lng: -0.12,
    countryCode: 'GB',
    locality: 'London',
    runByGym: false,
    homeWall: false,
    approximate: false,
    hasWebsite: false,
    logoPath: null,
    boards: [],
    boardTypes: ['kilter'],
    origin: 'snapshot',
    ...overrides,
  };
}

describe('the map search (verdict §4.1)', () => {
  const gyms = [
    gym('summit-wall', 'Summit Wall'),
    gym('summit-garage', "Summit Garage (Sam's board)", { homeWall: true, approximate: true }),
    gym('summit-shed', 'Summit Shed', { homeWall: true, origin: 'mine' }),
  ];

  it("leaves other climbers' home walls out of name matches", () => {
    const matches = mapSearchMatches('summit', mapSearchIndex(gyms), LONDON, 10);
    expect(matches.map((match) => match.slug)).not.toContain('summit-garage');
    expect(matches.map((match) => match.slug)).toContain('summit-wall');
  });

  it('still finds your own home wall', () => {
    const matches = mapSearchMatches('shed', mapSearchIndex(gyms), LONDON, 10);
    expect(matches.map((match) => match.slug)).toEqual(['summit-shed']);
  });

  it('finds nothing for a home wall searched by its own name', () => {
    expect(mapSearchMatches('garage', mapSearchIndex(gyms), LONDON, 10)).toEqual([]);
  });
});
