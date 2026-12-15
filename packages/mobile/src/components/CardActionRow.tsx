// A card's own buttons, at its trailing edge where the thumb rests: the primary
// last, an optional quieter one just before it. Trailing is logical, so a
// right-to-left layout puts them on the left. At a large text size, or when the
// two labels don't fit side by side, they stack, each the card's full width,
// with the primary on top (HIG Alerts: the default button goes trailing in a
// row and at the top of a stack; Material's stacked dialog buttons agree).
//
// For a card's call to action only. A form's submit, a sheet's top-bar actions,
// a list row's accessory, a card's corner ✕ and a whole-card tap with a chevron
// keep their own patterns. See docs/design/velvet-components.md.

import { memo, useCallback, useState } from 'react';
import {
  Platform,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Button } from './Button';
import type { ButtonProps } from './Button.types';
import {
  CARD_ACTION_GAP,
  cardActionsNeededWidth,
  cardActionsStack,
  type CardActionRole,
  type CardActionWidths,
} from './card-action-row-layout';

/** One of the card's buttons: every `Button` prop but `style`, which the row owns. */
export type CardAction = Omit<ButtonProps, 'style'>;

export type CardActionRowProps = {
  /** The card's main action, at the trailing edge (on top when stacked). */
  primary: CardAction;
  /** A quieter action ("Not now", "Lighting settings"), just before the primary. */
  secondary?: CardAction;
  /** Outer spacing only: the room the card leaves above its buttons. */
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/**
 * The browser's Material button is 40px tall; a card's button is a touch target
 * on a phone's browser too. iOS buttons already floor at 44pt and Compose's at
 * a 48dp target, so native gets nothing extra.
 */
const WEB_MIN_TARGET = 44;

const NO_WIDTHS: CardActionWidths = {};

/** What a button's measured width depends on, so a new label is measured again. */
function measureKey(fontScale: number, primary: CardAction, secondary: CardAction | undefined): string {
  const describe = (action: CardAction) => [action.title, action.size, action.variant, action.icon].join('|');
  return [fontScale, describe(primary), secondary ? describe(secondary) : ''].join('\n');
}

function CardActionRowComponent({ primary, secondary, style, testID }: CardActionRowProps) {
  const { fontScale } = useWindowDimensions();
  const key = measureKey(fontScale, primary, secondary);
  const [containerWidth, setContainerWidth] = useState<number | null>(null);
  const [measured, setMeasured] = useState<{ key: string; widths: CardActionWidths }>({ key, widths: NO_WIDTHS });
  const widths = measured.key === key ? measured.widths : NO_WIDTHS;
  const stacked = cardActionsStack({
    fontScale,
    containerWidth,
    neededWidth: cardActionsNeededWidth(widths, secondary !== undefined),
  });

  const onContainerLayout = useCallback((event: LayoutChangeEvent) => {
    const { width } = event.nativeEvent.layout;
    setContainerWidth((previous) => (previous !== null && Math.abs(previous - width) < 0.5 ? previous : width));
  }, []);

  // Only a button in the row shows its own width; stacked, it is the card's.
  const measure = useCallback(
    (role: CardActionRole, width: number) => {
      if (stacked) {
        return;
      }
      setMeasured((previous) => {
        const known = previous.key === key ? previous.widths : NO_WIDTHS;
        const current = known[role];
        if (current !== undefined && Math.abs(current - width) < 0.5) {
          return previous;
        }
        return { key, widths: { ...known, [role]: width } };
      });
    },
    [key, stacked],
  );
  const onPrimaryLayout = useCallback(
    (event: LayoutChangeEvent) => measure('primary', event.nativeEvent.layout.width),
    [measure],
  );
  const onSecondaryLayout = useCallback(
    (event: LayoutChangeEvent) => measure('secondary', event.nativeEvent.layout.width),
    [measure],
  );

  const minTarget = Platform.OS === 'web' ? WEB_MIN_TARGET : undefined;
  // Keyed on the mode too: a native button that hugged its label keeps that
  // width after it is asked to fill, so a fresh one is drawn for the stack.
  const renderAction = (role: CardActionRole, action: CardAction) => (
    <View
      key={`${role}-${stacked ? 'stacked' : 'row'}`}
      style={stacked ? styles.slotStacked : styles.slot}
      onLayout={role === 'primary' ? onPrimaryLayout : onSecondaryLayout}
    >
      <Button {...action} minHeight={action.minHeight ?? minTarget} style={stacked ? styles.fill : undefined} />
    </View>
  );

  // Reading order follows the drawing: the quieter action first in the row,
  // the primary first in a stack.
  const primaryAction = renderAction('primary', primary);
  const secondaryAction = secondary ? renderAction('secondary', secondary) : null;
  return (
    <View style={[stacked ? styles.stack : styles.row, style]} onLayout={onContainerLayout} testID={testID}>
      {stacked ? primaryAction : secondaryAction}
      {stacked ? secondaryAction : primaryAction}
    </View>
  );
}

export const CardActionRow = memo(CardActionRowComponent);

const styles = StyleSheet.create({
  // `flex-end` on a row is the trailing edge: the right in a left-to-right
  // layout, the left in a right-to-left one.
  row: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: CARD_ACTION_GAP,
  },
  stack: {
    alignSelf: 'stretch',
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: CARD_ACTION_GAP,
  },
  // A button keeps its label's width in the row, so it can be measured.
  slot: {
    flexShrink: 0,
  },
  slotStacked: {
    alignSelf: 'stretch',
  },
  // Full width: Button reads `alignSelf: 'stretch'` as "fill the row".
  fill: {
    alignSelf: 'stretch',
  },
});
