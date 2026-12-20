// After Switch to {board} (#8510) the wall button says what the new board
// offers (Put on board, most often) and its glyph goes back to the bulb. The
// two labels cross-fade over `timing.fast` (150 ms): the old row, drawn over
// the new one, fades out while the new one fades in. Reduce Motion swaps at
// once. No haptic and no toast: the switch's own selection tick is the one
// buzz (`useSwitchBoard`), and the screen reader hears "You're on {board}"
// from the player's announcer.

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { timing } from '../../theme/animations';
import type { WallControlState } from './wall-control';

type WallSwitchFadeProps = {
  state: WallControlState;
  /** The label on screen now. */
  label: string;
  reduceMotion: boolean;
  /** The space between the row's parts, as the button spaces them. */
  gap: number;
  /** The outgoing copy's layout: the button's padding and gap, laid over the whole button. */
  outgoingRowStyle: StyleProp<ViewStyle>;
  /** The button's resting row. */
  children: ReactNode;
  /** The row Switch to {board} drew, given its label: drawn over the new row while it fades out. */
  renderOutgoing: (label: string) => ReactNode;
};

export function WallSwitchFade({
  state,
  label,
  reduceMotion,
  gap,
  outgoingRowStyle,
  children,
  renderOutgoing,
}: WallSwitchFadeProps) {
  // 1: the resting row alone. 0: the outgoing copy alone.
  const progress = useSharedValue(1);
  const [outgoingLabel, setOutgoingLabel] = useState<string | null>(null);
  const previousRef = useRef({ state, label });
  // Before paint, so the new label never flashes in at full strength first.
  useLayoutEffect(() => {
    const previous = previousRef.current;
    previousRef.current = { state, label };
    if (previous.state !== 'switch_board' || state === 'switch_board') {
      return;
    }
    cancelAnimation(progress);
    if (reduceMotion) {
      progress.value = 1;
      setOutgoingLabel(null);
      return;
    }
    setOutgoingLabel(previous.label);
    progress.value = 0;
    progress.value = withTiming(1, { duration: timing.fast }, (finished) => {
      if (finished) {
        runOnJS(setOutgoingLabel)(null);
      }
    });
  }, [state, label, reduceMotion, progress]);
  const restingStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const outgoingStyle = useAnimatedStyle(() => ({ opacity: 1 - progress.value }));
  return (
    <>
      <Animated.View style={[styles.row, { gap }, restingStyle]}>{children}</Animated.View>
      {outgoingLabel !== null ? (
        <Animated.View
          pointerEvents="none"
          // A drawing of the label that went: the button itself speaks.
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          testID="play-drawer-wall-control-switched"
          style={[styles.outgoing, outgoingRowStyle, outgoingStyle]}
        >
          {renderOutgoing(outgoingLabel)}
        </Animated.View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  // Fills the button between its own padding, as the row's parts did.
  row: {
    flex: 1,
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
  },
  outgoing: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
});
