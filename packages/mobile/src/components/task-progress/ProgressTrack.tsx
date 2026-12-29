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
import { progressAccessibilityValue } from './task-state-look';
import type { ProgressTone, TaskProgress } from './types';

export const TRACK_HEIGHT = 4;
/** The unfilled part is half as thick as the fill, so progress reads without colour. */
const RAIL_HEIGHT = 2;
const TRACK_GAP = 2;
/** The unknown-length segment, as a share of the track, and one sweep across it. */
const SEGMENT_SHARE = 0.3;
const SWEEP_MS = 1200;

/**
 * The unfilled colour of a bar or ring: 3:1 or better on the card in both schemes
 * (`tertiaryFill` is about 1.3:1).
 */
export function useProgressRailColor(): ColorValue {
  const { systemColors, brandColors, colorScheme } = useTheme();
  return colorScheme === 'dark' ? brandColors.historyFill : systemColors.secondaryLabel;
}

export type ProgressTrackProps = {
  progress: TaskProgress;
  tone?: ProgressTone;
  accessibilityLabel: string;
  /** Spoken in place of a percent: "3 of 12", "Waiting for Wi-Fi". */
  valueText?: string;
  /** Inside a row or page that is itself the progress element. */
  decorative?: boolean;
};

/**
 * The one progress bar: a 4 pt fill, a 2 pt gap, a 2 pt rail. It keeps its height
 * in every state, so a row never jumps. With no total and nothing moving there
 * is no rail at all: an empty one, or a still segment, would read as a fraction.
 */
export const ProgressTrack = memo(function ProgressTrack({
  progress,
  tone = 'active',
  accessibilityLabel,
  valueText,
  decorative = false,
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
  const railColor = useProgressRailColor();

  const resolveBar = () => {
    if (isSweeping) {
      return <SweepingSegment color={fill} railColor={railColor} />;
    }
    if (percent === null) {
      return null;
    }
    return (
      <>
        {percent > 0 ? <View style={[styles.piece, { width: `${percent}%`, backgroundColor: fill }]} /> : null}
        {percent >= 100 ? null : <View style={[styles.rail, styles.rest, { backgroundColor: railColor }]} />}
      </>
    );
  };

  return (
    <View
      accessible={!decorative}
      accessibilityElementsHidden={decorative}
      importantForAccessibility={decorative ? 'no-hide-descendants' : 'auto'}
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={progressAccessibilityValue(progress, valueText)}
      style={styles.box}
    >
      {resolveBar()}
    </View>
  );
});

/** Unknown length: a 30% segment sweeping, or with Reduce Motion a still one that pulses. */
function SweepingSegment({ color, railColor }: { color: ColorValue; railColor: ColorValue }) {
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
    <View style={[styles.piece, styles.rest, styles.clip]} onLayout={handleLayout}>
      <View style={[styles.sweepRail, { backgroundColor: railColor }]} />
      <Animated.View style={[styles.piece, { width: segment, backgroundColor: color }, segmentStyle]} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', gap: TRACK_GAP, height: TRACK_HEIGHT, alignSelf: 'stretch' },
  piece: { height: TRACK_HEIGHT, borderRadius: borderRadius.sm },
  rail: { height: RAIL_HEIGHT, borderRadius: borderRadius.sm },
  rest: { flex: 1 },
  clip: { overflow: 'hidden' },
  sweepRail: { position: 'absolute', left: 0, right: 0, top: (TRACK_HEIGHT - RAIL_HEIGHT) / 2, height: RAIL_HEIGHT },
});
