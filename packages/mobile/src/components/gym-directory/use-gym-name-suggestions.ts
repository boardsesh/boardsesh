// Gyms to suggest while the climber types, listed above the town suggestions.
//
// Typed text used to go to the OS geocoder first, so "Euston" in London landed
// on Euston, New South Wales, and EustonWall never showed (shots 07a–07c). Now
// a gym whose name matches wins: the gyms already loaded around the map match
// at once, and a debounced name search on the cheap directory document finds
// the rest. `matchGymNames` ranks both (name prefix, word prefix, address, and
// 30 points off beyond 300 km).

import { useMemo } from 'react';
import { buildGymNameIndex, matchGymNames, type GymNameIndex } from '@boardsesh/gym-finder';
import type { GymFinderGym } from '@boardsesh/graphql/operations';
import { useGymFinderNameMatches } from '../../lib/graphql/hooks/gym-finder';
import type { Coords } from '../../lib/use-device-location';

/**
 * Gym rows shown at most, the same as the town rows under them, so gyms and
 * towns together fit above the keyboard on a small phone.
 */
export const GYM_SUGGESTION_LIMIT = 3;
/** Town rows shown at most under the gyms. */
export const PLACE_SUGGESTION_LIMIT = 3;

export type GymSuggestion = {
  gym: GymFinderGym;
  /** "Regents Place, London · 2.3 km", either part alone, or null. */
  detail: string | null;
};

type IndexedGym = {
  name: string;
  locality: string | null;
  lat: number | null;
  lng: number | null;
  source: GymFinderGym;
};

const NO_SUGGESTIONS: readonly GymSuggestion[] = [];

/**
 * One name index over every pool, each gym once (the first pool that has it
 * wins). Names are normalised here, once per load, not once per keystroke.
 */
export function buildGymSuggestionIndex(pools: readonly (readonly GymFinderGym[])[]): GymNameIndex<IndexedGym> {
  const byUuid = new Map<string, GymFinderGym>();
  for (const pool of pools) {
    for (const gym of pool) {
      if (!byUuid.has(gym.uuid)) {
        byUuid.set(gym.uuid, gym);
      }
    }
  }
  return buildGymNameIndex(
    [...byUuid.values()].map((gym) => ({
      name: gym.name,
      locality: gym.address ?? null,
      lat: gym.latitude ?? null,
      lng: gym.longitude ?? null,
      source: gym,
    })),
  );
}

/** The gyms to suggest for `text`, best first. Pure, for tests. */
export function rankGymSuggestions(
  text: string,
  index: GymNameIndex<IndexedGym>,
  origin: Coords | null,
  distanceLabel: (meters: number) => string | null,
): readonly GymSuggestion[] {
  const from = origin ? { lat: origin.latitude, lng: origin.longitude } : null;
  const matches = matchGymNames(text, index, from).slice(0, GYM_SUGGESTION_LIMIT);
  if (matches.length === 0) {
    return NO_SUGGESTIONS;
  }
  return matches.map(({ gym: candidate, distanceMeters }) => {
    const distance = distanceMeters === null ? null : distanceLabel(distanceMeters);
    const parts = [candidate.source.address?.trim() || null, distance].filter((part) => part !== null);
    return { gym: candidate.source, detail: parts.length > 0 ? parts.join(' · ') : null };
  });
}

/**
 * Suggestions for the finder's search field. Off (`enabled` false) once a town
 * or gym is picked: its label is in the field, not a query.
 */
export function useGymNameSuggestions({
  text,
  enabled,
  loadedGyms,
  origin,
  distanceLabel,
}: {
  text: string;
  enabled: boolean;
  loadedGyms: readonly GymFinderGym[];
  origin: Coords | null;
  distanceLabel: (meters: number) => string | null;
}): readonly GymSuggestion[] {
  const { data: serverMatches } = useGymFinderNameMatches(text, enabled);
  const index = useMemo(() => buildGymSuggestionIndex([loadedGyms, serverMatches ?? []]), [loadedGyms, serverMatches]);
  return useMemo(
    () => (enabled && text.trim() ? rankGymSuggestions(text, index, origin, distanceLabel) : NO_SUGGESTIONS),
    [enabled, text, index, origin, distanceLabel],
  );
}
