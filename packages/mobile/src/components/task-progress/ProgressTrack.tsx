import { memo, useCallback, useEffect, useState } from 'react';
import { StyleSheet, View, type ColorValue, type LayoutChangeEvent } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useReduceMotion } from '../../hooks/use-reduce-motion';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import type { ProgressTone, TaskProgress } from './types';

export const TRACK_HEIGHT = 4;
const TRACK_GAP = 2;
/** The unknown-length segment, as a share of the track, and one sweep across it. */
const SEGMENT_SHARE = 0.3;
const SWEEP_MS = 1200;
/** A paused or waiting bar keeps its fill, dimmed. */
const FROZEN_OPACITY = 0.55;

export type ProgressTrackProps = {
  progress: TaskProgress;
  tone?: ProgressTone;
  accessibilityLabel: string;
  /** Spoken in place of a percent: "3 of 12", "Waiting for Wi-Fi". */
  valueText?: string;
};

/**
 * The one progress bar: 4 pt, rounded, a 2 pt gap between the fill and the rest
 * of the track. It keeps its height in every state, so a row never jumps.
 */
export const ProgressTrack = memo(function ProgressTrack({
  progress,
  tone = 'active',
  accessibilityLabel,
  valueText,
}: ProgressTrackProps) {
  const { systemColors, brandColors } = useTheme();
  const fill = {
    active: brandColors.primary,
    frozen: systemColors.secondaryLabel,
    error: brandColors.error,
    done: brandColors.success,
  }[tone];
  const isSweeping = progress === null && tone === 'active';
  const percent = progress === null ? null : Math.round(Math.min(Math.max(progress, 0), 1) * 100);
  const trackColor = systemColors.tertiaryFill;

  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={percent === null ? { text: valueText } : { min: 0, max: 100, now: percent, text: valueText }}
      style={styles.box}
    >
      {isSweeping ? (
        <SweepingSegment color={fill} trackColor={trackColor} />
      ) : (
        <>
          {percent !== null && percent > 0 ? (
            <View
              style={[
                styles.piece,
                { width: `${percent}%`, backgroundColor: fill },
                tone === 'frozen' ? styles.frozen : null,
              ]}
            />
          ) : null}
          {percent !== null && percent >= 100 ? null : (
            <View style={[styles.piece, styles.rest, { backgroundColor: trackColor }]} />
          )}
        </>
      )}
    </View>
  );
});

/** Unknown length: a 30% segment sweeping, or with Reduce Motion a still one that pulses. */
function SweepingSegment({ color, trackColor }: { color: ColorValue; trackColor: ColorValue }) {
  const reduceMotion = useReduceMotion();
  const [width, setWidth] = useState(0);
  const phase = useSharedValue(0);
  const handleLayout = useCallback((event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width), []);

  useEffect(() => {
    phase.value = 0;
    phase.value = withRepeat(
      withTiming(1, { duration: SWEEP_MS, easing: reduceMotion ? Easing.inOut(Easing.quad) : Easing.linear }),
      -1,
      reduceMotion,
    );
    return () => cancelAnimation(phase);
  }, [phase, reduceMotion]);

  const segment = width * SEGMENT_SHARE;
  const segmentStyle = useAnimatedStyle(
    () =>
      reduceMotion
        ? { opacity: 1 - phase.value * 0.6, transform: [{ translateX: (width - segment) / 2 }] }
        : { opacity: 1, transform: [{ translateX: phase.value * (width + segment) - segment }] },
    [reduceMotion, width, segment],
  );

  return (
    <View style={[styles.piece, styles.rest, styles.clip, { backgroundColor: trackColor }]} onLayout={handleLayout}>
      <Animated.View style={[styles.piece, { width: segment, backgroundColor: color }, segmentStyle]} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', gap: TRACK_GAP, height: TRACK_HEIGHT, alignSelf: 'stretch' },
  piece: { height: TRACK_HEIGHT, borderRadius: borderRadius.sm },
  rest: { flex: 1 },
  clip: { overflow: 'hidden' },
  frozen: { opacity: FROZEN_OPACITY },
});
