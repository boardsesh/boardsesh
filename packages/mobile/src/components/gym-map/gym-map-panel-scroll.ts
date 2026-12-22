import { createContext, useContext, useMemo } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

/** What the panel's drag needs from the one list inside it. */
export type GymMapPanelScroll = {
  /** The list scrolls only at full height; below it the whole panel drags instead. */
  scrollEnabled: boolean;
  /** Tells the drag whether the list is at its top. */
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
};

/** The same for every list in the panel: no bounce, so a pull down at the top drags the panel. */
export const PANEL_LIST_PROPS = {
  scrollEventThrottle: 16,
  bounces: false,
  overScrollMode: 'never',
  showsVerticalScrollIndicator: false,
  keyboardShouldPersistTaps: 'handled',
} as const;

const noop = () => undefined;

/**
 * Lets content the panel is handed (the place card) render its own
 * virtualized list and still scroll and drag like the panel's area list.
 */
export const GymMapPanelScrollContext = createContext<GymMapPanelScroll>({ scrollEnabled: true, onScroll: noop });

/** The props a list inside the map's panel spreads onto its FlashList. */
export function useGymMapPanelListProps() {
  const { scrollEnabled, onScroll } = useContext(GymMapPanelScrollContext);
  return useMemo(() => ({ ...PANEL_LIST_PROPS, scrollEnabled, onScroll }), [scrollEnabled, onScroll]);
}
