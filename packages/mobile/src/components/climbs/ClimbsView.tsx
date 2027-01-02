import { memo, useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import {
  StyleSheet,
  View,
  type ColorValue,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { FlashList, type FlashListProps, type FlashListRef } from '@shopify/flash-list';
import type { Climb } from '@boardsesh/shared-schema';
import { noteClimbsTouched } from '../../lib/gym-arrival/arrival-climbs-visit';
import { NudgeViewport, useNudgeViewport } from '../../lib/offline-nudges/nudge-viewport';
import { useTheme } from '../../providers/theme-provider';
import { ContentRenderMarker } from '../ContentRenderObserver';
import { homeTouchHandlers } from '../home/home-touch';
import { ClimbListThumbnailSizeContext, type ClimbListThumbnailSize } from '../climb-list-thumbnail-metrics';

export type ClimbsViewProps = {
  listProps: FlashListProps<Climb>;
  listRef?: Ref<FlashListRef<Climb>>;
  thumbnailSize: ClimbListThumbnailSize;
  clipStyle?: StyleProp<ViewStyle>;
  onClipLayout?: (event: LayoutChangeEvent) => void;
  placeholder?: boolean;
  /** Native headers and filter controls share this slot in production and stories. */
  chrome?: ReactNode;
  overlays?: ReactNode;
  /** Controller-owned scroll reset and optional render prewarming. */
  listReset?: ReactNode;
  listEffects?: ReactNode;
};

/** They only listen. Once the list is in use, gym arrival no longer changes the board under it. */
const touchHandlers = {
  ...homeTouchHandlers,
  onTouchStart: () => {
    homeTouchHandlers.onTouchStart();
    noteClimbsTouched();
  },
};

/**
 * The Climbs screen's virtualized presentation. Its caller supplies rows, states,
 * actions and chrome; rendering this view never starts a search or changes a board.
 */
export function ClimbsView({
  listProps,
  listRef,
  thumbnailSize,
  clipStyle,
  onClipLayout,
  placeholder = false,
  chrome,
  overlays,
  listReset,
  listEffects,
}: ClimbsViewProps) {
  const { systemColors } = useTheme();
  const clipRef = useRef<React.ComponentRef<typeof View>>(null);
  const viewport = useNudgeViewport(clipRef);
  const { onScroll, onScrollBeginDrag } = listProps;
  // A trackpad or a mouse wheel scrolls without a touch.
  const handleScrollBeginDrag = useCallback<NonNullable<FlashListProps<Climb>['onScrollBeginDrag']>>(
    (event) => {
      noteClimbsTouched();
      onScrollBeginDrag?.(event);
    },
    [onScrollBeginDrag],
  );
  // Only an empty list can host the catalog offer. Leave row scrolling untouched.
  const isEmpty = !listProps.data?.length;
  const onEmptyLayout = useCallback(
    (event: LayoutChangeEvent) => {
      onClipLayout?.(event);
      viewport.onScroll();
    },
    [onClipLayout, viewport],
  );
  const onEmptyScroll = useCallback<NonNullable<FlashListProps<Climb>['onScroll']>>(
    (event) => {
      onScroll?.(event);
      viewport.onScroll();
    },
    [onScroll, viewport],
  );
  return (
    <View
      testID="climbs-screen"
      style={[styles.container, { backgroundColor: systemColors.background }]}
      {...touchHandlers}
    >
      <ContentRenderMarker route="/climbs" count={listProps.data?.length ?? 0} />
      <View
        ref={clipRef}
        collapsable={false}
        style={[styles.listClip, clipStyle]}
        onLayout={isEmpty ? onEmptyLayout : onClipLayout}
      >
        {listReset}
        <ClimbListThumbnailSizeContext.Provider value={thumbnailSize}>
          <NudgeViewport.Provider value={viewport}>
            {/* FlashList must remount when changing between its grid and linear layouts. */}
            <FlashList
              key={`climb-list-${listProps.numColumns ?? 1}-columns`}
              ref={listRef}
              testID="climb-list"
              {...listProps}
              onScroll={isEmpty ? onEmptyScroll : onScroll}
              onScrollBeginDrag={handleScrollBeginDrag}
            />
          </NudgeViewport.Provider>
          {listEffects}
        </ClimbListThumbnailSizeContext.Provider>
      </View>
      <PlaceholderTint active={placeholder} color={systemColors.background} />
      {chrome}
      {overlays}
    </View>
  );
}

const PLACEHOLDER_TINT_DELAY_MS = 500;

// Delay the stale-result tint without re-rendering the list. A group opacity on
// the scrolling wrapper would force offscreen compositing on every frame.
const PlaceholderTint = memo(function PlaceholderTint({ active, color }: { active: boolean; color: ColorValue }) {
  const [isDelayElapsed, setIsDelayElapsed] = useState(false);
  const isDelayElapsedRef = useRef(isDelayElapsed);
  isDelayElapsedRef.current = isDelayElapsed;
  useEffect(() => {
    if (!active) {
      if (isDelayElapsedRef.current) {
        setIsDelayElapsed(false);
      }
      return;
    }
    const handle = setTimeout(() => setIsDelayElapsed(true), PLACEHOLDER_TINT_DELAY_MS);
    return () => clearTimeout(handle);
  }, [active]);
  if (!active || !isDelayElapsed) {
    return null;
  }
  return (
    <View
      testID="climb-list-placeholder-tint"
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.placeholderTint, { backgroundColor: color }]}
    />
  );
});

const styles = StyleSheet.create({
  container: { flex: 1 },
  listClip: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  placeholderTint: { opacity: 0.4 },
});
