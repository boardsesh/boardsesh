// What a Logbook tick row does, apart from how it looks: tap activates the
// climb, long-press opens the climb menu, an owner's swipe right edits and
// swipe left deletes (commit on release), and the same actions reach
// VoiceOver/TalkBack as accessibility actions. Both Logbook rows draw through
// this: the day-divider row (LogbookRowView) and the session-card row
// (LogbookSessionTickRow), so a gesture fix lands in both.

import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, type AccessibilityActionEvent, type StyleProp, type ViewStyle } from 'react-native';
import {
  GestureDetector,
  useExclusiveGestures,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import { hapticLight, hapticMedium, hapticSelection, hapticSuccess } from '../../lib/haptics';
import { ACTIVATE_ACCESSIBILITY_ACTIONS } from '../../lib/row-accessibility-actions';
import { brandColors } from '../../theme/colors';
import { iosSystemColors } from '../../theme/ios-colors';
import type { useClimbMenu } from '../climb-actions/ClimbActionsMenu';
import { ClimbMenu } from '../climb-actions/ClimbMenu';
import { RowTapContext } from '../climb-videos/row-tap';
import type { RowVideos } from '../climb-videos/use-row-videos';
import { Icon } from '../Icon';
import { type IconName } from '../icon-map';
import { PressableSurface, StaticPressableSurface } from '../PressableSurface';
import {
  SWIPE_ACTION_REVEAL as ACTION_REVEAL,
  SWIPE_FULL_THRESHOLD as COMMIT_THRESHOLD,
  SWIPE_ACTIVATION_OFFSET,
  SWIPE_FRICTION,
  SWIPE_REVEAL_THRESHOLD,
  swipePanelAccessibility,
  type SwipeDirection,
} from '../swipe-action-model';
import { Text } from '../Text';
import { useFullSwipe } from '../use-full-swipe';
import { useSwipeArm } from '../use-swipe-arm';
import { useSwipeDirectionLock } from '../use-swipe-direction-lock';

export type LogbookSwipeShellProps = {
  ascent: AscentFeedItem;
  menu: ReturnType<typeof useClimbMenu>;
  /** Tap → the row's primary action (activate + open the play drawer). */
  onActivate: (ascent: AscentFeedItem) => void;
  /** Swipe left-to-right → edit. Owner-only; omitted disables the left swipe. */
  onEdit?: (ascent: AscentFeedItem, method: 'swipe' | 'a11y') => void;
  /**
   * Swipe right-to-left → delete, behind the host's confirm. Owner-only. The
   * ascent is captured at commit time: FlashList can recycle this row onto a
   * different ascent while the confirm is up.
   */
  onDeleteRequest?: (ascent: AscentFeedItem, method: 'swipe' | 'a11y') => void;
  /** The tap opens something (the climb resolves on a board), so it earns a haptic. */
  actionable: boolean;
  accessibilityLabel: string;
  /** The videos on this log. Their picture is among the children; the row says them and has the action. */
  rowVideos?: RowVideos | null;
  /** Style of the row body (the view the gestures sit on). */
  rowStyle: StyleProp<ViewStyle>;
  children: ReactNode;
};

/**
 * Drag-driven inner of a swipe action: the icon grows in with the drag, plus a
 * haptic detent at the commit threshold. Only mounted while the row is dragged.
 */
function SwipeActionInner({ translation, icon }: { translation: SharedValue<number>; icon: IconName }) {
  useAnimatedReaction(
    () => Math.abs(translation.value) >= COMMIT_THRESHOLD,
    (armed, wasArmed) => {
      if (armed && !wasArmed) {
        runOnJS(hapticLight)();
      }
    },
  );
  const iconStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.abs(translation.value) / (COMMIT_THRESHOLD * 0.35)),
    transform: [
      { scale: interpolate(Math.abs(translation.value), [0, COMMIT_THRESHOLD], [0.6, 1], Extrapolation.CLAMP) },
    ],
  }));
  return (
    <Animated.View style={iconStyle}>
      <Icon name={icon} size={24} color={iosSystemColors.white} />
    </Animated.View>
  );
}

/**
 * Swipe action shell (either side): commit-on-release fires the action. A cheap
 * shell while resting; mounts the animated inner once a drag starts (`active`).
 */
function SwipeAction({
  translation,
  active,
  revealed,
  icon,
  side,
  onPress,
  label,
}: {
  translation: SharedValue<number>;
  active: boolean;
  /** The row has settled open on this side, so the button can be seen. */
  revealed: boolean;
  icon: IconName;
  side: 'left' | 'right';
  onPress: () => void;
  label: string;
}) {
  const ActionSurface = active ? PressableSurface : StaticPressableSurface;
  return (
    <ActionSurface
      {...swipePanelAccessibility(revealed)}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.swipeAction, side === 'left' ? styles.swipeActionLeft : styles.swipeActionRight]}
    >
      {active ? (
        <SwipeActionInner translation={translation} icon={icon} />
      ) : (
        <Icon name={icon} size={24} color={iosSystemColors.white} />
      )}
      <Text variant="caption1" color={iosSystemColors.white} style={styles.swipeLabel}>
        {label}
      </Text>
    </ActionSurface>
  );
}

export function LogbookSwipeShell({
  ascent,
  menu,
  onActivate,
  onEdit,
  onDeleteRequest,
  actionable,
  accessibilityLabel,
  rowVideos = null,
  rowStyle,
  children,
}: LogbookSwipeShellProps) {
  const { t } = useTranslation('you');
  const editActionLabel = t('mobile.logbook.row.editAction');
  const deleteActionLabel = t('mobile.logbook.row.deleteAction');
  const swipeableRef = useRef<SwipeableMethods>(null);

  // Lazy swipe panels: the heavy animated inner only mounts once a drag starts
  // on this row. The hook resets the machine on recycle (ascent.uuid).
  const { armedRef: dragArmedRef, openSideRef, arm, settle, disarm } = useSwipeArm(ascent.uuid);

  // FlashList recycles rows (same instance, new ascent). Snap any open swipe
  // shut so a recycled row never shows the previous ascent's open panel.
  useEffect(() => {
    swipeableRef.current?.reset();
  }, [ascent.uuid]);

  // Stable refs so gesture/worklet callbacks never close over stale props.
  const onActivateRef = useRef(onActivate);
  onActivateRef.current = onActivate;
  const onEditRef = useRef(onEdit);
  onEditRef.current = onEdit;
  const onDeleteRequestRef = useRef(onDeleteRequest);
  onDeleteRequestRef.current = onDeleteRequest;
  const ascentRef = useRef(ascent);
  ascentRef.current = ascent;
  const actionableRef = useRef(actionable);
  actionableRef.current = actionable;

  const handleRowPress = useCallback(() => {
    if (actionableRef.current) {
      hapticSelection();
    }
    onActivateRef.current(ascentRef.current);
  }, []);

  const handleEdit = useCallback(() => {
    const edit = onEditRef.current;
    if (!edit) {
      return;
    }
    hapticSuccess();
    edit(ascentRef.current, 'swipe');
  }, []);

  // Capture the ascent NOW: the host's confirm dialog awaits, and FlashList can
  // recycle this row onto a different ascent while it's up.
  const handleDeleteRequest = useCallback(() => {
    const requestDelete = onDeleteRequestRef.current;
    if (!requestDelete) {
      return;
    }
    hapticMedium();
    requestDelete(ascentRef.current, 'swipe');
  }, []);

  const closeSwipe = useCallback(() => swipeableRef.current?.close(), []);
  const commitSwipe = useCallback(
    (direction: 'left' | 'right') => {
      if (direction === 'right') {
        handleEdit();
      } else {
        handleDeleteRequest();
      }
    },
    [handleEdit, handleDeleteRequest],
  );
  const fullSwipe = useFullSwipe({
    scope: ascent.uuid,
    enabled: !!onEdit || !!onDeleteRequest,
    onCommit: commitSwipe,
    close: closeSwipe,
  });
  const swipeDirectionLock = useSwipeDirectionLock();
  const handleSwipeableClosed = useCallback(() => {
    fullSwipe.onClosed();
    disarm();
  }, [fullSwipe.onClosed, disarm]);
  const handleSwipeableOpened = useCallback(
    (direction: SwipeDirection) => {
      settle(direction);
      fullSwipe.onOpened();
    },
    [settle, fullSwipe.onOpened],
  );
  const handleSwipeStartDrag = useCallback(() => {
    arm();
  }, [arm]);
  const pressLeadingAction = useCallback(() => {
    handleEdit();
    closeSwipe();
  }, [handleEdit, closeSwipe]);
  const pressTrailingAction = useCallback(() => {
    handleDeleteRequest();
    closeSwipe();
  }, [handleDeleteRequest, closeSwipe]);

  const singleTapGesture = useTapGesture({
    maxDuration: 300,
    maxDistance: 15,
    onActivate: () => {
      'worklet';
      runOnJS(handleRowPress)();
    },
  });
  // Mount the lock on the row and make the full-swipe tracker wait for it too.
  const guardedFullSwipe = useExclusiveGestures(swipeDirectionLock, fullSwipe.gesture);
  const rowGestures = useSimultaneousGestures(singleTapGesture, guardedFullSwipe);

  // Read dragArmedRef.current rather than the armed state so these stay
  // dep-free: a changed render callback makes ReanimatedSwipeable re-create the
  // action-panel subtree (remounting the heavy inner).
  const renderLeftActions = useCallback(
    (_progress: SharedValue<number>, translation: SharedValue<number>) => (
      <SwipeAction
        translation={translation}
        active={dragArmedRef.current}
        revealed={openSideRef.current === 'right'}
        icon="edit"
        side="left"
        onPress={pressLeadingAction}
        label={editActionLabel}
      />
    ),
    [dragArmedRef, openSideRef, pressLeadingAction, editActionLabel],
  );
  const renderRightActions = useCallback(
    (_progress: SharedValue<number>, translation: SharedValue<number>) => (
      <SwipeAction
        translation={translation}
        active={dragArmedRef.current}
        revealed={openSideRef.current === 'left'}
        icon="delete"
        side="right"
        onPress={pressTrailingAction}
        label={deleteActionLabel}
      />
    ),
    [dragArmedRef, openSideRef, pressTrailingAction, deleteActionLabel],
  );

  const videosAction = rowVideos?.action;
  const openVideos = rowVideos?.open;
  // The swipe-only affordances as accessibility actions, otherwise edit and
  // delete are invisible to VoiceOver/TalkBack.
  const accessibilityActions = useMemo(() => {
    const actions: { name: string; label?: string }[] = [...(ACTIVATE_ACCESSIBILITY_ACTIONS ?? [])];
    if (onEdit) {
      actions.push({ name: 'editEntry', label: editActionLabel });
    }
    if (onDeleteRequest) {
      actions.push({ name: 'deleteEntry', label: deleteActionLabel });
    }
    // Before the climb's own menu: it is what the picture on the row does.
    if (videosAction) {
      actions.push({ name: 'openVideos', label: videosAction });
    }
    return [...actions, ...menu.accessibilityActions.filter((action) => !onEdit || action.name !== 'editEntry')];
  }, [onEdit, onDeleteRequest, videosAction, editActionLabel, deleteActionLabel, menu.accessibilityActions]);

  const handleAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      const actionName = event.nativeEvent.actionName;
      if (actionName === 'activate') {
        handleRowPress();
      } else if (actionName === 'editEntry') {
        onEditRef.current?.(ascentRef.current, 'a11y');
      } else if (actionName === 'deleteEntry') {
        onDeleteRequestRef.current?.(ascentRef.current, 'a11y');
      } else if (actionName === 'openVideos') {
        openVideos?.();
      } else {
        menu.onAccessibilityAction(event);
      }
    },
    [handleRowPress, openVideos, menu.onAccessibilityAction],
  );

  return (
    <ReanimatedSwipeable
      ref={swipeableRef}
      friction={SWIPE_FRICTION}
      simultaneousWith={fullSwipe.gesture}
      requireToFail={swipeDirectionLock}
      leftThreshold={SWIPE_REVEAL_THRESHOLD}
      rightThreshold={SWIPE_REVEAL_THRESHOLD}
      dragOffsetFromLeft={SWIPE_ACTIVATION_OFFSET}
      dragOffsetFromRight={-SWIPE_ACTIVATION_OFFSET}
      overshootLeft
      overshootRight
      renderLeftActions={onEdit ? renderLeftActions : undefined}
      renderRightActions={onDeleteRequest ? renderRightActions : undefined}
      onSwipeableOpenStartDrag={handleSwipeStartDrag}
      onSwipeableOpen={handleSwipeableOpened}
      onSwipeableClose={handleSwipeableClosed}
    >
      {/* touchAction="pan-y" (web only): without it RNGH defaults the row's DOM
          node to `touch-action: none`, which blocks native touch-scrolling for
          any drag starting on the row. Vertical drags fall through to the
          browser/list scroll; only horizontal ones reach this tap/long-press. */}
      <ClimbMenu rows={menu.rows} menuKey={menu.menuKey}>
        <GestureDetector gesture={rowGestures} touchAction="pan-y">
          <View
            testID={`logbook-entry-${ascent.uuid}`}
            accessible
            accessibilityRole="button"
            accessibilityLabel={rowVideos ? `${accessibilityLabel}, ${rowVideos.label}` : accessibilityLabel}
            onAccessibilityTap={handleRowPress}
            accessibilityActions={accessibilityActions}
            onAccessibilityAction={handleAccessibilityAction}
            style={[styles.body, rowStyle]}
          >
            <RowTapContext value={singleTapGesture}>{children}</RowTapContext>
          </View>
        </GestureDetector>
      </ClimbMenu>
    </ReanimatedSwipeable>
  );
}

const styles = StyleSheet.create({
  // The hold menu hosts the row in a horizontal container. Fill it, or the row
  // shrinks to its content: the name column gets no width and the swipe panels
  // behind the row show through.
  body: { flexGrow: 1, flexShrink: 1 },
  swipeLabel: { textAlign: 'center' },
  swipeAction: {
    width: ACTION_REVEAL,
    justifyContent: 'center',
  },
  swipeActionLeft: {
    alignItems: 'center',
    paddingHorizontal: 4,
    backgroundColor: brandColors.primary,
  },
  swipeActionRight: {
    alignItems: 'center',
    paddingHorizontal: 4,
    backgroundColor: brandColors.error,
  },
});
