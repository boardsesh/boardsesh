import { useCallback, useState } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent, type LayoutChangeEvent } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedReaction, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { formatClock, formatMoment } from '../video-compare/format-clock';
import { useScrub } from '../video-compare/use-scrub';
import { overVideo } from './over-video';
import { SCRUBBER } from './page-layout';
import { MOVED } from './use-page-gestures';
import { VideoPill } from './VideoPill';

/**
 * `thin` while the video plays, `big` with something to hold on to, and `held` while a finger drags, on the line or
 * on the footage.
 */
export type LineLook = 'thin' | 'big' | 'held';
const HEIGHTS = { thin: 2, big: 4, held: 8 } as const;
const THUMBS = { thin: 0, big: 14, held: 20 } as const;
/** The time stands clear of the thumb that covers the line. */
const BUBBLE_ABOVE = 44;
const BUBBLE_HEIGHT = 32;
const BUBBLE_WIDTH = 160;
const TIMES_UNDER = 8;
/** Clear of the round corners of a phone. */
const TIMES_IN = 32;
const NO_STOPS: readonly number[] = [];
const ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

/** To a tenth. React only hears of it when that tenth is another one. */
function useTenths(playhead: SharedValue<number>): number {
  const [tenths, setTenths] = useState(() => Math.round(playhead.get() * 10));
  useAnimatedReaction(
    () => Math.round(playhead.value * 10),
    (now, before) => {
      if (now !== before) {
        runOnJS(setTenths)(now);
      }
    },
  );
  return tenths / 10;
}

type TimeProps = { playhead: SharedValue<number>; total: number };

/** Where they are, above the thumb. */
function DragTime({ playhead, total, width }: TimeProps & { width: number }) {
  const at = useTenths(playhead);
  const placeStyle = useAnimatedStyle(() => {
    const thumb = total > 0 ? (playhead.value / total) * width : 0;
    return {
      transform: [{ translateX: Math.max(0, Math.min(width - BUBBLE_WIDTH, thumb - BUBBLE_WIDTH / 2)) }],
    };
  });
  return (
    <Animated.View style={[styles.bubble, placeStyle]}>
      <VideoPill words={`${formatMoment(at)} / ${formatClock(total)}`} numeric numberOfLines={1} testID="drag-time" />
    </Animated.View>
  );
}

/** Where they are and how long it is, under the ends of the line. */
function RestTimes({ playhead, total }: TimeProps) {
  const at = useTenths(playhead);
  return (
    <View style={styles.times} testID="rest-times">
      {[formatMoment(at), formatClock(total)].map((time, index) => (
        <Text
          key={index === 0 ? 'at' : 'total'}
          variant="caption1"
          numeric
          color={storyColors.progress}
          style={overVideo.words}
          maxFontSizeMultiplier={1.2}
        >
          {time}
        </Text>
      ))}
    </View>
  );
}

type PageScrubberProps = {
  playhead: SharedValue<number>;
  total: number;
  elapsed: number;
  loop: readonly [number, number] | null;
  look: LineLook;
  /** Says the time under the line. */
  hasTimes: boolean;
  /** How far down in it the line is. The finger has the rest. */
  lineAt: number;
  /** Not the page in front. */
  disabled: boolean;
  onGrab: () => void;
  onSeek: (to: number) => void;
  onRelease: () => void;
  onCutOff: () => void;
  accessibilityLabel: string;
};

/** The line over the whole width, `lineAt` below its own top. */
export function PageScrubber({
  playhead,
  total,
  elapsed,
  loop,
  look,
  hasTimes,
  lineAt,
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
  const height = { height: HEIGHTS[look] };
  const thumb = THUMBS[look];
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
        <View style={[styles.track, height, { top: lineAt - HEIGHTS[look] / 2 }]} testID="scrub-line">
          <View style={[styles.rest, height]} />
          <Animated.View style={[styles.played, height, playedStyle]} />
          {loop ? (
            <View style={[styles.loop, height, { left: place(loop[0]), width: place(loop[1]) - place(loop[0]) }]} />
          ) : null}
        </View>
        {thumb > 0 ? (
          <Animated.View
            style={[
              styles.thumb,
              { top: lineAt - thumb / 2, left: -thumb / 2, width: thumb, height: thumb, borderRadius: thumb / 2 },
              thumbStyle,
            ]}
          />
        ) : null}
        {look === 'held' ? (
          <View style={[styles.beside, { top: lineAt - BUBBLE_ABOVE - BUBBLE_HEIGHT }]}>
            <DragTime playhead={playhead} total={total} width={width} />
          </View>
        ) : null}
        {hasTimes ? (
          <View style={[styles.beside, { top: lineAt + TIMES_UNDER }]}>
            <RestTimes playhead={playhead} total={total} />
          </View>
        ) : null}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  touch: { height: SCRUBBER },
  /** Dark under the white, for a white wall. */
  track: { position: 'absolute', left: 0, right: 0, overflow: 'hidden', backgroundColor: 'rgba(0, 0, 0, 0.3)' },
  rest: { ...StyleSheet.absoluteFill, backgroundColor: storyColors.progressTrack },
  played: { backgroundColor: storyColors.progress },
  loop: { position: 'absolute', backgroundColor: storyColors.accent },
  thumb: { position: 'absolute', backgroundColor: storyColors.progress },
  beside: { position: 'absolute', left: 0, right: 0, pointerEvents: 'none' },
  bubble: { width: BUBBLE_WIDTH, alignItems: 'center' },
  times: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: TIMES_IN },
});
