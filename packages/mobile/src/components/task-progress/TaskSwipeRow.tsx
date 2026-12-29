import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View, type ColorValue } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { brandColors } from '../../theme/colors';
import { iosSystemColors } from '../../theme/ios-colors';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { PressableSurface } from '../PressableSurface';
import {
  SWIPE_ACTION_REVEAL,
  SWIPE_ACTIVATION_OFFSET,
  SWIPE_FRICTION,
  SWIPE_REVEAL_THRESHOLD,
  swipePanelAccessibility,
} from '../swipe-action-model';
import { Text } from '../Text';
import { useSwipeDirectionLock } from '../use-swipe-direction-lock';

export type TaskSwipeAction = {
  name: string;
  label: string;
  icon: IconName;
  run: () => void;
};

export type TaskSwipeRowProps = {
  /** A list reuses the row for another task: an open panel shuts. */
  rowKey: string;
  actions: readonly TaskSwipeAction[];
  /** The card the row sits on, so the panel doesn't show through it. */
  background: ColorValue;
  children: ReactNode;
};

/** The trailing swipe of a task row: a tap on the revealed button acts. */
export const TaskSwipeRow = memo(function TaskSwipeRow({ rowKey, actions, background, children }: TaskSwipeRowProps) {
  const swipeable = useRef<SwipeableMethods>(null);
  const [isOpen, setOpen] = useState(false);
  const directionLock = useSwipeDirectionLock();
  useEffect(() => {
    swipeable.current?.reset();
    setOpen(false);
  }, [rowKey]);
  const handleOpen = useCallback(() => setOpen(true), []);
  const handleClose = useCallback(() => setOpen(false), []);
  const renderActions = useCallback(
    () => (
      <View style={styles.actions} {...swipePanelAccessibility(isOpen)}>
        {actions.map((action) => (
          <PressableSurface
            key={action.name}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            onPress={() => {
              swipeable.current?.close();
              action.run();
            }}
            style={styles.action}
          >
            <Icon name={action.icon} size={22} color={iosSystemColors.white} />
            <Text variant="caption1" color={iosSystemColors.white} style={styles.label}>
              {action.label}
            </Text>
          </PressableSurface>
        ))}
      </View>
    ),
    [actions, isOpen],
  );
  return (
    <ReanimatedSwipeable
      ref={swipeable}
      friction={SWIPE_FRICTION}
      requireToFail={directionLock}
      rightThreshold={SWIPE_REVEAL_THRESHOLD}
      dragOffsetFromRight={-SWIPE_ACTIVATION_OFFSET}
      overshootRight={false}
      renderRightActions={actions.length > 0 ? renderActions : undefined}
      onSwipeableOpen={handleOpen}
      onSwipeableClose={handleClose}
    >
      <GestureDetector gesture={directionLock} touchAction="pan-y">
        <View collapsable={false} style={{ backgroundColor: background }}>
          {children}
        </View>
      </GestureDetector>
    </ReanimatedSwipeable>
  );
});

const styles = StyleSheet.create({
  actions: { flexDirection: 'row' },
  action: {
    width: SWIPE_ACTION_REVEAL,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    backgroundColor: brandColors.error,
  },
  label: { textAlign: 'center' },
});
