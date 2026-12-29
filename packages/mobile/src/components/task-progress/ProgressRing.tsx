import { memo, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import type { TaskLook, WaitingReason } from '@boardsesh/long-tasks';
import { useReduceMotion } from '../../hooks/use-reduce-motion';
import { useTheme } from '../../providers/theme-provider';
import { springs, timing } from '../../theme/animations';
import { Icon } from '../Icon';
import { useProgressRailColor } from './ProgressTrack';
import { taskStateLook } from './task-state-look';
import type { TaskProgress } from './types';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export type ProgressRingSize = 20 | 28;

/** The unknown-length arc, as a share of the circle, and one turn of it. */
const ARC_SHARE = 0.25;
const TURN_MS = 1100;

export type ProgressRingProps = {
  size?: ProgressRingSize;
  look: TaskLook;
  /** What a `waiting` ring waits on, for its glyph. */
  waitingFor?: WaitingReason;
  progress: TaskProgress;
  accessibilityLabel: string;
  /** Inside a button, row or tab that already says it. */
  decorative?: boolean;
};

/**
 * One item's progress: round caps, from 12 o'clock. A state that is not running
 * draws its glyph inside; done closes the ring into a check.
 */
export const ProgressRing = memo(function ProgressRing({
  size = 20,
  look,
  waitingFor,
  progress,
  accessibilityLabel,
  decorative = false,
}: ProgressRingProps) {
  const { systemColors, brandColors } = useTheme();
  const reduceMotion = useReduceMotion();
  const railColor = useProgressRailColor();
  const { glyph, tone } = taskStateLook(look, waitingFor);
  const stroke = size === 28 ? 3 : 2.5;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const isTurning = look === 'running' && progress === null;
  const resolveShare = () => {
    if (look === 'done') {
      return 1;
    }
    if (progress === null) {
      return isTurning ? ARC_SHARE : 0;
    }
    return Math.min(Math.max(progress, 0), 1);
  };
  const share = resolveShare();
  const color = {
    active: brandColors.primary,
    frozen: systemColors.secondaryLabel,
    error: brandColors.error,
    done: brandColors.success,
  }[tone];

  const shareSV = useSharedValue(share);
  const turnSV = useSharedValue(0);
  const glyphSV = useSharedValue(1);
  const previousLook = useRef(look);
  const pulseSV = useSharedValue(1);

  useEffect(() => {
    shareSV.value = reduceMotion ? share : withTiming(share, { duration: timing.normal });
  }, [share, shareSV, reduceMotion]);

  useEffect(() => {
    turnSV.value = 0;
    pulseSV.value = 1;
    if (!isTurning) {
      return;
    }
    // Unknown length: the arc turns, or with Reduce Motion stays put and pulses.
    if (reduceMotion) {
      pulseSV.value = withRepeat(withTiming(0.4, { duration: TURN_MS }), -1, true);
      return () => cancelAnimation(pulseSV);
    }
    turnSV.value = withRepeat(withTiming(1, { duration: TURN_MS, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(turnSV);
  }, [isTurning, reduceMotion, turnSV, pulseSV]);

  // The completion beat plays only on the change to done, never on a row that mounts done.
  useEffect(() => {
    const finished = look === 'done' && previousLook.current !== 'done';
    previousLook.current = look;
    if (!finished) {
      glyphSV.value = 1;
      return;
    }
    glyphSV.value = 0;
    glyphSV.value = reduceMotion ? withTiming(1, { duration: timing.slow }) : withSpring(1, springs.bouncy);
  }, [look, reduceMotion, glyphSV]);

  const arcProps = useAnimatedProps(() => ({ strokeDashoffset: circumference * (1 - shareSV.value) }), [circumference]);
  const turnStyle = useAnimatedStyle(() => ({
    opacity: pulseSV.value,
    transform: [{ rotate: `${turnSV.value * 360}deg` }],
  }));
  const glyphStyle = useAnimatedStyle(
    () => ({ opacity: glyphSV.value, transform: [{ scale: reduceMotion ? 1 : 0.4 + 0.6 * glyphSV.value }] }),
    [reduceMotion],
  );
  const percent = progress === null ? undefined : Math.round(share * 100);

  return (
    <View
      accessible={!decorative}
      accessibilityElementsHidden={decorative}
      importantForAccessibility={decorative ? 'no-hide-descendants' : 'auto'}
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={percent === undefined ? undefined : { min: 0, max: 100, now: percent }}
      style={{ width: size, height: size }}
    >
      <Animated.View style={turnStyle}>
        <Svg width={size} height={size}>
          <Circle cx={size / 2} cy={size / 2} r={radius} stroke={railColor} strokeWidth={stroke} fill="none" />
          {share > 0 ? (
            <AnimatedCircle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              stroke={color}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={[circumference, circumference]}
              animatedProps={arcProps}
              fill="none"
              rotation={-90}
              origin={`${size / 2}, ${size / 2}`}
            />
          ) : null}
        </Svg>
      </Animated.View>
      {glyph ? (
        <Animated.View style={[styles.glyph, glyphStyle]} pointerEvents="none">
          <Icon name={glyph} size={Math.round(size * 0.5)} color={color} weight="bold" maxFontSizeMultiplier={1} />
        </Animated.View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  glyph: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
});
