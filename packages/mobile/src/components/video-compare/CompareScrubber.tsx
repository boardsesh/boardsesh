import { memo, useCallback, useMemo, useState } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { hapticSelection } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { formatClock } from './format-clock';

const THUMB = 14;
const DOT = 12;
/** A finger this close to a lined-up move means that move. */
const DOT_REACH = 10;
/** Seeking on every frame of a drag asks more of a decoder than it can show. */
const SEEK_EVERY_MS = 60;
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
}: CompareScrubberProps) {
  const [width, setWidth] = useState(0);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => setWidth(nativeEvent.layout.width), []);
  const lastSeek = useSharedValue(0);
  const lastDot = useSharedValue(-1);

  const gesture = useMemo(() => {
    const seekTo = (x: number, always: boolean) => {
      'worklet';
      if (width <= 0) {
        return;
      }
      const at = Math.min(width, Math.max(0, x));
      const dot = dots.findIndex((time) => Math.abs((time / total) * width - at) <= DOT_REACH);
      if (dot !== -1 && dot !== lastDot.value) {
        runOnJS(hapticSelection)();
      }
      lastDot.value = dot;
      const now = Date.now();
      if (always || now - lastSeek.value >= SEEK_EVERY_MS) {
        lastSeek.value = now;
        runOnJS(onSeek)(dot === -1 ? (at / width) * total : dots[dot]);
      }
    };
    const drag = Gesture.Pan()
      .activeOffsetX([-4, 4])
      .onStart(({ x }) => {
        runOnJS(onGrab)();
        seekTo(x, true);
      })
      .onUpdate(({ x }) => seekTo(x, false))
      .onEnd(({ x }) => seekTo(x, true))
      .onFinalize((_event, moved) => {
        if (moved) {
          runOnJS(onRelease)();
        }
      });
    const tap = Gesture.Tap().onEnd(({ x }) => seekTo(x, true));
    return Gesture.Race(drag, tap);
  }, [width, dots, total, onGrab, onSeek, onRelease, lastDot, lastSeek]);

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: total > 0 ? (playhead.value / total) * width : 0 }],
  }));
  const fillStyle = useAnimatedStyle(() => ({ width: total > 0 ? (playhead.value / total) * width : 0 }));
  const step = useCallback(
    ({ nativeEvent }: AccessibilityActionEvent) => onSeek(elapsed + (nativeEvent.actionName === 'increment' ? 1 : -1)),
    [elapsed, onSeek],
  );
  const place = (time: number) => (total > 0 ? (time / total) * width : 0);

  return (
    <View style={styles.gutters}>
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
          <View style={styles.track} onLayout={measure}>
            <Animated.View style={[styles.played, fillStyle]} />
            {loop ? (
              <View style={[styles.loop, { left: place(loop[0]), width: place(loop[1]) - place(loop[0]) }]} />
            ) : null}
          </View>
          {dots.map((time) => (
            <View key={time} style={[styles.dot, { left: place(time) - DOT / 2 }]} />
          ))}
          <Animated.View style={[styles.thumb, thumbStyle]} />
        </View>
      </GestureDetector>
      <View style={styles.clock}>
        <Text variant="caption1" numeric color={storyColors.secondaryLabel}>
          {formatClock(elapsed)}
        </Text>
        <Text variant="caption1" numeric color={storyColors.secondaryLabel}>
          {formatClock(total)}
        </Text>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  gutters: { paddingHorizontal: spacing[4] },
  touch: { height: 44, justifyContent: 'center' },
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
  clock: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -spacing[2] },
});
