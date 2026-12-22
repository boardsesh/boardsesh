import { memo, useCallback, useMemo, useRef, useState } from 'react';
import {
  formatDistance,
  GYM_FINDER_COPY,
  haversineMeters,
  copy as copyRef,
  distanceCopy,
  type DistanceUnits,
  type FinderGym,
  type GymNameIndex,
  type LatLng,
} from '@boardsesh/gym-finder';
import type { GymFinderGym } from '@boardsesh/graphql/operations';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import { GymSearchField } from '../gym-directory/GymSearchField';
import { GYM_SUGGESTION_LIMIT, type GymSuggestion } from '../gym-directory/use-gym-name-suggestions';
import { mapSearchIndex, mapSearchMatches } from '../../lib/gym-map/map-search';
import type { GymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';

/**
 * A snapshot gym in the search field's row shape. The field reads only the
 * name and a key from it; the slug stands in for both the uuid and the slug.
 */
function searchRow(gym: FinderGym): GymFinderGym {
  return {
    uuid: gym.slug,
    slug: gym.slug,
    name: gym.name,
    address: gym.locality,
    latitude: gym.lat,
    longitude: gym.lng,
    listingState: gym.runByGym ? 'RUN_BY_GYM' : 'UNCLAIMED',
    boardSummaries: [],
  };
}

export type GymMapSearchProps = {
  gyms: readonly FinderGym[];
  origin: LatLng;
  units: DistanceUnits;
  copy: GymFinderCopy;
  onSelectGym: (gym: FinderGym) => void;
  onSelectPlace: (place: LatLng) => void;
  onClearPlace: () => void;
  onFocusChange: (focused: boolean) => void;
  /**
   * How far below the field's top its floating suggestions may reach: the
   * panel's bottom edge, the keyboard's top while you type. They scroll above it.
   */
  suggestionsBottom?: number;
};

/**
 * The map's search field: gym names from the snapshot first, then towns
 * (`GymSearchField`'s Enter rule). The name index is built on the first
 * keystroke, never on open. Slice 5 brings recents and the full search list.
 */
export const GymMapSearch = memo(function GymMapSearch({
  gyms,
  origin,
  units,
  copy,
  onSelectGym,
  onSelectPlace,
  onClearPlace,
  onFocusChange,
  suggestionsBottom,
}: GymMapSearchProps) {
  const [text, setText] = useState('');
  const [placeName, setPlaceName] = useState<string | null>(null);
  const indexRef = useRef<{ gyms: readonly FinderGym[]; index: GymNameIndex<FinderGym> } | null>(null);
  const query = text.trim();
  const matches = useMemo<readonly FinderGym[]>(() => {
    if (!query || placeName !== null) {
      return [];
    }
    if (indexRef.current?.gyms !== gyms) {
      indexRef.current = { gyms, index: mapSearchIndex(gyms) };
    }
    return mapSearchMatches(query, indexRef.current.index, origin, GYM_SUGGESTION_LIMIT);
  }, [query, placeName, gyms, origin]);
  const suggestions = useMemo<readonly GymSuggestion[]>(
    () =>
      matches.map((gym) => {
        const formatted = formatDistance(haversineMeters(origin, gym), units, copy.locale, {
          approximate: gym.approximate,
        });
        const distance = formatted ? copy.render(distanceCopy(formatted)) : null;
        return { gym: searchRow(gym), detail: [gym.locality, distance].filter(Boolean).join(' · ') || null };
      }),
    [matches, origin, units, copy],
  );

  const onChangeText = useCallback((next: string) => {
    setText(next);
    setPlaceName(null);
  }, []);
  const handleSelectGym = useCallback(
    (row: GymFinderGym) => {
      const gym = matches.find((match) => match.slug === row.slug);
      if (gym) {
        setText(gym.name);
        setPlaceName(gym.name);
        onSelectGym(gym);
      }
    },
    [matches, onSelectGym],
  );
  const handleSelectPlace = useCallback(
    (place: PlaceSuggestion) => {
      setText(place.name);
      setPlaceName(place.name);
      onSelectPlace({ lat: place.latitude, lng: place.longitude });
    },
    [onSelectPlace],
  );
  const onClear = useCallback(() => {
    setText('');
    setPlaceName(null);
    onClearPlace();
  }, [onClearPlace]);

  return (
    <GymSearchField
      text={text}
      hasSelectedPlace={placeName !== null}
      isGeocoding={false}
      placeholder={copy.render(copyRef(GYM_FINDER_COPY.search.placeholder))}
      onChangeText={onChangeText}
      onSubmit={() => undefined}
      onSelectPlace={handleSelectPlace}
      gymSuggestions={suggestions}
      onSelectGym={handleSelectGym}
      onClear={onClear}
      onFocusChange={onFocusChange}
      suggestionsBottom={suggestionsBottom}
    />
  );
});
