// A card's own buttons, at its trailing edge where the thumb rests: the primary
// last, an optional quieter one just before it. Trailing is logical, so a
// right-to-left layout puts them on the left. At a large text size, or when the
// two labels don't fit side by side, they stack, each the card's full width,
// with the primary on top (HIG Alerts: the default button goes trailing in a
// row and at the top of a stack; Material's stacked dialog buttons agree).
//
// A compact card can hand the row its last line of copy (`leading`): the line
// then sits leading on the buttons' row, so the card is no taller than its text,
// and moves above the buttons when the two don't fit side by side or the text
// size stacks them.
//
// For a card's call to action only. A form's submit, a sheet's top-bar actions,
// a list row's accessory, a card's corner ✕ and a whole-card tap with a chevron
// keep their own patterns. See docs/design/velvet-components.md.

import { memo, useCallback, useState, type ReactNode } from 'react';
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
  CARD_ACTION_LEADING_GAP,
  cardActionsInline,
  cardActionsNeededWidth,
  cardActionsOverhang,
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
  /**
   * The card's last line of copy, to share the buttons' row when both fit side
   * by side; above the buttons otherwise.
   */
  leading?: ReactNode;
  /**
   * For now the line is about this button and can be long. It wraps beside it, and the other button makes
   * way. Nothing moves up or down, unless the words need more room than the row had. Stacked, both buttons
   * stay. The row goes back to how it was when this is unset.
   */
  leadingBeside?: CardActionRole;
  /** What the leading line's width depends on (its text), so a new line is measured again. */
  leadingKey?: string;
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

/** The row's own size. The height is the one it has when its line is not about one button. */
type Container = { width: number; height: number };

/** What the row has measured: each button's width in the row, and the leading line's own width. */
type Measured = {
  key: string;
  widths: CardActionWidths;
  leadingWidth: number | null;
};

const unmeasured = (key: string): Measured => ({ key, widths: {}, leadingWidth: null });

const same = (known: number | undefined, next: number) => known !== undefined && Math.abs(known - next) < 0.5;

/** What a measured width depends on, so a new label or line is measured again. */
function measureKey(
  fontScale: number,
  primary: CardAction,
  secondary: CardAction | undefined,
  leadingKey: string | undefined,
): string {
  const describe = (action: CardAction) => [action.title, action.size, action.variant, action.icon].join('|');
  return [fontScale, describe(primary), secondary ? describe(secondary) : '', leadingKey ?? ''].join('\n');
}

function CardActionRowComponent({
  primary,
  secondary,
  leading,
  leadingBeside,
  leadingKey,
  style,
  testID,
}: CardActionRowProps) {
  const { fontScale } = useWindowDimensions();
  const key = measureKey(fontScale, primary, secondary, leadingKey);
  const [container, setContainer] = useState<Container | null>(null);
  const containerWidth = container?.width ?? null;
  const [measured, setMeasured] = useState<Measured>(() => unmeasured(key));
  const current = measured.key === key ? measured : unmeasured(key);
  // While the line is about one button the row stands as it was measured before that. New words change nothing.
  const { widths, leadingWidth } = leadingBeside ? measured : current;
  const neededWidth = cardActionsNeededWidth(widths, secondary !== undefined);
  const hasLeading = leading !== undefined && leading !== null;
  const inline = hasLeading && cardActionsInline({ fontScale, containerWidth, leadingWidth, neededWidth });
  const stacked = !inline && cardActionsStack({ fontScale, containerWidth, neededWidth });

  const onContainerLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      setContainer((previous) => {
        const next = { width, height: leadingBeside && previous ? previous.height : height };
        return same(previous?.width, next.width) && same(previous?.height, next.height) ? previous : next;
      });
    },
    [leadingBeside],
  );

  // Only a button in the row shows its own width; stacked, it is the card's.
  const measure = useCallback(
    (role: CardActionRole, width: number) => {
      // Nor is anything measured while the line is about one button: the row comes back as it was.
      if (stacked || leadingBeside) {
        return;
      }
      setMeasured((previous) => {
        const known = previous.key === key ? previous : unmeasured(key);
        if (same(known.widths[role], width)) {
          return previous;
        }
        return { ...known, widths: { ...known.widths, [role]: width } };
      });
    },
    [key, stacked, leadingBeside],
  );
  const onPrimaryLayout = useCallback(
    (event: LayoutChangeEvent) => measure('primary', event.nativeEvent.layout.width),
    [measure],
  );
  const onSecondaryLayout = useCallback(
    (event: LayoutChangeEvent) => measure('secondary', event.nativeEvent.layout.width),
    [measure],
  );
  // Attached only while the line shares the row, where it takes its own width.
  const onLeadingLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { width } = event.nativeEvent.layout;
      setMeasured((previous) => {
        const known = previous.key === key ? previous : unmeasured(key);
        if (known.leadingWidth !== null && same(known.leadingWidth, width)) {
          return previous;
        }
        return { ...known, leadingWidth: width };
      });
    },
    [key],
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
  const first = stacked ? primaryAction : secondaryAction;
  const second = stacked ? secondaryAction : primaryAction;

  if (!hasLeading) {
    return (
      <View style={[stacked ? styles.stack : styles.row, style]} onLayout={onContainerLayout} testID={testID}>
        {first}
        {second}
      </View>
    );
  }
  // Small buttons' undrawn target padding hangs over the room around their row.
  // Stacked at a large text size, a button draws most of its target.
  const overhang = stacked
    ? 0
    : cardActionsOverhang(Platform.OS, [primary.size, ...(secondary ? [secondary.size] : [])]);
  const keptHeight = leadingBeside && container ? { minHeight: container.height } : null;
  if (leadingBeside && !stacked) {
    // The words may hang over that room too. Under a line of its own the button was at the bottom, and the
    // words go to the top, where that line was.
    const words = inline
      ? { marginVertical: -overhang }
      : { alignSelf: 'flex-start' as const, marginBottom: -overhang };
    return (
      <View
        style={[styles.inline, !inline && styles.atBottom, keptHeight, style]}
        onLayout={onContainerLayout}
        testID={testID}
      >
        <View style={[styles.leadingWrapped, words]}>{leading}</View>
        <View style={{ marginVertical: -overhang }}>
          {(leadingBeside === 'secondary' && secondaryAction) || primaryAction}
        </View>
      </View>
    );
  }
  if (inline) {
    return (
      <View style={[styles.inline, style]} onLayout={onContainerLayout} testID={testID}>
        <View style={styles.leadingInline} onLayout={onLeadingLayout}>
          {leading}
        </View>
        <View style={[styles.inlineActions, { marginVertical: -overhang }]}>
          {first}
          {second}
        </View>
      </View>
    );
  }
  return (
    <View style={[styles.above, keptHeight, style]} onLayout={onContainerLayout} testID={testID}>
      {leading}
      <View style={stacked ? styles.stack : [styles.row, { marginVertical: -overhang }]}>
        {first}
        {second}
      </View>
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
  // The line leading, the buttons at the trailing edge, centred on the line.
  inline: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: CARD_ACTION_LEADING_GAP,
  },
  // Its own width, so the row can tell whether it fits beside the buttons.
  leadingInline: {
    flexShrink: 0,
  },
  leadingWrapped: {
    flex: 1,
  },
  atBottom: {
    alignItems: 'flex-end',
  },
  inlineActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: CARD_ACTION_GAP,
  },
  above: {
    alignSelf: 'stretch',
    flexDirection: 'column',
    gap: CARD_ACTION_LEADING_GAP,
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
