import { describe, expect, it, vi } from 'vitest';
import type { GymFinderGym } from '@boardsesh/graphql/operations';

vi.mock('../../../lib/graphql/hooks/gym-finder', () => ({ useGymFinderNameMatches: vi.fn() }));

import { GYM_SUGGESTION_LIMIT, buildGymSuggestionIndex, rankGymSuggestions } from '../use-gym-name-suggestions';

const LONDON = { latitude: 51.5074, longitude: -0.1278 };

function makeGym(uuid: string, name: string, address: string | null, latitude: number, longitude: number) {
  return { uuid, slug: uuid, name, address, latitude, longitude, boardSummaries: [] } as unknown as GymFinderGym;
}

const EUSTON_WALL = makeGym('euston-wall', 'EustonWall Climbing Centre', 'Regents Place, London', 51.5265, -0.1387);
const THE_FONT = makeGym('font', 'The Font Climbing Borough', 'Southwark, London', 51.5003, -0.0937);
const EUSTON_NSW = makeGym('euston-nsw', 'Euston Boulder Barn', 'Euston, NSW', -34.58, 142.75);

const kmLabel = (meters: number) => `${(meters / 1000).toFixed(1)} km`;
const names = (suggestions: readonly { gym: GymFinderGym }[]) => suggestions.map(({ gym }) => gym.name);

describe('rankGymSuggestions', () => {
  it('finds EustonWall first for "Euston" from London, the namesake in Australia after it', () => {
    // The loaded page holds the London gyms; the server name search adds the far one.
    const index = buildGymSuggestionIndex([[THE_FONT, EUSTON_WALL], [EUSTON_NSW]]);
    const suggestions = rankGymSuggestions('Euston', index, LONDON, kmLabel);
    expect(names(suggestions)).toEqual([EUSTON_WALL.name, EUSTON_NSW.name]);
    expect(suggestions[0].detail).toBe('Regents Place, London · 2.3 km');
  });

  it('ignores a leading "The" and lists each gym once across both pools', () => {
    const index = buildGymSuggestionIndex([[THE_FONT], [THE_FONT, EUSTON_WALL]]);
    expect(names(rankGymSuggestions('font', index, LONDON, kmLabel))).toEqual([THE_FONT.name]);
  });

  it('says where a gym is without a distance when there is no origin', () => {
    const index = buildGymSuggestionIndex([[EUSTON_WALL]]);
    expect(rankGymSuggestions('euston', index, null, kmLabel)[0].detail).toBe('Regents Place, London');
  });

  it('caps the list and suggests nothing for a miss', () => {
    const many = Array.from({ length: 9 }, (_, index) => makeGym(`b${index}`, `Bloc ${index}`, null, 51.5, -0.1));
    const index = buildGymSuggestionIndex([many]);
    expect(rankGymSuggestions('bloc', index, LONDON, kmLabel)).toHaveLength(GYM_SUGGESTION_LIMIT);
    expect(rankGymSuggestions('depot', index, LONDON, kmLabel)).toEqual([]);
  });
});
