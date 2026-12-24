import { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { useReduceMotion } from '../../hooks/use-reduce-motion';
import { iosSystemColors } from '../../theme/ios-colors';

const STROKE = 2.5;
const TURN_MS = 1_200;
/** How much of the ring is drawn while it turns, or stands in for turning. */
const TURNING_PART = 0.7;

type VideoRingProps = {
  size: number;
  /** 0 to 100. Null while there is nothing to count: then it turns. */
  percent: number | null;
};

/** How far a video is, on its card. Drawing only: the card's label says it. */
export const VideoRing = memo(function VideoRing({ size, percent }: VideoRingProps) {
  const reduceMotion = useReduceMotion();
  const isTurning = percent === null && !reduceMotion;
  const turn = useSharedValue(0);
  useEffect(() => {
    if (!isTurning) {
      return;
    }
    turn.value = 0;
    turn.value = withRepeat(withTiming(360, { duration: TURN_MS, easing: Easing.linear }), -1);
    return () => cancelAnimation(turn);
  }, [isTurning, turn]);
  const turned = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value}deg` }] }));

  const centre = size / 2;
  const radius = centre - STROKE;
  const around = 2 * Math.PI * radius;
  const part = percent === null ? TURNING_PART : Math.max(0, Math.min(1, percent / 100));
  return (
    <Animated.View style={turned} pointerEvents="none">
      <View style={styles.fromTheTop}>
        <Svg width={size} height={size}>
          <Circle cx={centre} cy={centre} r={radius} stroke={TRACK} strokeWidth={STROKE} fill="none" />
          <Circle
            cx={centre}
            cy={centre}
            r={radius}
            stroke={iosSystemColors.white}
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={[around, around]}
            strokeDashoffset={around * (1 - part)}
            fill="none"
          />
        </Svg>
      </View>
    </Animated.View>
  );
});

const TRACK = 'rgba(255,255,255,0.3)';

const styles = StyleSheet.create({
  fromTheTop: { transform: [{ rotate: '-90deg' }] },
});
