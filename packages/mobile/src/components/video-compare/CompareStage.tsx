import { memo, useCallback, useMemo } from 'react';
import { AccessibilityInfo, StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useDerivedValue, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import type { VideoPlayer } from 'expo-video';
import type { GhostPlacement, Side } from '@boardsesh/video-compare';
import type { ComparedVideo, CompareMode, VideoCrop } from '../../lib/video-compare/comparison';
import { CompareVideo } from './CompareVideo';
import { nudgeGhost, type GhostNudge } from './place-ghost';
import { aspectOf, stageFrames } from './stage-layout';
import { usePlaceGhost } from './use-place-ghost';
import { useStageSize } from './use-stage-size';

const HOLD_TO_HIDE_MS = 250;
/** While it is being placed, both the ghost and what is under it have to show. */
const PLACING = { faintest: 0.35, strongest: 0.7 };

type CompareStageProps = {
  mode: CompareMode;
  players: Record<Side, VideoPlayer>;
  videos: Record<Side, ComparedVideo>;
  names: Record<Side, string>;
  ghost: SharedValue<GhostPlacement>;
  /** How strongly the ghost shows, 0 to 1. */
  fade: SharedValue<number>;
  onCrop: (side: Side, crop: VideoCrop) => void;
  /** Set while fingers move the ghost over the other video, and told when they do. */
  onPlace: (() => void) | null;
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
  onPlace,
}: CompareStageProps) {
  const { t } = useTranslation('video');
  const { stage, measure } = useStageSize();
  const aspects = useMemo(() => ({ a: aspectOf(videos.a), b: aspectOf(videos.b) }), [videos.a, videos.b]);
  const frames = useMemo(() => (stage ? stageFrames(stage, mode, aspects) : null), [stage, mode, aspects]);

  // Holding a finger down shows the climber underneath.
  const held = useSharedValue(0);
  const placing = onPlace !== null;
  const strength = useDerivedValue(() =>
    placing ? Math.min(PLACING.strongest, Math.max(PLACING.faintest, fade.value)) : fade.value * (1 - held.value),
  );
  const isGhost = mode === 'ghost';
  const hold = useMemo(
    () =>
      Gesture.LongPress()
        .enabled(isGhost && !placing)
        .minDuration(HOLD_TO_HIDE_MS)
        .maxDistance(40)
        .onStart(() => {
          held.value = withTiming(1, { duration: 120 });
        })
        .onFinalize(() => {
          held.value = withTiming(0, { duration: 120 });
        }),
    [isGhost, placing, held],
  );
  const ghostLook = useMemo(() => (isGhost ? { placement: ghost, strength } : null), [isGhost, ghost, strength]);
  const move = usePlaceGhost(frames?.a ?? null, ghost, isGhost ? onPlace : null);
  const nudges = useMemo(
    () =>
      ({
        left: t('lineUp.nudge.left'),
        right: t('lineUp.nudge.right'),
        up: t('lineUp.nudge.up'),
        down: t('lineUp.nudge.down'),
        bigger: t('lineUp.nudge.bigger'),
        smaller: t('lineUp.nudge.smaller'),
        turnLeft: t('lineUp.nudge.turnLeft'),
        turnRight: t('lineUp.nudge.turnRight'),
      }) satisfies Record<GhostNudge, string>,
    [t],
  );
  const nudgeActions = useMemo(() => Object.entries(nudges).map(([name, label]) => ({ name, label })), [nudges]);
  const nudge = useCallback(
    ({ nativeEvent }: AccessibilityActionEvent) => {
      const next = nudgeGhost(ghost.get(), nativeEvent.actionName as GhostNudge);
      ghost.value = next;
      onPlace?.();
      const percent = (share: number) => Math.round(share * 100);
      AccessibilityInfo.announceForAccessibility(
        t('lineUp.placed', {
          across: percent(next.x),
          down: percent(next.y),
          size: percent(next.scale),
          turn: Math.round(next.turn),
        }),
      );
    },
    [ghost, t, onPlace],
  );
  const cropA = useCallback((crop: VideoCrop) => onCrop('a', crop), [onCrop]);
  const cropB = useCallback((crop: VideoCrop) => onCrop('b', crop), [onCrop]);

  return (
    <GestureDetector gesture={placing ? move : hold}>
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
              actions={isGhost && placing ? nudgeActions : undefined}
              onAction={nudge}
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
