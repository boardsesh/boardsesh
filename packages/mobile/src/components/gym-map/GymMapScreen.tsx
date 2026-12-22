import { useCallback, useMemo } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { gymFinderAddMyGymTapped } from '@boardsesh/analytics';
import { GYM_FINDER_COPY, copy as copyRef } from '@boardsesh/gym-finder';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useTheme } from '../../providers/theme-provider';
import { track } from '../../lib/analytics';
import { openAppSettings } from '../../lib/open-app-settings';
import { wizardWhereHref } from '../../lib/boards/add-board-wizard';
import { deviceDistanceUnits } from '../../lib/gym-finder-distance';
import { nativeMapPins } from '../../lib/gym-map/map-pins';
import { useGymSearchRecents } from '../../lib/gym-map/gym-search-recents';
import { ClaimGymSheet } from '../gym-directory/ClaimGymSheet';
import { panelBoxHeight, useKeyboardOverlap } from '../gym-directory/panel-keyboard';
import { gymMapSuggestionsBottom } from './gym-map-panel-steps';
import { GymMapCanvas } from './GymMapCanvas';
import { GymMapSameSpotHeader } from './GymMapSameSpotHeader';
import { GymMapSearch } from './GymMapSearch';
import { GymMapStatus, type GymMapActions } from './GymMapStatus';
import { GymMapView, type LocateIcon } from './GymMapView';
import { GymPlaceCard } from './GymPlaceCard';
import { useGymMapScreen } from './use-gym-map-screen';

/**
 * The full-screen gym map (epic #8961, picks A1, D1, E1): every listed gym on
 * the map from the cached snapshot, a panel you drag or tap between three
 * heights, and a place card for the selected gym. This container wires live
 * data into `GymMapView`.
 */
export function GymMapScreen() {
  const model = useGymMapScreen();
  const { copy, picks, camera, location, state } = model;
  const router = useRouter();
  const { t } = useTranslation('boards');
  const { colorScheme } = useTheme();
  const units = useMemo(deviceDistanceUnits, []);
  const scheme = colorScheme === 'light' ? 'lightMap' : 'darkMap';

  const clusterTitle = useCallback(
    (count: number) => copy.render(copyRef(GYM_FINDER_COPY.map.cluster, { count })),
    [copy],
  );
  const pins = useMemo(
    () => nativeMapPins(model.markers, { scheme, selectedSlug: model.selectedSlug, clusterTitle }),
    [model.markers, scheme, model.selectedSlug, clusterTitle],
  );

  const { request } = location;
  const { retry, goToNearest, search } = model;
  const handlers = useMemo<GymMapActions>(
    () => ({
      retry,
      allowLocation: () => void request(),
      openSettings: () => void openAppSettings(),
      goToNearest,
      addGym: () => {
        const event = gymFinderAddMyGymTapped('gyms_map');
        track(event.name, event.properties);
        router.push(wizardWhereHref({ entry: 'empty_state' }));
      },
      clearFilters: undefined,
      // Hidden-listing search comes with the gym page's full search: a follow-up.
      searchAllListings: undefined,
      retrySearch: search.retryPlaces,
    }),
    [retry, request, goToNearest, router, search.retryPlaces],
  );

  const { panelRef } = model;
  const { setFocused } = search;
  // The panel ends at the keyboard's top; the suggestions scroll above it.
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const keyboardOverlap = useKeyboardOverlap();
  const suggestionsBottom = gymMapSuggestionsBottom(panelBoxHeight(windowHeight, keyboardOverlap), insets.top);
  const onSearchFocus = useCallback(
    (focused: boolean) => {
      setFocused(focused);
      if (focused) {
        panelRef.current?.snapTo('high');
      }
    },
    [panelRef, setFocused],
  );
  const recents = useGymSearchRecents();
  const { activate } = picks;
  const onUseBoard = useCallback((board: UserBoard) => activate(board, 'place_card'), [activate]);

  return (
    <GymMapView
      copy={copy}
      map={
        model.mapAvailable ? (
          <GymMapCanvas
            ref={camera.canvasRef}
            initialCamera={camera.initialCamera}
            mapWidth={camera.mapSize.width}
            pins={pins}
            showsUserLocation={location.permission === 'granted'}
            userLocation={model.userLocation}
            onSettle={camera.onSettle}
            onPinPress={model.onPinPress}
            onUnavailable={model.onMapUnavailable}
          />
        ) : null
      }
      mapHeight={camera.mapSize.height}
      locateIcon={locateIconFor(location.permission, location.coords !== null)}
      onClose={picks.closeScreen}
      onLocate={model.onLocate}
      panelRef={panelRef}
      onDetentChange={model.setDetent}
      search={
        <GymMapSearch
          text={search.text}
          query={search.query}
          picked={search.picked}
          listOpen={search.listOpen}
          isGeocoding={search.isGeocoding}
          suggestions={search.suggestions}
          onChangeText={search.onChangeText}
          onSubmit={search.onSubmit}
          clear={search.clear}
          recents={recents}
          yourGyms={model.yourGyms}
          units={units}
          copy={copy}
          suggestionsBottom={suggestionsBottom}
          onPick={search.pick}
          onPickRecent={search.openRecent}
          onPickGym={search.openGym}
          onNearMe={model.onLocate}
          onFocusChange={onSearchFocus}
        />
      }
      status={
        model.sameSpotCount !== null ? (
          <GymMapSameSpotHeader count={model.sameSpotCount} copy={copy} onClose={model.closeSameSpot} />
        ) : (
          <GymMapStatus state={state} handlers={handlers} copy={copy} />
        )
      }
      rows={model.rows}
      onPressRow={model.onPressRow}
      onPressInRow={model.onPressInRow}
      card={
        model.selectedGym ? (
          <GymPlaceCard
            key={model.selectedGym.slug}
            gym={model.selectedGym}
            context={model.context}
            copy={copy}
            onClose={model.closeCard}
            onUse={onUseBoard}
            onSeeGym={picks.openGymPage}
            onClaim={picks.onClaimGym}
          />
        ) : null
      }
    >
      {/* The back label on the gym page pushed over the map. */}
      <Stack.Screen options={{ title: t('mobile.gyms.title') }} />
      {picks.claimTargetGym ? (
        <ClaimGymSheet
          key={picks.claimTargetGym.uuid}
          sheetRef={picks.claimSheetRef}
          gym={picks.claimTargetGym}
          onClosed={picks.onClaimSheetClosed}
        />
      ) : null}
    </GymMapView>
  );
}

/** ⌖: slashed while location is off for the app; filled once the blue dot is known. */
function locateIconFor(permission: string, located: boolean): LocateIcon {
  if (permission === 'blocked') {
    return 'location.slash';
  }
  return located ? 'location.fill' : 'location';
}
