import { useCallback, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { storyColors } from '../story-player/story-palette';

type StageProgressProps = {
  playhead: SharedValue<number>;
  /** Of what plays, with the board before the video in it. */
  startMs: number;
  endMs: number;
};

const HEIGHT = 3;

/** How far the video is: a thin line on its bottom edge. Only to look at. */
export function StageProgress({ playhead, startMs, endMs }: StageProgressProps) {
  const [width, setWidth] = useState(0);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => setWidth(nativeEvent.layout.width), []);
  const length = endMs - startMs;
  const played = useAnimatedStyle(() => {
    const share = length > 0 ? (playhead.value - startMs) / length : 0;
    return { width: Math.min(1, Math.max(0, share)) * width };
  });
  return (
    <View style={styles.track} onLayout={measure} testID="stage-progress">
      <Animated.View style={[styles.played, played]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: HEIGHT,
    pointerEvents: 'none',
    backgroundColor: storyColors.progressTrack,
  },
  played: { height: HEIGHT, backgroundColor: storyColors.progress },
});
