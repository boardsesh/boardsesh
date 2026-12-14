import { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { spacing } from '../../../theme/tokens';
import { recapColors } from './recap-palette';
import type { RecapClock } from './use-recap-player';

export type RecapProgressBarProps = {
  pageCount: number;
  index: number;
  clock: RecapClock;
  /**
   * Reduce Motion or a screen reader: the current segment is drawn full and never fills. The
   * filled segments still say how far along the story is.
   */
  staticBars: boolean;
};

const SEGMENT_HEIGHT = 3;

/** The current page's segment, filling over the time the page has left. */
function CurrentSegment({ clock, staticBars }: { clock: RecapClock; staticBars: boolean }) {
  const progress = useSharedValue(staticBars ? 1 : clock.fraction);
  useEffect(() => {
    cancelAnimation(progress);
    if (staticBars) {
      progress.value = 1;
      return;
    }
    progress.value = clock.fraction;
    if (clock.running && clock.remainingMs > 0) {
      progress.value = withTiming(1, { duration: clock.remainingMs, easing: Easing.linear });
    }
  }, [clock, staticBars, progress]);
  const fillStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: progress.value }] }));
  return (
    <View style={styles.track}>
      <Animated.View style={[styles.fill, styles.fillFromLeft, fillStyle]} />
    </View>
  );
}

/** One segment per page across the top of the recap. Decorative: the page itself says "page 2 of 6". */
export const RecapProgressBar = memo(function RecapProgressBar({
  pageCount,
  index,
  clock,
  staticBars,
}: RecapProgressBarProps) {
  return (
    <View style={styles.row} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {Array.from({ length: pageCount }, (_, segment) => {
        if (segment === index) {
          // Keyed by the page's clock, so a new page starts its segment from empty.
          return <CurrentSegment key={`current-${clock.pageGeneration}`} clock={clock} staticBars={staticBars} />;
        }
        return (
          <View key={`segment-${segment}`} style={styles.track}>
            {segment < index ? <View style={styles.fill} /> : null}
          </View>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing[1] },
  track: {
    flex: 1,
    height: SEGMENT_HEIGHT,
    borderRadius: SEGMENT_HEIGHT / 2,
    backgroundColor: recapColors.progressTrack,
    overflow: 'hidden',
  },
  fill: { ...StyleSheet.absoluteFill, backgroundColor: recapColors.progress },
  fillFromLeft: { transformOrigin: 'left' },
});
