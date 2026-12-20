import { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { storyColors } from './story-palette';
import type { StoryClock } from './use-story-player';

export type StoryProgressBarProps = {
  pageCount: number;
  index: number;
  clock: StoryClock;
  /**
   * Reduce Motion or a screen reader: the current segment is drawn full and never fills. The
   * filled segments still say how far along the story is.
   */
  staticBars: boolean;
};

// The arrival replay's segments: 3pt high, 4pt apart, on the bar's 16pt margins.
const SEGMENT_HEIGHT = 3;
const SEGMENT_GAP = 4;

/** The current page's segment, filling over the time the page has left. */
function CurrentSegment({ clock, staticBars }: { clock: StoryClock; staticBars: boolean }) {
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

/** One segment per page across the top of a story. Decorative: the page host says "page 2 of 6". */
export const StoryProgressBar = memo(function StoryProgressBar({
  pageCount,
  index,
  clock,
  staticBars,
}: StoryProgressBarProps) {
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
  row: { flexDirection: 'row', gap: SEGMENT_GAP },
  track: {
    flex: 1,
    height: SEGMENT_HEIGHT,
    borderRadius: SEGMENT_HEIGHT / 2,
    backgroundColor: storyColors.progressTrack,
    overflow: 'hidden',
  },
  fill: { ...StyleSheet.absoluteFill, backgroundColor: storyColors.progress },
  fillFromLeft: { transformOrigin: 'left' },
});
