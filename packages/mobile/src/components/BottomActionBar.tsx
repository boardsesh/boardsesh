// The second of the two places an action can live: large buttons pinned in
// thumb reach at the bottom. The first, and the default for every sheet, modal
// route and flow step, is the top bar (SheetTopBar, useHeaderActions). See
// docs/mobile/mobile-sheets-vs-routes.md, "Where actions go".
//
// Only two kinds of surface earn this bar, and no-bottom-footers.test.ts holds
// the list of files allowed to import it:
//
// - A decision screen: a full-screen question with two (at most three) answers
//   of equal standing and nothing to edit, like the analytics consent. Equal
//   weight, stacked, `placement="screen"`.
// - A sheet whose whole job is a quick repeated commit that must stay under the
//   thumb, like logging an ascent: Attempt beside Save, the last action
//   emphasised, `placement="sheet"` inside the sheet's `footer`.
//
// The error slot is laid out before the error exists (`reserveErrorSlot`), so a
// failed commit prints its reason without moving the buttons out from under the
// thumb. The buttons are real `Button` primitives, so they take the platform
// look: the Liquid Glass capsule on iOS 26, the Material 3 button on Android and
// in the browser app.
import React, { useMemo, type ReactNode } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from './Text';
import { Icon } from './Icon';
import { Button } from './Button';
import { BottomActionButton } from './BottomActionButton';
import { SuggestedActionButton } from './SuggestedActionButton';
import type { IconName } from './icon-map';
import { useTheme } from '../providers/theme-provider';
import { useKeyboardHeight } from '../hooks/use-keyboard-height';
import {
  BOTTOM_ACTION_ERROR_SLOT_HEIGHT,
  BOTTOM_ACTION_HEIGHT,
  BOTTOM_ACTION_MAX_FONT_SCALE,
  BOTTOM_ACTION_SCREEN_MAX_WIDTH,
  BOTTOM_ACTION_STACK_GAP,
  bottomActionHeight,
  bottomActionsStack,
} from './bottom-action-metrics';

const ERROR_ICON_SIZE = 13;

export type BottomAction = {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  /** A spinner replaces the label and taps are swallowed. */
  loading?: boolean;
  icon?: IconName;
  accessibilityLabel?: string;
  testID?: string;
  /**
   * Our guess, waiting for a tap to confirm it: a dashed accent outline and no fill,
   * whatever `emphasis` says, and a screen reader hears "suggested". Size still
   * follows `emphasis`.
   */
  suggested?: boolean;
};

type BottomActionEmphasis = 'equal' | 'none' | 'first' | 'last';

export type BottomActionBarProps = {
  /** One to three actions, in reading order. `emphasis` names which one, if any, is the primary. */
  actions: readonly BottomAction[];
  /**
   * `equal` (the default): every action the same filled button at the same size,
   * for answers of equal standing (Allow / No thanks). `last`: the last action is
   * the filled primary and the others are tonal; side by side the primary takes
   * twice the width (Attempt / Save). `first`: the same with the first action as
   * the primary, for a stacked decision whose main answer leads (Bring my
   * logbook / Not now). `none`: every action tonal at the same size, for a
   * question about a fact, where a filled button would answer it for the climber
   * (Attempt / Send).
   */
  emphasis?: BottomActionEmphasis;
  /**
   * `stack` (the default): one full-width button per line. `row`: side by side,
   * until large text leaves the labels too little width (`bottomActionsStack`).
   * Then the row stacks too, with the emphasised action on top.
   */
  layout?: 'stack' | 'row';
  /**
   * `screen`: the bar pins itself to the bottom of a full-screen route. It adds
   * the gutter and the bottom safe area (the home indicator, Android's
   * navigation bar) and caps its width on a tablet. `sheet`: inside a
   * `ModalSheet` / `Sheet` `footer`, whose footer bar already applies the gutter,
   * the insets and the keyboard, so the bar adds nothing.
   */
  placement: 'screen' | 'sheet';
  /**
   * `screen` only: ride above the on-screen keyboard. Off by default, because a
   * decision screen has no inputs. A `sheet` footer already moves with the
   * keyboard, so this is ignored there.
   */
  keyboardAware?: boolean;
  /** Shown in a slot above the buttons. */
  error?: string | null;
  /** Lay the error slot out even while there is no error, so the buttons never move. */
  reserveErrorSlot?: boolean;
  /** Kept directly above the actions at every sheet detent (the tick sheet's note). */
  note?: ReactNode;
  testID?: string;
};

export const BottomActionBar = React.memo(function BottomActionBar({
  actions,
  emphasis = 'equal',
  layout: requestedLayout = 'stack',
  placement,
  keyboardAware = false,
  error = null,
  reserveErrorSlot = false,
  note,
  testID,
}: BottomActionBarProps) {
  const { brandColors, spacing } = useTheme();
  const { fontScale } = useWindowDimensions();
  // Memoized: `Button` is a native host, so a fresh style object every render is
  // a fresh prop on every button.
  const buttonStyles = useMemo(() => actionButtonStyles(bottomActionHeight(fontScale)), [fontScale]);

  const rowStacks = requestedLayout === 'row' && bottomActionsStack(fontScale);
  const layout = rowStacks ? 'stack' : requestedLayout;

  const showErrorSlot = reserveErrorSlot || Boolean(error);
  // The emphasised action's index, or null when every action has equal standing.
  const primaryIndex = primaryActionIndex(emphasis, actions.length);
  const resolveButtonStyle = (index: number) => {
    if (layout === 'stack') {
      return buttonStyles.stacked;
    }
    if (primaryIndex !== null && actions.length > 1) {
      return index === primaryIndex ? buttonStyles.primaryPaired : buttonStyles.secondary;
    }
    return buttonStyles.equal;
  };

  const inOrder = actions.map((action, index) => ({ action, index }));
  // A stacked row puts its primary on top, as a card's stacked buttons do. The
  // children are reordered, not the flex direction, so a screen reader agrees.
  const drawnActions = rowStacks && emphasis === 'last' ? inOrder.reverse() : inOrder;

  // In a sheet, RN owns each button's touch on iOS (BottomActionButton), so a
  // focused field in the same sheet, like the tick note, never takes the tap.
  const ActionButton = placement === 'sheet' ? BottomActionButton : Button;
  const content = (
    <>
      {note ? (
        <View style={styles.noteRow} testID="bottom-action-note">
          {note}
        </View>
      ) : null}
      {/* The live region sits on the always-mounted slot, not on the message: a
          region that mounts with its content is announced inconsistently. */}
      {showErrorSlot ? (
        <View
          style={[styles.errorSlot, { gap: spacing[1] }]}
          testID="bottom-action-error-slot"
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          {error ? (
            <>
              <Icon maxFontSizeMultiplier={1} name="warning" size={ERROR_ICON_SIZE} color={brandColors.error} />
              <Text variant="footnote" color={brandColors.error} numberOfLines={2} style={styles.errorText}>
                {error}
              </Text>
            </>
          ) : null}
        </View>
      ) : null}
      <View
        style={[
          layout === 'row' ? styles.row : styles.stack,
          { gap: layout === 'row' ? spacing[3] : BOTTOM_ACTION_STACK_GAP, marginTop: showErrorSlot ? spacing[2] : 0 },
        ]}
        testID="bottom-action-buttons"
      >
        {drawnActions.map(({ action, index }) => {
          // By position, not label: Save's label follows the ascent type
          // (Send, Flash), and a new key would remount the native button.
          const key = `action-${index}`;
          const shared = {
            testID: action.testID,
            title: action.title,
            onPress: action.onPress,
            accessibilityLabel: action.accessibilityLabel,
            disabled: action.disabled,
            loading: action.loading,
            icon: action.icon,
            style: resolveButtonStyle(index),
          };
          if (action.suggested) {
            return <SuggestedActionButton key={key} {...shared} />;
          }
          return (
            <ActionButton
              key={key}
              {...shared}
              variant={emphasis === 'equal' || index === primaryIndex ? 'filled' : 'tonal'}
              size="large"
              maxFontSizeMultiplier={BOTTOM_ACTION_MAX_FONT_SCALE}
            />
          );
        })}
      </View>
    </>
  );

  // A sheet's footer bar already owns the gutter, the insets and the keyboard,
  // so the sheet path reads neither the safe area nor the keyboard.
  if (placement === 'sheet') {
    return <View testID={testID}>{content}</View>;
  }
  return (
    <ScreenPin keyboardAware={keyboardAware} testID={testID}>
      {content}
    </ScreenPin>
  );
});

/** Pins the bar to the bottom of a full-screen route: gutter, safe area, optionally the keyboard. */
function ScreenPin({
  keyboardAware,
  testID,
  children,
}: {
  keyboardAware: boolean;
  testID?: string;
  children: ReactNode;
}) {
  const { spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight(keyboardAware);
  // Android reports the keyboard without the navigation bar, so an
  // edge-to-edge screen adds the window inset back (see useKeyboardHeight).
  const keyboardInset = keyboardHeight + (Platform.OS === 'android' ? insets.bottom : 0);
  const bottom = keyboardHeight > 0 ? keyboardInset : insets.bottom;
  const style = useMemo(
    () => [
      styles.screen,
      {
        paddingHorizontal: spacing[6],
        paddingTop: spacing[3],
        paddingBottom: Math.max(bottom, spacing[4]) + spacing[2],
      },
    ],
    [bottom, spacing],
  );
  return (
    <View style={style} testID={testID}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    width: '100%',
    maxWidth: BOTTOM_ACTION_SCREEN_MAX_WIDTH,
    alignSelf: 'center',
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    flexShrink: 0,
  },
  errorSlot: {
    minHeight: BOTTOM_ACTION_ERROR_SLOT_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
  },
  errorText: {
    flexShrink: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    // Never the row that gives when the keyboard squeezes the column.
    flexShrink: 0,
    minHeight: BOTTOM_ACTION_HEIGHT,
  },
  stack: {
    flexShrink: 0,
  },
});

function primaryActionIndex(emphasis: BottomActionEmphasis, count: number): number | null {
  if (emphasis === 'first') {
    return 0;
  }
  return emphasis === 'last' ? count - 1 : null;
}

/**
 * One shared height for every button (see `bottomActionHeight`): a tonal and a
 * filled button are different native controls, and left to measure themselves
 * they land a few points apart. Side by side, an emphasised primary takes twice
 * the width of its partner; equal buttons split the row evenly.
 */
function actionButtonStyles(height: number) {
  return {
    stacked: { alignSelf: 'stretch' as const, height },
    equal: { flex: 1, height },
    secondary: { flex: 1, height },
    primaryPaired: { flex: 2, height },
  };
}
