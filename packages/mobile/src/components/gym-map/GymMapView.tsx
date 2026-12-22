import { memo, type ReactNode, type Ref } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GYM_FINDER_COPY, copy as copyRef, type GymRowModel } from '@boardsesh/gym-finder';
import { useTheme } from '../../providers/theme-provider';
import { shadows, spacing } from '../../theme/tokens';
import type { GymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';
import { ChromeIconButton } from '../ChromeIconButton';
import { GymMapPanel, type GymMapPanelHandle } from './GymMapPanel';
import type { GymPanelDetent } from './gym-map-panel-steps';

export type LocateIcon = 'location.slash' | 'location.fill' | 'location';

export type GymMapViewProps = {
  copy: GymFinderCopy;
  /** The map, or null when this build has no maps. It fills the frame above the peek line. */
  map: ReactNode;
  mapHeight: number;
  locateIcon: LocateIcon;
  onClose: () => void;
  onLocate: () => void;
  panelRef?: Ref<GymMapPanelHandle>;
  onDetentChange?: (detent: GymPanelDetent) => void;
  /** The search field at the top of the panel. */
  search: ReactNode;
  /** The chip row under the field: Filters, the pinned board types, More. */
  chips?: ReactNode;
  /** The state line and location prompt above the rows. */
  status: ReactNode;
  rows: readonly GymRowModel[];
  onPressRow: (slug: string) => void;
  onPressInRow: (slug: string) => void;
  /** The place card, which replaces the rows while a gym is selected. */
  card: ReactNode;
  /** Sheets over the whole screen. */
  children?: ReactNode;
};

/**
 * The full-screen gym map as props (picks A1, D1, E1): the map ends at the
 * peek line, ✕ and ⌖ float over it, and the panel holds search, the chips,
 * the state line, the rows or the place card. `GymMapScreen` feeds it live data;
 * stories feed it fixtures.
 */
export const GymMapView = memo(function GymMapView({
  copy,
  map,
  mapHeight,
  locateIcon,
  onClose,
  onLocate,
  panelRef,
  onDetentChange,
  search,
  chips,
  status,
  rows,
  onPressRow,
  onPressInRow,
  card,
  children,
}: GymMapViewProps) {
  const insets = useSafeAreaInsets();
  const { systemColors } = useTheme();
  const floating = [shadows.sm, { backgroundColor: systemColors.secondaryBackground }];
  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      {map ? <View style={[styles.map, { height: mapHeight }]}>{map}</View> : null}
      <View style={[styles.controls, { paddingTop: insets.top + spacing[2] }]} pointerEvents="box-none">
        <ChromeIconButton
          icon="close"
          onPress={onClose}
          accessibilityLabel={copy.render(copyRef(GYM_FINDER_COPY.map.close))}
          style={floating}
          testID="gym-map-close"
        />
        <ChromeIconButton
          icon={locateIcon}
          role="action"
          onPress={onLocate}
          accessibilityLabel={copy.render(copyRef(GYM_FINDER_COPY.map.locate))}
          style={floating}
          testID="gym-map-locate"
        />
      </View>
      <GymMapPanel
        ref={panelRef}
        copy={copy}
        mapAvailable={Boolean(map)}
        onDetentChange={onDetentChange}
        header={
          <>
            {search}
            {chips}
          </>
        }
        listHeader={status}
        rows={rows}
        onPressRow={onPressRow}
        onPressInRow={onPressInRow}
        card={card}
      />
      {children}
    </View>
  );
});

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
