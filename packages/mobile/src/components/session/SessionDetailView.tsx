import { FlashList, type FlashListProps, type FlashListRef } from '@shopify/flash-list';
import { HeaderHeightContext } from 'expo-router/react-navigation';
import { use, useCallback, useState, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HorizontalSafeAreaApplied, useHorizontalSafeArea } from '../../hooks/use-horizontal-safe-area';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Icon } from '../Icon';
import { headerNameOpacity } from '../playlist/playlist-header-scroll';
import { PlaylistCollapsedHeaderBar } from '../playlist/PlaylistCollapsedHeaderBar';
import { Text } from '../Text';
import { SessionLight, usePageColor } from './page/SessionLight';
import { workoutClimbsRowKey, workoutClimbsRowType, type WorkoutClimbsRow } from './workout/workout-climb-rows';

const NAV_BAR_HEIGHT = 44;
/** The share button. */
const BAR_BUTTON_WIDTH = 44;
/** How far the page scrolls while the light at its top goes out, so that it is never behind the climbs. */
const LIGHT_FADE = 260;

/** The room that the header takes over the page, status bar included. */
function useSessionHeaderHeight(): number {
  const { top } = useSafeAreaInsets();
  return use(HeaderHeightContext) || top + NAV_BAR_HEIGHT;
}

/** What the page tells its head, and the other way round. */
export type SessionHeadRoom = {
  headerHeight: number;
  /** Where the title ends, for the bar that takes it over. */
  onTitleEnd: (bottom: number) => void;
};

type SessionDetailViewProps = {
  loading: boolean;
  found: boolean;
  title: string;
  /** The grade that colours the light at the top, as the server writes it. */
  lightGrade: string | null;
  rows: WorkoutClimbsRow[];
  renderItem: FlashListProps<WorkoutClimbsRow>['renderItem'];
  listRef?: Ref<FlashListRef<WorkoutClimbsRow>>;
  onLoad?: FlashListProps<WorkoutClimbsRow>['onLoad'];
  onViewableItemsChanged?: FlashListProps<WorkoutClimbsRow>['onViewableItemsChanged'];
  /** All of the page above its climbs. */
  renderHeader?: (room: SessionHeadRoom) => ReactNode;
  overlays?: ReactNode;
  paddingBottom: number;
};

export function SessionDetailView({
  loading,
  found,
  title,
  lightGrade,
  rows,
  renderItem,
  onViewableItemsChanged,
  listRef,
  onLoad,
  renderHeader,
  overlays,
  paddingBottom,
}: SessionDetailViewProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  const { top } = useSafeAreaInsets();
  const sideInsets = useHorizontalSafeArea();
  const headerHeight = useSessionHeaderHeight();
  const pageColor = usePageColor();
  const scrollY = useSharedValue(0);
  const titleEnd = useSharedValue(0);
  const [onTitleEnd] = useState(() => (bottom: number) => {
    titleEnd.value = bottom;
  });
  const handleScroll = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollY.value = nativeEvent.contentOffset.y;
    },
    [scrollY],
  );
  const barStyle = useAnimatedStyle(() => ({
    opacity: headerNameOpacity(scrollY.value, titleEnd.value, headerHeight),
  }));
  const lightStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, 1 - scrollY.value / LIGHT_FADE)),
  }));
  if (loading) {
    return (
      <View style={[styles.centered, { backgroundColor: pageColor }]}>
        <ActivityIndicator size="large" />
      </View>
    );
  }
  if (!found) {
    return (
      <View style={[styles.centered, { backgroundColor: pageColor }]}>
        <Icon name="history" size={48} color={systemColors.tertiaryLabel} />
        <Text variant="headline" color={systemColors.secondaryLabel} style={styles.notFound}>
          {t('mobileDetail.notFound')}
        </Text>
      </View>
    );
  }
  return (
    <View testID="session-detail-screen" style={[styles.page, { backgroundColor: pageColor }]}>
      {/* The list stays the first child: react-native-screens looks for it there. */}
      <View style={[styles.flex, { paddingLeft: sideInsets.left, paddingRight: sideInsets.right }]}>
        <HorizontalSafeAreaApplied>
          <FlashList
            ref={listRef}
            onLoad={onLoad}
            data={rows}
            renderItem={renderItem}
            onViewableItemsChanged={onViewableItemsChanged}
            keyExtractor={workoutClimbsRowKey}
            getItemType={workoutClimbsRowType}
            ListHeaderComponent={<>{renderHeader?.({ headerHeight, onTitleEnd })}</>}
            onScroll={handleScroll}
            scrollEventThrottle={16}
            // The page runs up under the bar and makes its own room for it.
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustContentInsets={false}
            contentContainerStyle={{ paddingBottom }}
          />
        </HorizontalSafeAreaApplied>
      </View>
      <Animated.View style={[styles.light, lightStyle]} pointerEvents="none">
        <SessionLight gradeName={lightGrade} />
      </Animated.View>
      <PlaylistCollapsedHeaderBar
        name={title}
        // In a modal the header starts below the status bar, and has no room for it.
        topInset={Math.max(0, Math.min(top, headerHeight - NAV_BAR_HEIGHT))}
        height={headerHeight}
        buttonsWidth={BAR_BUTTON_WIDTH}
        isHeld
        fadeStyle={barStyle}
      />
      {overlays}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  // Its own stack, so that the light goes behind the list and not behind the page.
  page: { flex: 1, zIndex: 0, overflow: 'hidden' },
  light: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: -1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing[3], paddingHorizontal: spacing[8] },
  notFound: { textAlign: 'center' },
});
