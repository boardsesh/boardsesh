import { describe, it, expect } from 'vitest';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import { buildGymNameIndex } from '../match-names';
import { enterAction, rankSearchSuggestions, type EnterContext, type SearchSuggestion } from '../search-rank';

type TestGym = {
  slug: string;
  name: string;
  locality: string | null;
  lat: number;
  lng: number;
  homeWall?: boolean;
  origin?: 'snapshot' | 'mine';
};

const LONDON = { lat: 51.5074, lng: -0.1278 };

const gymList: TestGym[] = [
  {
    slug: 'eustonwall',
    name: 'EustonWall Climbing Centre',
    locality: 'Regents Place, London',
    lat: 51.5265,
    lng: -0.1387,
  },
  {
    slug: 'bristol-cc',
    name: 'Bristol Climbing Centre',
    locality: 'St Werburghs, Bristol',
    lat: 51.4685,
    lng: -2.5739,
  },
  {
    slug: 'depot-manchester',
    name: 'The Depot Climbing Centre',
    locality: 'Pudding Lane, Manchester',
    lat: 53.4808,
    lng: -2.2426,
  },
  { slug: 'awesome-sheffield', name: 'Awesome Walls Sheffield', locality: 'Sheffield', lat: 53.3811, lng: -1.4701 },
  {
    slug: 'sheffield-boulder',
    name: 'Sheffield Boulder Co',
    locality: 'Kelham Island, Sheffield',
    lat: 53.39,
    lng: -1.48,
  },
  { slug: 'foundry', name: 'The Foundry', locality: 'Mowbray Street, Sheffield', lat: 53.392, lng: -1.4766 },
  { slug: 'garage', name: 'Euston Garage Board', locality: null, lat: 51.53, lng: -0.13, homeWall: true },
];
const gyms = buildGymNameIndex(gymList);
const landed: EnterContext = { placesStatus: 'ready', online: true };

let nextPlaceId = 1;
function place(name: string, region: string, countryCode: string, lat: number, lng: number): PlaceSuggestion {
  nextPlaceId += 1;
  return { id: nextPlaceId, name, region, country: countryCode, countryCode, latitude: lat, longitude: lng };
}

const placesFor: Record<string, PlaceSuggestion[]> = {
  Euston: [place('Euston', 'New South Wales', 'AU', -34.58, 142.75)],
  Bristol: [
    place('Bristol', 'England', 'GB', 51.4545, -2.5879),
    place('Bristol', 'Connecticut', 'US', 41.6718, -72.9493),
    place('Bristol', 'Tennessee', 'US', 36.5951, -82.1887),
  ],
  Depot: [place('Depot Town', 'Michigan', 'US', 42.25, -83.61)],
  Sheffield: [
    place('Sheffield', 'England', 'GB', 53.3811, -1.4701),
    place('Sheffield', 'Tasmania', 'AU', -41.38, 146.33),
  ],
};

function label(suggestion: SearchSuggestion<TestGym> | undefined): string {
  if (!suggestion) {
    return 'nothing';
  }
  return suggestion.kind === 'gym' ? suggestion.gym.name : `${suggestion.place.name}, ${suggestion.place.region}`;
}

describe('rankSearchSuggestions: the worked examples (verdict §2.3)', () => {
  it.each([
    ['Euston', LONDON, 'EustonWall Climbing Centre'],
    ['Bristol', LONDON, 'Bristol, England'],
    ['Depot', null, 'The Depot Climbing Centre'],
    ['Sheffield', LONDON, 'Sheffield, England'],
  ])('"%s" puts %s first', (query, origin, expected) => {
    const suggestions = rankSearchSuggestions(query, gyms, placesFor[query], origin);
    expect(label(suggestions[0])).toBe(expected);
    const action = enterAction(suggestions, query, landed);
    expect(action.kind === 'open' ? label(action.suggestion) : action.kind).toBe(expected);
  });

  it('scores a far place below a nearby gym name: Euston NSW is 90 + 10 − 30', () => {
    const [gym, town] = rankSearchSuggestions('Euston', gyms, placesFor.Euston, LONDON);
    expect([gym.score, town.score]).toEqual([100, 70]);
  });

  it('gives a tie to the place: Bristol, England beats Bristol Climbing Centre at 100 each', () => {
    const [town, gym] = rankSearchSuggestions('Bristol', gyms, placesFor.Bristol, LONDON);
    expect([town.kind, town.score, gym.kind, gym.score]).toEqual(['place', 100, 'gym', 100]);
  });

  it('ranks a word match and a locality match below the town', () => {
    const labels = rankSearchSuggestions('Sheffield', gyms, placesFor.Sheffield, LONDON).map(
      (suggestion) => `${label(suggestion)} ${suggestion.score}`,
    );
    expect(labels).toEqual([
      'Sheffield, England 100',
      'Sheffield Boulder Co 100',
      'Awesome Walls Sheffield 80',
      'Sheffield, Tasmania 60',
      'The Foundry 40',
    ]);
  });
});

describe('rankSearchSuggestions', () => {
  it('leaves home walls out unless they are shown', () => {
    const names = (includeHomeWalls: boolean) =>
      rankSearchSuggestions('Euston', gyms, [], LONDON, { includeHomeWalls }).map(label);
    expect(names(false)).toEqual(['EustonWall Climbing Centre']);
    expect(names(true)).toEqual(['EustonWall Climbing Centre', 'Euston Garage Board']);
  });

  it('always finds your own home wall', () => {
    const shed: TestGym = {
      slug: 'shed',
      name: 'Euston Shed',
      locality: null,
      lat: 51.53,
      lng: -0.13,
      homeWall: true,
      origin: 'mine',
    };
    const withMine = buildGymNameIndex([...gymList, shed]);
    const names = rankSearchSuggestions('Euston', withMine, [], LONDON).map(label);
    expect(names).toContain('Euston Shed');
    expect(names).not.toContain('Euston Garage Board');
  });

  it('caps gyms at 5 and places at 4', () => {
    const many = buildGymNameIndex(
      Array.from({ length: 8 }, (_, index) => ({ ...gymList[0], slug: `g${index}`, name: `Euston ${index}` })),
    );
    const towns = Array.from({ length: 5 }, () => place('Euston', 'Somewhere', 'US', 40, -100));
    const suggestions = rankSearchSuggestions('Euston', many, towns, null);
    expect(suggestions.filter((suggestion) => suggestion.kind === 'gym')).toHaveLength(5);
    expect(suggestions.filter((suggestion) => suggestion.kind === 'place')).toHaveLength(4);
  });

  it('counts a qualified town ("Sydney Australia") as its exact name', () => {
    const sydney = place('Sydney', 'New South Wales', 'AU', -33.87, 151.21);
    const [first] = rankSearchSuggestions('Sydney Australia', buildGymNameIndex([]), [sydney], null);
    expect(first.score).toBe(100);
  });

  it('suggests nothing for an empty query', () => {
    expect(rankSearchSuggestions('  ', gyms, placesFor.Euston, LONDON)).toEqual([]);
  });
});

describe('enterAction', () => {
  it('does nothing on an empty field', () => {
    expect(enterAction([], '   ', landed)).toEqual({ kind: 'none' });
  });

  it('waits on "Sheffield⏎" while towns load, though the gym is row 1', () => {
    const beforeTowns = rankSearchSuggestions('Sheffield', gyms, [], LONDON);
    expect(label(beforeTowns[0])).toBe('Sheffield Boulder Co');
    for (const placesStatus of ['loading', 'idle'] as const) {
      expect(enterAction(beforeTowns, 'Sheffield', { placesStatus, online: true })).toEqual({ kind: 'wait' });
    }
    const afterTowns = rankSearchSuggestions('Sheffield', gyms, placesFor.Sheffield, LONDON);
    const action = enterAction(afterTowns, 'Sheffield', landed);
    expect(action.kind === 'open' && label(action.suggestion)).toBe('Sheffield, England');
  });

  it('opens row 1 at once for a short query, or with no connection to wait for', () => {
    const rows = rankSearchSuggestions('Sheffield', gyms, [], LONDON);
    expect(enterAction(rows, 'Sh', { placesStatus: 'loading', online: true }).kind).toBe('open');
    expect(enterAction(rows, 'Sheffield', { placesStatus: 'idle', online: false }).kind).toBe('open');
  });

  it('hands a postcode to the geocoder (app) or the explanation (web)', () => {
    expect(enterAction([], 'SE1 7PB', landed)).toEqual({ kind: 'postcode', query: 'SE1 7PB' });
  });

  it.each<[string, EnterContext, unknown]>([
    ['towns loading', { placesStatus: 'loading', online: true }, { kind: 'wait' }],
    ['towns not sent yet', { placesStatus: 'idle', online: true }, { kind: 'wait' }],
    ['offline', { placesStatus: 'idle', online: false }, { kind: 'unavailable', reason: 'offline' }],
    [
      'offline after a failed search',
      { placesStatus: 'error', online: false },
      { kind: 'unavailable', reason: 'offline' },
    ],
    ['town search failed', { placesStatus: 'error', online: true }, { kind: 'unavailable', reason: 'placesError' }],
    ['town search answered', { placesStatus: 'ready', online: true }, { kind: 'noMatch', query: 'zzqq' }],
  ])('no row, %s', (_case, context, expected) => {
    expect(enterAction([], 'zzqq', context)).toEqual(expected);
  });

  it('never offers "Search all listings" offline, a postcode included', () => {
    expect(enterAction([], 'SE1 7PB', { placesStatus: 'idle', online: false })).toEqual({
      kind: 'unavailable',
      reason: 'offline',
    });
  });
});
