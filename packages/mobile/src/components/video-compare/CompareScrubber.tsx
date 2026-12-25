import { memo, useCallback, useState } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent, type LayoutChangeEvent } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from './CompareText';
import { formatClock } from './format-clock';
import { MovePin } from './MovePin';
import { useScrub } from './use-scrub';

const THUMB = 14;
const BIG_THUMB = 26;
const DOT = 12;
const GUTTER = spacing[4];
const ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

type CompareScrubberProps = {
  playhead: SharedValue<number>;
  total: number;
  dots: readonly number[];
  loop: readonly [number, number] | null;
  elapsed: number;
  onGrab: () => void;
  onSeek: (to: number) => void;
  onRelease: () => void;
  accessibilityLabel: string;
  /** Numbers on the dots, and no clock below, for lining up. */
  numbered?: boolean;
};

/** One scrubber for both videos, with a dot for every lined-up move. */
export const CompareScrubber = memo(function CompareScrubber({
  playhead,
  total,
  dots,
  loop,
  elapsed,
  onGrab,
  onSeek,
  onRelease,
  accessibilityLabel,
  numbered = false,
}: CompareScrubberProps) {
  const [width, setWidth] = useState(0);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => setWidth(nativeEvent.layout.width), []);
  const gesture = useScrub({ gutter: GUTTER, width, total, stops: dots, onGrab, onSeek, onRelease });

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: total > 0 ? (playhead.value / total) * width : 0 }],
  }));
  const fillStyle = useAnimatedStyle(() => ({ width: total > 0 ? (playhead.value / total) * width : 0 }));
  // A second at a time, stopping at any lined-up move on the way.
  const step = useCallback(
    ({ nativeEvent }: AccessibilityActionEvent) => {
      const now = playhead.get();
      const onward = nativeEvent.actionName === 'increment';
      const to = onward ? now + 1 : now - 1;
      const passed = dots.filter((dot) => (onward ? dot > now + 0.05 && dot < to : dot < now - 0.05 && dot > to));
      onSeek((onward ? passed[0] : passed.at(-1)) ?? to);
    },
    [playhead, dots, onSeek],
  );
  const place = (time: number) => (total > 0 ? (time / total) * width : 0);

  return (
    <View>
      <GestureDetector gesture={gesture}>
        <View
          style={styles.touch}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={accessibilityLabel}
          accessibilityValue={{ text: `${formatClock(elapsed)} / ${formatClock(total)}` }}
          accessibilityActions={ACTIONS}
          onAccessibilityAction={step}
          testID="compare-scrubber"
        >
          <View style={styles.rail} onLayout={measure}>
            <View style={styles.track}>
              <Animated.View style={[styles.played, fillStyle]} />
              {loop ? (
                <View style={[styles.loop, { left: place(loop[0]), width: place(loop[1]) - place(loop[0]) }]} />
              ) : null}
            </View>
            {/* A number has to stay readable with the thumb on it. */}
            {numbered ? <Animated.View style={[styles.thumb, styles.bigThumb, thumbStyle]} /> : null}
            {dots.map((time, index) =>
              numbered ? (
                <MovePin key={time} number={index + 1} left={place(time)} />
              ) : (
                <View key={time} style={[styles.dot, { left: place(time) - DOT / 2 }]} />
              ),
            )}
            {numbered ? null : <Animated.View style={[styles.thumb, thumbStyle]} />}
          </View>
        </View>
      </GestureDetector>
      {numbered ? null : (
        <View style={styles.clock}>
          <CompareText variant="caption1" numeric color={storyColors.secondaryLabel}>
            {formatClock(elapsed)}
          </CompareText>
          <CompareText variant="caption1" numeric color={storyColors.secondaryLabel}>
            {formatClock(total)}
          </CompareText>
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  touch: { height: 44, paddingHorizontal: GUTTER },
  rail: { flex: 1, justifyContent: 'center' },
  track: { height: 4, borderRadius: 2, backgroundColor: storyColors.quiet, overflow: 'hidden' },
  played: { height: 4, backgroundColor: storyColors.progress },
  loop: { position: 'absolute', height: 4, backgroundColor: storyColors.accent },
  dot: {
    position: 'absolute',
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    borderWidth: 2,
    borderColor: storyColors.ground,
    backgroundColor: storyColors.progress,
  },
  thumb: {
    position: 'absolute',
    left: -THUMB / 2,
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    backgroundColor: storyColors.progress,
  },
  /** A ring around the pin it stands on. */
  bigThumb: { left: -BIG_THUMB / 2, width: BIG_THUMB, height: BIG_THUMB, borderRadius: BIG_THUMB / 2 },
  clock: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -spacing[2], paddingHorizontal: GUTTER },
});
