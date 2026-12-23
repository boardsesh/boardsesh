// The gym map's one search field (verdict §2.3): gyms matched on the device
// from the snapshot and towns from `searchPlaces`, ranked together by the
// shared `rankSearchSuggestions`, and the shared Enter rule: Enter opens row 1,
// waits for towns still on their way, and hands a postcode to the OS geocoder.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import {
  buildGymNameIndex,
  enterAction,
  rankSearchSuggestions,
  snapshotNameIndex,
  type DecodedGymSnapshot,
  type FinderGym,
  type GymNameIndex,
  type LatLng,
  type PlacesStatus,
  type SearchSuggestion,
} from '@boardsesh/gym-finder';
import { placeSuggestionLabel } from '@boardsesh/gym-filters';
import { gymFinderSearchUsed, type GymFinderSearchKind } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { useGeocodePlace } from '../../lib/use-place-search';
import { usePlaceSuggestions, type PlaceSuggestions } from '../../lib/use-place-suggestions';
import { recordGymSearchRecent, type GymSearchRecent } from '../../lib/gym-map/gym-search-recents';
import { GYM_SUGGESTION_LIMIT, PLACE_SUGGESTION_LIMIT } from '../gym-directory/use-gym-name-suggestions';

/** Enter waits this long for towns, then opens whatever row 1 is. */
export const ENTER_WAIT_MS = 1500;

const NO_SUGGESTIONS: readonly SearchSuggestion<FinderGym>[] = [];

/** Where the town search for the field's text stands. Too short to search: nothing to wait for. */
export function placesStatusOf(places: PlaceSuggestions): PlacesStatus {
  if (!places.canSearch) {
    return 'ready';
  }
  return places.lookup?.status ?? 'loading';
}

export type GymMapSearchOptions = {
  snapshot: DecodedGymSnapshot | null;
  /** The gyms on the map: the snapshot's, or the fallback read's when it failed. */
  gyms: readonly FinderGym[];
  /** You, else the searched place, else the map's centre: far matches score lower. */
  origin: LatLng;
  online: boolean;
  includeHomeWalls: boolean;
  onOpenGym: (gym: FinderGym) => void;
  onOpenPlace: (place: LatLng) => void;
  onClearPlace: () => void;
  /** Typed text, not a pick or a clear: a new search is under way. */
  onType?: () => void;
};

export function useGymMapSearch({
  snapshot,
  gyms,
  origin,
  online,
  includeHomeWalls,
  onOpenGym,
  onOpenPlace,
  onClearPlace,
  onType,
}: GymMapSearchOptions) {
  const [text, setText] = useState('');
  // The label a pick left in the field; the list is closed while it stands.
  const [pickedLabel, setPickedLabel] = useState<string | null>(null);
  const [enterPending, setEnterPending] = useState(false);
  const [focused, setFocused] = useState(false);
  const places = usePlaceSuggestions(text, pickedLabel !== null);
  const placesStatus = placesStatusOf(places);
  const { geocode, isGeocoding } = useGeocodePlace();
  const query = pickedLabel === null ? text.trim() : '';

  // The name index waits for the first keystroke: never built on open.
  const fallbackIndex = useRef<{ gyms: readonly FinderGym[]; index: GymNameIndex<FinderGym> } | null>(null);
  const suggestions = useMemo(() => {
    if (!query) {
      return NO_SUGGESTIONS;
    }
    let index: GymNameIndex<FinderGym>;
    if (snapshot) {
      index = snapshotNameIndex(snapshot);
    } else {
      if (fallbackIndex.current?.gyms !== gyms) {
        fallbackIndex.current = { gyms, index: buildGymNameIndex(gyms) };
      }
      index = fallbackIndex.current.index;
    }
    return rankSearchSuggestions(query, index, places.suggestions, origin, {
      includeHomeWalls,
      maxGyms: GYM_SUGGESTION_LIMIT,
      maxPlaces: PLACE_SUGGESTION_LIMIT,
    });
  }, [query, snapshot, gyms, places.suggestions, origin, includeHomeWalls]);

  // Gym Finder Search Used: once per kind per visit.
  const reported = useRef(new Set<GymFinderSearchKind>());
  const report = useCallback((kind: GymFinderSearchKind) => {
    if (!reported.current.has(kind)) {
      reported.current.add(kind);
      const event = gymFinderSearchUsed({ surface: 'gyms_map', kind });
      track(event.name, event.properties);
    }
  }, []);

  // Bumped by every edit, so a geocode answer for older text is dropped.
  const generation = useRef(0);
  const openGym = useCallback(
    (gym: FinderGym) => {
      generation.current += 1;
      setText(gym.name);
      setPickedLabel(gym.name);
      report('name');
      void recordGymSearchRecent({ kind: 'gym', slug: gym.slug, name: gym.name });
      onOpenGym(gym);
    },
    [onOpenGym, report],
  );
  const openPlace = useCallback(
    (label: string, place: LatLng) => {
      generation.current += 1;
      setText(label);
      setPickedLabel(label);
      report('town');
      void recordGymSearchRecent({ kind: 'place', label, lat: place.lat, lng: place.lng });
      onOpenPlace(place);
    },
    [onOpenPlace, report],
  );
  const pick = useCallback(
    (suggestion: SearchSuggestion<FinderGym>) => {
      if (suggestion.kind === 'gym') {
        openGym(suggestion.gym);
      } else {
        const { place } = suggestion;
        openPlace(placeSuggestionLabel(place), { lat: place.latitude, lng: place.longitude });
      }
    },
    [openGym, openPlace],
  );
  const openRecent = useCallback(
    (recent: GymSearchRecent) => {
      if (recent.kind === 'place') {
        openPlace(recent.label, { lat: recent.lat, lng: recent.lng });
        return;
      }
      const gym = snapshot?.bySlug.get(recent.slug) ?? gyms.find((candidate) => candidate.slug === recent.slug);
      if (gym) {
        openGym(gym);
      }
    },
    [snapshot, gyms, openGym, openPlace],
  );

  const lookUpPostcode = useCallback(
    async (postcode: string) => {
      const asked = generation.current;
      // Expo's geocoder is native-only.
      const coords = Platform.OS === 'web' ? null : await geocode(postcode);
      if (coords && asked === generation.current) {
        openPlace(postcode, { lat: coords.latitude, lng: coords.longitude });
      }
    },
    [geocode, openPlace],
  );

  // Enter. "No gym or town" and offline need no handling here: the panel says them.
  const applyEnter = useCallback(
    (status: PlacesStatus) => {
      const action = enterAction(suggestions, query, { placesStatus: status, online });
      if (action.kind === 'open') {
        pick(action.suggestion);
      } else if (action.kind === 'postcode') {
        void lookUpPostcode(action.query);
      } else if (action.kind === 'wait') {
        setEnterPending(true);
      }
    },
    [suggestions, query, online, pick, lookUpPostcode],
  );
  const runEnter = useCallback(() => applyEnter(placesStatus), [applyEnter, placesStatus]);
  useEffect(() => {
    if (!enterPending) {
      return;
    }
    if (placesStatus === 'ready' || placesStatus === 'error') {
      setEnterPending(false);
      runEnter();
      return;
    }
    // Towns are slow: run the rule as if they failed, so Enter opens row 1 as
    // it stands, or hands a postcode to the geocoder, rather than hang.
    const timer = setTimeout(() => {
      setEnterPending(false);
      applyEnter('error');
    }, ENTER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [enterPending, placesStatus, runEnter, applyEnter]);

  const onChangeText = useCallback(
    (next: string) => {
      generation.current += 1;
      setText(next);
      setPickedLabel(null);
      setEnterPending(false);
      if (next.trim().length > 0) {
        onType?.();
      }
    },
    [onType],
  );
  const clear = useCallback(() => {
    onChangeText('');
    onClearPlace();
  }, [onChangeText, onClearPlace]);

  return {
    text,
    /** The typed search while the list is open; empty once a pick stands in the field. */
    query,
    picked: pickedLabel !== null,
    /**
     * The list under the field shows: the field has focus and no pick stands
     * in it. The panel's search state follows `query` instead, so Enter (which
     * closes the keyboard) leaves "No gym or town" and its Retry in place.
     */
    listOpen: focused && pickedLabel === null,
    setFocused,
    isGeocoding,
    suggestions,
    placesStatus,
    onChangeText,
    onSubmit: runEnter,
    retryPlaces: places.retry,
    pick,
    openGym,
    openRecent,
    clear,
  };
}

export type GymMapSearchModel = ReturnType<typeof useGymMapSearch>;
