import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useDerivedValue, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import type { VideoPlayer } from 'expo-video';
import type { GhostPlacement, Side } from '@boardsesh/video-compare';
import type { ComparedVideo, CompareMode, VideoCrop } from '../../lib/video-compare/comparison';
import { CompareVideo } from './CompareVideo';
import { aspectOf, stageFrames } from './stage-layout';
import { useStageSize } from './use-stage-size';

const HOLD_TO_HIDE_MS = 250;

type CompareStageProps = {
  mode: CompareMode;
  players: Record<Side, VideoPlayer>;
  videos: Record<Side, ComparedVideo>;
  names: Record<Side, string>;
  ghost: SharedValue<GhostPlacement>;
  /** How strongly the ghost shows, 0 to 1. */
  fade: SharedValue<number>;
  onCrop: (side: Side, crop: VideoCrop) => void;
};

/** Both videos, side by side or one over the other. */
export const CompareStage = memo(function CompareStage({
  mode,
  players,
  videos,
  names,
  ghost,
  fade,
  onCrop,
}: CompareStageProps) {
  const { stage, measure } = useStageSize();
  const aspects = useMemo(() => ({ a: aspectOf(videos.a), b: aspectOf(videos.b) }), [videos.a, videos.b]);
  const frames = useMemo(() => (stage ? stageFrames(stage, mode, aspects) : null), [stage, mode, aspects]);

  // Holding a finger down shows the climber underneath.
  const held = useSharedValue(0);
  const strength = useDerivedValue(() => fade.value * (1 - held.value));
  const isGhost = mode === 'ghost';
  const hold = useMemo(
    () =>
      Gesture.LongPress()
        .enabled(isGhost)
        .minDuration(HOLD_TO_HIDE_MS)
        .maxDistance(40)
        .onStart(() => {
          held.value = withTiming(1, { duration: 120 });
        })
        .onFinalize(() => {
          held.value = withTiming(0, { duration: 120 });
        }),
    [isGhost, held],
  );
  const ghostLook = useMemo(() => (isGhost ? { placement: ghost, strength } : null), [isGhost, ghost, strength]);
  const cropA = useCallback((crop: VideoCrop) => onCrop('a', crop), [onCrop]);
  const cropB = useCallback((crop: VideoCrop) => onCrop('b', crop), [onCrop]);

  return (
    <GestureDetector gesture={hold}>
      <View style={styles.stage} onLayout={measure} testID="compare-stage">
        {frames ? (
          <>
            <CompareVideo
              player={players.b}
              frame={frames.b}
              aspect={aspects.b}
              flipped={videos.b.flipped}
              fills={!isGhost}
              crop={videos.b.crop}
              onCrop={cropB}
              accessibilityLabel={names.b}
            />
            <CompareVideo
              player={players.a}
              frame={frames.a}
              aspect={aspects.a}
              flipped={videos.a.flipped}
              fills={!isGhost}
              crop={videos.a.crop}
              onCrop={cropA}
              ghost={ghostLook}
              accessibilityLabel={names.a}
            />
          </>
        ) : null}
      </View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  stage: { flex: 1, overflow: 'hidden' },
});
