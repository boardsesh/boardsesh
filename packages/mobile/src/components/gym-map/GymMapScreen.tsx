import { useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { gymFinderAddMyGymTapped } from '@boardsesh/analytics';
import { GYM_FINDER_COPY, copy as copyRef } from '@boardsesh/gym-finder';
import { useTheme } from '../../providers/theme-provider';
import { shadows, spacing } from '../../theme/tokens';
import { track } from '../../lib/analytics';
import { openAppSettings } from '../../lib/open-app-settings';
import { wizardWhereHref } from '../../lib/boards/add-board-wizard';
import { deviceDistanceUnits } from '../../lib/gym-finder-distance';
import { nativeMapPins } from '../../lib/gym-map/map-pins';
import { ChromeIconButton } from '../ChromeIconButton';
import { ClaimGymSheet } from '../gym-directory/ClaimGymSheet';
import { GymMapCanvas } from './GymMapCanvas';
import { GymMapPanel } from './GymMapPanel';
import { GymMapSearch } from './GymMapSearch';
import { GymMapStatus, type GymMapActions } from './GymMapStatus';
import { GymPlaceCard } from './GymPlaceCard';
import { useGymMapScreen } from './use-gym-map-screen';

/**
 * The full-screen gym map (epic #8961, picks A1, D1, E1): every listed gym on
 * the map from the cached snapshot, a panel you drag or tap between three
 * heights, and a place card for the selected gym.
 */
export function GymMapScreen() {
  const model = useGymMapScreen();
  const { copy, picks, camera, location, state } = model;
  const router = useRouter();
  const { t } = useTranslation('boards');
  const insets = useSafeAreaInsets();
  const { systemColors, colorScheme } = useTheme();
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
  const { retry, goToNearest } = model;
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
      searchAllListings: undefined,
      retrySearch: undefined,
    }),
    [retry, request, goToNearest, router],
  );

  const { panelRef, selectGym, flyToPlace, clearPlace } = model;
  const onSearchFocus = useCallback(
    (focused: boolean) => {
      if (focused) {
        panelRef.current?.snapTo('high');
      }
    },
    [panelRef],
  );
  const onSearchGym = useCallback((gym: Parameters<typeof selectGym>[0]) => selectGym(gym, 'list'), [selectGym]);

  const locateIcon = locateIconFor(location.permission, location.coords !== null);

  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      {/* The back label on the gym page pushed over the map. */}
      <Stack.Screen options={{ title: t('mobile.gyms.title') }} />
      {model.mapAvailable ? (
        <GymMapCanvas
          ref={camera.canvasRef}
          initialCamera={camera.initialCamera}
          pins={pins}
          showsUserLocation={location.permission === 'granted'}
          onSettle={camera.onSettle}
          onPinPress={model.onPinPress}
          onUnavailable={model.onMapUnavailable}
          style={[styles.map, { height: camera.mapSize.height }]}
        />
      ) : null}
      <View style={[styles.controls, { paddingTop: insets.top + spacing[2] }]} pointerEvents="box-none">
        <ChromeIconButton
          icon="close"
          onPress={picks.closeScreen}
          accessibilityLabel={copy.render(copyRef(GYM_FINDER_COPY.map.close))}
          style={[shadows.sm, { backgroundColor: systemColors.secondaryBackground }]}
          testID="gym-map-close"
        />
        <ChromeIconButton
          icon={locateIcon}
          role="action"
          onPress={model.onLocate}
          accessibilityLabel={copy.render(copyRef(GYM_FINDER_COPY.map.locate))}
          style={[shadows.sm, { backgroundColor: systemColors.secondaryBackground }]}
          testID="gym-map-locate"
        />
      </View>
      <GymMapPanel
        ref={panelRef}
        copy={copy}
        onDetentChange={model.setDetent}
        header={
          <GymMapSearch
            gyms={model.gymsForSearch}
            origin={model.searchOrigin}
            units={units}
            copy={copy}
            onSelectGym={onSearchGym}
            onSelectPlace={flyToPlace}
            onClearPlace={clearPlace}
            onFocusChange={onSearchFocus}
          />
        }
        listHeader={<GymMapStatus state={state} handlers={handlers} copy={copy} />}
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
              onUse={(board) => picks.activate(board)}
              onSeeGym={picks.openGymPage}
              onClaim={picks.onClaimGym}
            />
          ) : null
        }
      />
      {picks.claimTargetGym ? (
        <ClaimGymSheet
          key={picks.claimTargetGym.uuid}
          sheetRef={picks.claimSheetRef}
          gym={picks.claimTargetGym}
          onClosed={picks.onClaimSheetClosed}
        />
      ) : null}
    </View>
  );
}

/** ⌖: slashed while location is off for the app; filled once the blue dot is known. */
function locateIconFor(permission: string, located: boolean): 'location.slash' | 'location.fill' | 'location' {
  if (permission === 'blocked') {
    return 'location.slash';
  }
  return located ? 'location.fill' : 'location';
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  map: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  controls: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
  },
});
