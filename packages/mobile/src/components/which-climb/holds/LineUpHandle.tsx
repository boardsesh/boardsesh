import { useCallback, useMemo, type RefObject } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector, type GestureType } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { moveHandle, zoomedFit, type Fit, type LineUp } from '../../../lib/which-climb/board-line-up';
import { storyColors } from '../../story-player/story-palette';
import type { Zoomed } from './Rings';

const TARGET = 48;
const KNOB = 28;

type LineUpHandleProps = Zoomed & {
  index: number;
  label: string;
  lineUp: SharedValue<LineUp>;
  fit: Fit;
  frameHeight: number;
  /** They tapped this corner. Before that it isn't anywhere. */
  isThere: boolean;
  gestureRef: RefObject<GestureType | undefined>;
  /** Two fingers zoom, also when one of them is on a corner. */
  pinchRef: RefObject<GestureType | undefined>;
  isPinching: SharedValue<boolean>;
  settle: () => void;
};

/**
 * Holds one corner of the board where they tapped it in the video, and a finger can still put it right. All four are
 * always there, because the gesture that moves the video has to know the ones it waits for from the start.
 */
export function LineUpHandle({
  index,
  label,
  lineUp,
  fit,
  frameHeight,
  isThere,
  zoom,
  panX,
  panY,
  gestureRef,
  pinchRef,
  isPinching,
  settle,
}: LineUpHandleProps) {
  const { scale } = fit;
  const drag = useSharedValue<{ start: LineUp; preview: LineUp } | null>(null);
  const abandonDrag = useCallback(() => {
    'worklet';
    // Only undo our own preview. Start over or a new board may already have replaced it.
    const active = drag.value;
    if (active && lineUp.value === active.preview) {
      lineUp.value = active.start;
    }
    drag.value = null;
  }, [lineUp, drag]);

  // The finger on a corner can stay still for the entire pinch. It mustn't resume
  // dragging the corner when the other finger lifts.
  useAnimatedReaction(
    () => isPinching.value,
    (pinching) => {
      if (pinching) {
        abandonDrag();
      }
    },
  );
  const gesture = useMemo(() => {
    return Gesture.Pan()
      .withRef(gestureRef)
      .maxPointers(1)
      .minDistance(0)
      .simultaneousWithExternalGesture(pinchRef)
      .enabled(isThere)
      .onBegin(() => {
        const start = lineUp.value;
        drag.value = isPinching.value || !start.frame[index] ? null : { start, preview: start };
      })
      .onUpdate(({ translationX, translationY }) => {
        const active = drag.value;
        if (isPinching.value || !active || lineUp.value !== active.preview) {
          abandonDrag();
          return;
        }
        const { start } = active;
        const [x, y] = start.frame[index];
        const points = scale * zoom.value;
        const [toX, toY] = [x + translationX / points, y + translationY / points];
        // Translation is cumulative. A rejected drop must roll all the way back,
        // even if earlier samples on the way there were valid.
        const preview = moveHandle(start, index, toX, toY, frameHeight);
        lineUp.value = preview;
        drag.value = { start, preview };
      })
      .onFinalize((_event, success) => {
        // Leaving the editor can cancel an active pan. Only a completed drag may change
        // the corners that the next scan (and the next video) will use.
        if (!success || isPinching.value) {
          abandonDrag();
          return;
        }
        const active = drag.value;
        drag.value = null;
        if (active && active.preview !== active.start && lineUp.value === active.preview) {
          settle();
        }
      });
  }, [gestureRef, pinchRef, isPinching, isThere, lineUp, index, scale, zoom, frameHeight, settle, drag, abandonDrag]);
  const place = useAnimatedStyle(() => {
    const own = lineUp.value.frame.at(index);
    if (!own) {
      return { opacity: 0, transform: [{ translateX: 0 }, { translateY: 0 }] };
    }
    const placed = zoomedFit(fit, zoom.value, panX.value, panY.value);
    const x = placed.left + own[0] * placed.scale - TARGET / 2;
    const y = placed.top + own[1] * placed.scale - TARGET / 2;
    return { opacity: 1, transform: [{ translateX: x }, { translateY: y }] };
  }, [lineUp, index, fit, zoom, panX, panY]);
  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        style={[styles.target, place]}
        pointerEvents={isThere ? 'auto' : 'none'}
        accessible={isThere}
        accessibilityElementsHidden={!isThere}
        importantForAccessibility={isThere ? 'yes' : 'no-hide-descendants'}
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
