// The gym finder's search field: the typed text, gyms whose name matches
// (above the town suggestions the field adds), and what a pick or Enter does.
//
// A town, postcode or gym picked moves the view there and labels it ("Showing
// Atlanta"); rows measure from a town or postcode while its label shows. The
// label belongs to the view it moved to, so a pan (a new view) drops it with
// no call back into this hook. Typed text never goes to the geocoder first:
// that sent "Euston" to New South Wales. Enter takes the field's first row when
// it shows one; with none, a postcode goes to the OS geocoder (our gazetteer
// holds towns only) and anything else filters gyms by name.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import type { GymFinderGym } from '@boardsesh/graphql/operations';
import { looksLikePostcode } from '@boardsesh/gym-finder';
import { gymFinderSearchUsed, type GymFinderSearchKind } from '@boardsesh/analytics';
import { boardFilterShowingGym, placeSuggestionLabel } from '@boardsesh/gym-filters';
import type { Coords } from '../../lib/use-device-location';
import type { WallFinderFilter } from '../../lib/wall-finder-filter';
import { useGeocodePlace } from '../../lib/use-place-search';
import { track } from '../../lib/analytics';
import type { GymFinderData } from './use-gym-finder-data';
import { GYM_FINDER_SURFACE, type GymFinderSelection } from './use-gym-finder-selection';
import { useGymNameSuggestions } from './use-gym-name-suggestions';

/** What the search moved the view to, and what it is called. */
type PickedView = {
  label: string;
  /** The exact centre handed to the data hook: the label holds while the view is this one. */
  center: Coords;
  /** A town or postcode rows measure from; null for a picked gym. */
  measureFrom: Coords | null;
};

export type UseGymFinderSearchOptions = {
  deviceCoords: Coords | null;
  distanceLabel: (meters: number) => string | null;
  data: Pick<
    GymFinderData,
    'center' | 'viewCenter' | 'loadedGyms' | 'lookAt' | 'filterByName' | 'resetFilter' | 'leaveView'
  >;
  selection: Pick<GymFinderSelection, 'clearSelection' | 'openGym' | 'moveCameraTo' | 'showWorld' | 'openGymPage'>;
};

export function useGymFinderSearch({ deviceCoords, distanceLabel, data, selection }: UseGymFinderSearchOptions) {
  const { center, viewCenter, loadedGyms, lookAt, filterByName, resetFilter, leaveView } = data;
  const { clearSelection, openGym, moveCameraTo, showWorld, openGymPage } = selection;
  const { geocode, isGeocoding } = useGeocodePlace();
  const [inputText, setInputText] = useState('');
  const [picked, setPicked] = useState<PickedView | null>(null);
  // Drives the "Showing X" caption; null once the view has moved on.
  const searchLabel = picked !== null && picked.center === viewCenter ? picked.label : null;
  // Bumped by every search action, so a geocode that lands after newer input is dropped.
  const searchGenerationRef = useRef(0);
  useEffect(
    () => () => {
      searchGenerationRef.current += 1;
    },
    [],
  );

  // Gym Finder Search Used: once per kind per visit.
  const searchUsedRef = useRef(new Set<GymFinderSearchKind>());
  const reportSearchUsed = useCallback((kind: GymFinderSearchKind) => {
    if (searchUsedRef.current.has(kind)) {
      return;
    }
    searchUsedRef.current.add(kind);
    const event = gymFinderSearchUsed({ surface: GYM_FINDER_SURFACE, kind });
    track(event.name, event.properties);
  }, []);

  const gymSuggestions = useGymNameSuggestions({
    text: inputText,
    enabled: searchLabel === null,
    loadedGyms,
    origin: deviceCoords ?? center,
    distanceLabel,
  });

  // Move the view (and the camera) to a chosen point under this label.
  const showPicked = useCallback(
    (view: PickedView, fitFilter?: (filter: WallFinderFilter) => WallFinderFilter) => {
      setPicked(view);
      lookAt(view.center, fitFilter);
      moveCameraTo(view.center);
    },
    [lookAt, moveCameraTo],
  );

  // Drop a chosen city: back to the climber's fix, or out to the world when
  // there is none. The list and the map move together.
  const leaveSelectedPlace = useCallback(
    (clearFilters: boolean) => {
      setPicked(null);
      clearSelection();
      const fix = leaveView({ clearFilters });
      if (fix) {
        moveCameraTo(fix);
      } else {
        showWorld();
      }
    },
    [clearSelection, leaveView, moveCameraTo, showWorld],
  );

  // ⌖: the climber's own area. The view moves with the camera, as a picked
  // place does (a flight we asked for never reads as a pan): the centre becomes
  // the fix, and a searched town, its caption and the typed text go.
  const showDeviceArea = useCallback(
    (coords: Coords) => {
      searchGenerationRef.current += 1;
      setInputText('');
      setPicked(null);
      lookAt(coords);
      moveCameraTo(coords);
    },
    [lookAt, moveCameraTo],
  );

  // ⌖ while the fix is still on its way: the last position, as on opening. No
  // view is chosen, so the map moves on to the fix unless the climber steps in.
  const followDevice = useCallback(() => {
    searchGenerationRef.current += 1;
    setInputText('');
    setPicked(null);
    clearSelection();
    const lastKnown = leaveView({ clearFilters: false, clearName: true });
    if (lastKnown) {
      moveCameraTo(lastKnown);
    }
  }, [clearSelection, leaveView, moveCameraTo]);

  const onSelectPlace = useCallback(
    (place: PlaceSuggestion) => {
      searchGenerationRef.current += 1;
      const coords = { latitude: place.latitude, longitude: place.longitude };
      const label = placeSuggestionLabel(place);
      setInputText(label);
      clearSelection();
      showPicked({ label, center: coords, measureFrom: coords });
      reportSearchUsed('town');
    },
    [clearSelection, showPicked, reportSearchUsed],
  );

  const onChangeSearchText = useCallback(
    (text: string) => {
      searchGenerationRef.current += 1;
      setInputText(text);
      // Editing a selected city must not leave its invisible geographic filter
      // attached to a later gym-name search (native gets town suggestions too).
      if (searchLabel !== null) {
        leaveSelectedPlace(false);
      }
    },
    [searchLabel, leaveSelectedPlace],
  );

  // A gym picked from the suggestions (or Enter on the first one): look around it,
  // open, minus any chip that hides it. One without a pin opens its own page.
  const onSelectGym = useCallback(
    (gym: GymFinderGym) => {
      searchGenerationRef.current += 1;
      reportSearchUsed('name');
      if (!Number.isFinite(gym.latitude) || !Number.isFinite(gym.longitude)) {
        openGymPage(gym.uuid);
        return;
      }
      const coords = { latitude: gym.latitude as number, longitude: gym.longitude as number };
      setInputText(gym.name);
      openGym(gym.uuid);
      showPicked({ label: gym.name, center: coords, measureFrom: null }, (filter) =>
        boardFilterShowingGym(filter, gym.boardSummaries),
      );
    },
    [openGym, openGymPage, showPicked, reportSearchUsed],
  );

  // Enter with no suggestion to take (the field takes row 1 when it shows one).
  const onSubmitSearch = useCallback(async () => {
    const generation = ++searchGenerationRef.current;
    const text = inputText.trim();
    clearSelection();
    if (!text) {
      setPicked(null);
      resetFilter();
      return;
    }
    if (searchLabel !== null) {
      // The chosen city is already applied. Submitting its display label must
      // not reinterpret it as a gym name.
      return;
    }
    // Expo's geocoder is native-only.
    const coords = Platform.OS !== 'web' && looksLikePostcode(text) ? await geocode(text) : null;
    if (generation !== searchGenerationRef.current) {
      return;
    }
    if (coords) {
      showPicked({ label: text, center: coords, measureFrom: coords });
      reportSearchUsed('town');
    } else {
      filterByName(text);
      reportSearchUsed('name');
    }
  }, [inputText, searchLabel, geocode, clearSelection, resetFilter, showPicked, filterByName, reportSearchUsed]);

  // Clear everything and snap back to the device location.
  const clearSearch = useCallback(() => {
    searchGenerationRef.current += 1;
    setInputText('');
    leaveSelectedPlace(true);
  }, [leaveSelectedPlace]);

  // Rows measure from the searched town while it is shown (the list is sorted
  // around it), else from the climber, else from a picked gym; never from a pan.
  const distanceOrigin =
    searchLabel === null || picked === null ? deviceCoords : (picked.measureFrom ?? deviceCoords ?? viewCenter);

  return useMemo(
    () => ({
      inputText,
      searchLabel,
      distanceOrigin,
      isGeocoding,
      gymSuggestions,
      onChangeSearchText,
      onSubmitSearch,
      onSelectPlace,
      onSelectGym,
      clearSearch,
      showDeviceArea,
      followDevice,
    }),
    [
      inputText,
      searchLabel,
      distanceOrigin,
      isGeocoding,
      gymSuggestions,
      onChangeSearchText,
      onSubmitSearch,
      onSelectPlace,
      onSelectGym,
      clearSearch,
      showDeviceArea,
      followDevice,
    ],
  );
}

export type GymFinderSearchState = ReturnType<typeof useGymFinderSearch>;
