import { useCallback, useState } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent, type LayoutChangeEvent } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { storyColors } from '../story-player/story-palette';
import { formatClock } from '../video-compare/format-clock';
import { useScrub } from '../video-compare/use-scrub';
import { MOVED } from './use-page-gestures';

/** The finger gets most of its room above the line, where there is no button to hit instead. */
export const SCRUBBER_ABOVE = 34;
const BELOW = 10;
const THUMB = 14;
const NO_STOPS: readonly number[] = [];
const ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

type PageScrubberProps = {
  playhead: SharedValue<number>;
  total: number;
  elapsed: number;
  loop: readonly [number, number] | null;
  /** Thicker, with something to hold on to. */
  isBig: boolean;
  /** Not the page in front. */
  disabled: boolean;
  onGrab: () => void;
  onSeek: (to: number) => void;
  onRelease: () => void;
  onCutOff: () => void;
  accessibilityLabel: string;
};

/** A thin line where the video ends, `SCRUBBER_ABOVE` below its own top. */
export function PageScrubber({
  playhead,
  total,
  elapsed,
  loop,
  isBig,
  disabled,
  onGrab,
  onSeek,
  onRelease,
  onCutOff,
  accessibilityLabel,
}: PageScrubberProps) {
  const [width, setWidth] = useState(0);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => setWidth(nativeEvent.layout.width), []);
  const gesture = useScrub({
    isEnabled: !disabled,
    yieldsAt: MOVED,
    width,
    total,
    stops: NO_STOPS,
    onGrab,
    onSeek,
    onRelease,
    onCutOff,
  });
  const playedStyle = useAnimatedStyle(() => ({ width: total > 0 ? (playhead.value / total) * width : 0 }));
  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: total > 0 ? (playhead.value / total) * width : 0 }],
  }));
  const step = useCallback(
    ({ nativeEvent }: AccessibilityActionEvent) =>
      onSeek(playhead.get() + (nativeEvent.actionName === 'increment' ? 1 : -1)),
    [playhead, onSeek],
  );
  const place = (time: number) => (total > 0 ? (time / total) * width : 0);
  const height = { height: isBig ? 4 : 3 };
  return (
    <GestureDetector gesture={gesture}>
      <View
        style={styles.touch}
        onLayout={measure}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{ text: `${formatClock(elapsed)} / ${formatClock(total)}` }}
        accessibilityActions={ACTIONS}
        onAccessibilityAction={step}
        testID="page-scrubber"
      >
        <View style={[styles.track, height]}>
          <Animated.View style={[styles.played, height, playedStyle]} />
          {loop ? (
            <View style={[styles.loop, height, { left: place(loop[0]), width: place(loop[1]) - place(loop[0]) }]} />
          ) : null}
        </View>
        {isBig ? <Animated.View style={[styles.thumb, thumbStyle]} /> : null}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  touch: { height: SCRUBBER_ABOVE + BELOW, paddingTop: SCRUBBER_ABOVE },
  track: { backgroundColor: storyColors.progressTrack, overflow: 'hidden' },
  played: { backgroundColor: storyColors.progress },
  loop: { position: 'absolute', backgroundColor: storyColors.accent },
  thumb: {
    position: 'absolute',
    top: SCRUBBER_ABOVE + 2 - THUMB / 2,
    left: -THUMB / 2,
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    backgroundColor: storyColors.progress,
  },
});
