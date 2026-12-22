import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions, type AccessibilityActionEvent } from 'react-native';
import Animated from 'react-native-reanimated';
import { GestureDetector } from 'react-native-gesture-handler';
import { FlashList, type FlashListRef, type ListRenderItemInfo } from '@shopify/flash-list';
import { GYM_FINDER_COPY, copy as copyRef, type GymRowModel } from '@boardsesh/gym-finder';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, shadows, spacing } from '../../theme/tokens';
import { panelBoxHeight, useKeyboardOverlap } from '../gym-directory/panel-keyboard';
import { useGymPanelGesture } from '../gym-directory/use-gym-panel-gesture';
import type { GymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';
import { GymMapRow } from './GymMapRow';
import { GymMapPanelScrollContext, PANEL_LIST_PROPS, type GymMapPanelScroll } from './gym-map-panel-scroll';
import {
  detentAfterAdjust,
  GYM_MAP_HANDLE_TARGET,
  GYM_MAP_PANEL_GEOMETRY,
  nextDetentOnTap,
  type GymPanelDetent,
} from './gym-map-panel-steps';

const DETENT_COPY = {
  low: GYM_FINDER_COPY.map.panelLow,
  medium: GYM_FINDER_COPY.map.panelHalf,
  high: GYM_FINDER_COPY.map.panelFull,
} as const;

const HANDLE_ACTIONS = [{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }] as const;

const keyExtractor = (row: GymRowModel) => row.key;

export type GymMapPanelHandle = {
  snapTo: (detent: GymPanelDetent) => void;
  /** Peek → half, never down (a pin tap). */
  ensureVisible: () => void;
  /** Back to the first row: a searched place lists a new area. */
  scrollToTop: () => void;
};

export type GymMapPanelProps = {
  copy: GymFinderCopy;
  /** False when the map can't draw: the panel takes the screen and has no peek. */
  mapAvailable: boolean;
  /** The search field: visible at every height. */
  header: ReactNode;
  /** The state line and location prompt above the rows. */
  listHeader: ReactNode;
  rows: readonly GymRowModel[];
  onPressRow: (slug: string) => void;
  onPressInRow: (slug: string) => void;
  /**
   * The place card replaces the rows while a gym is selected. It renders its
   * own FlashList with `useGymMapPanelListProps()`, so it scrolls and drags
   * like the rows.
   */
  card: ReactNode;
  onDetentChange?: (detent: GymPanelDetent) => void;
};

/**
 * The map's one panel (pick A1). Drag the handle or header between three
 * heights, or tap the handle to step them. Map pans and zooms never move it.
 */
export const GymMapPanel = memo(
  forwardRef<GymMapPanelHandle, GymMapPanelProps>(function GymMapPanel(
    { copy, mapAvailable, header, listHeader, rows, onPressRow, onPressInRow, card, onDetentChange },
    ref,
  ) {
    const theme = useTheme();
    const { systemColors } = theme;
    // The panel ends at the keyboard's top while you type, so no row or suggestion hides under it.
    const keyboardOverlap = useKeyboardOverlap();
    const { height: windowHeight } = useWindowDimensions();
    const panel = useGymPanelGesture({
      mapAvailable,
      geometry: GYM_MAP_PANEL_GEOMETRY,
      availableHeight: panelBoxHeight(windowHeight, keyboardOverlap),
    });
    const { snapTo, ensureVisible, settledDetent } = panel;
    const listRef = useRef<FlashListRef<GymRowModel>>(null);
    useImperativeHandle(
      ref,
      () => ({
        snapTo,
        ensureVisible,
        scrollToTop: () => listRef.current?.scrollToOffset({ offset: 0, animated: false }),
      }),
      [snapTo, ensureVisible],
    );
    // The camera aims above the panel, so the screen hears where it settled.
    useEffect(() => onDetentChange?.(settledDetent), [onDetentChange, settledDetent]);
    // A map that gives up after opening (it threw, or never loaded) leaves the panel at full.
    const hadMap = useRef(mapAvailable);
    useEffect(() => {
      if (hadMap.current && !mapAvailable) {
        snapTo('high');
      }
      hadMap.current = mapAvailable;
    }, [mapAvailable, snapTo]);

    const onHandlePress = useCallback(
      () => snapTo(nextDetentOnTap(settledDetent, mapAvailable)),
      [snapTo, settledDetent, mapAvailable],
    );
    const onHandleAction = useCallback(
      (event: AccessibilityActionEvent) => {
        const action = event.nativeEvent.actionName;
        if (action === 'increment' || action === 'decrement') {
          snapTo(detentAfterAdjust(settledDetent, action, mapAvailable));
        } else if (action === 'activate') {
          snapTo(nextDetentOnTap(settledDetent, mapAvailable));
        }
      },
      [snapTo, settledDetent, mapAvailable],
    );
    const { scrollEnabled, onListScroll } = panel;
    const scroll = useMemo<GymMapPanelScroll>(
      () => ({ scrollEnabled, onScroll: onListScroll }),
      [scrollEnabled, onListScroll],
    );
    const renderItem = useCallback(
      ({ item }: ListRenderItemInfo<GymRowModel>) => (
        <GymMapRow model={item} copy={copy} onPress={onPressRow} onPressIn={onPressInRow} />
      ),
      [copy, onPressRow, onPressInRow],
    );

    return (
      <Animated.View style={[styles.panel, { height: panel.panelHeight }, panel.panelAnimatedStyle]}>
        <View
          style={[
            styles.surface,
            theme.sheet.corners ?? styles.defaultCorners,
            shadows.lg,
            { backgroundColor: systemColors.secondaryBackground, borderTopColor: systemColors.separator },
          ]}
        >
          <GestureDetector gesture={panel.gesture}>
            <View style={styles.fill}>
              <View style={styles.header} onLayout={panel.onHeaderLayout}>
                <Pressable
                  onPress={onHandlePress}
                  accessibilityRole="adjustable"
                  accessibilityLabel={copy.render(copyRef(GYM_FINDER_COPY.map.panel))}
                  accessibilityValue={{ text: copy.render(copyRef(DETENT_COPY[settledDetent])) }}
                  accessibilityActions={HANDLE_ACTIONS}
                  onAccessibilityAction={onHandleAction}
                  style={styles.handleHit}
                  testID="gym-map-panel-handle"
                >
                  <View style={[styles.handle, theme.sheet.handleStyle]} />
                </Pressable>
                {header}
              </View>
              <GymMapPanelScrollContext.Provider value={scroll}>
                <GestureDetector gesture={panel.nativeGesture}>
                  {card ?? (
                    <FlashList
                      ref={listRef}
                      data={rows}
                      renderItem={renderItem}
                      keyExtractor={keyExtractor}
                      ListHeaderComponent={<>{listHeader}</>}
                      scrollEnabled={scrollEnabled}
                      onScroll={onListScroll}
                      {...PANEL_LIST_PROPS}
                    />
                  )}
                </GestureDetector>
              </GymMapPanelScrollContext.Provider>
            </View>
          </GestureDetector>
        </View>
        {keyboardOverlap > 0 ? (
          // The panel ends at the keyboard's top, and the keyboard's glass is
          // see-through: this fills behind it in the panel's colour, so the map
          // never shows between the suggestions and the keys (a05).
          <View
            pointerEvents="none"
            testID="gym-map-panel-keyboard-fill"
            style={[
              styles.keyboardFill,
              { height: keyboardOverlap, backgroundColor: systemColors.secondaryBackground },
            ]}
          />
        ) : null}
      </Animated.View>
    );
  }),
);

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  surface: {
    flex: 1,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  defaultCorners: {
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
  },
  fill: {
    flex: 1,
  },
  header: {
    paddingHorizontal: spacing[4],
    gap: spacing[2],
    paddingBottom: spacing[2],
    // Above the list, so the search field's floating town suggestions draw over it.
    zIndex: 1,
  },
  // The bar sits where it always did (8 pt under the panel's top); the box
  // reaches down to the search field, which follows it without the header gap.
  handleHit: {
    alignSelf: 'center',
    width: GYM_MAP_HANDLE_TARGET.width,
    height: GYM_MAP_HANDLE_TARGET.height,
    paddingTop: spacing[2],
    marginBottom: -spacing[2],
  },
  handle: {
    alignSelf: 'center',
  },
  keyboardFill: {
    position: 'absolute',
    top: '100%',
    left: 0,
    right: 0,
  },
});
