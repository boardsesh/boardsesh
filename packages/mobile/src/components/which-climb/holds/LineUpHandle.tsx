import { useMemo, type RefObject } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector, type GestureType } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { moveHandle, type Fit, type LineUp } from '../../../lib/which-climb/board-line-up';
import { storyColors } from '../../story-player/story-palette';

const TARGET = 48;
const KNOB = 28;

type LineUpHandleProps = {
  index: number;
  label: string;
  lineUp: SharedValue<LineUp>;
  fit: Fit;
  gestureRef: RefObject<GestureType | undefined>;
  settle: () => void;
};

/** Holds one spot of the board against the video. Moving one of the four changes the perspective. */
export function LineUpHandle({ index, label, lineUp, fit, gestureRef, settle }: LineUpHandleProps) {
  const { left, top, scale } = fit;
  const start = useSharedValue({ x: 0, y: 0 });
  const hasMoved = useSharedValue(false);
  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .withRef(gestureRef)
        .maxPointers(1)
        .minDistance(0)
        .onBegin(() => {
          const [x, y] = lineUp.value.frame[index];
          start.value = { x, y };
          hasMoved.value = false;
        })
        .onUpdate(({ translationX, translationY }) => {
          const { x, y } = start.value;
          lineUp.value = moveHandle(lineUp.value, index, x + translationX / scale, y + translationY / scale);
          hasMoved.value = true;
        })
        .onFinalize(() => {
          if (hasMoved.value) {
            settle();
          }
        }),
    [gestureRef, lineUp, index, scale, settle, start, hasMoved],
  );
  const place = useAnimatedStyle(() => {
    const [x, y] = lineUp.value.frame[index];
    return {
      transform: [{ translateX: left + x * scale - TARGET / 2 }, { translateY: top + y * scale - TARGET / 2 }],
    };
  }, [lineUp, index, left, top, scale]);
  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        style={[styles.target, place]}
        accessible
        accessibilityRole="image"
        accessibilityLabel={label}
        testID="line-up-handle"
      >
        <View style={styles.edge}>
          <View style={styles.knob} />
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  target: { position: 'absolute', width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
  /** Two colours, because no single one shows on every wall. */
  edge: { borderRadius: KNOB, borderWidth: 2, borderColor: storyColors.progress },
  // Hollow, to see the hold it goes on.
  knob: { width: KNOB, height: KNOB, borderRadius: KNOB / 2, borderWidth: 4, borderColor: storyColors.accent },
});
