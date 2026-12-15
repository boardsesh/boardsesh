// When a card's buttons sit side by side at its trailing edge and when they
// stack, each the card's full width. Pure, so the rule is tested without a
// renderer; `CardActionRow` measures and draws.

/**
 * From this system font scale the buttons stack whatever their labels: the step
 * the climb list wraps names at (`climbRowNameLines`) and workout rows stack at
 * (`workoutRowStacks`). iOS xxxLarge (1.353) and every accessibility size are
 * past it.
 */
export const CARD_ACTIONS_STACK_FONT_SCALE = 1.3;

/** Between the two buttons, side by side or stacked. */
export const CARD_ACTION_GAP = 8;

/** Measured widths are fractional; a row this close to the card's width still fits. */
const FIT_TOLERANCE = 0.5;

/** Which button a measured width belongs to. */
export type CardActionRole = 'primary' | 'secondary';

/** The width each button took when it last sat in the row, at its own label's size. */
export type CardActionWidths = Partial<Record<CardActionRole, number>>;

/**
 * The width the row needs for its buttons side by side, or null until every
 * button in it has been measured.
 */
export function cardActionsNeededWidth(widths: CardActionWidths, hasSecondary: boolean): number | null {
  const primary = widths.primary;
  if (primary === undefined) {
    return null;
  }
  if (!hasSecondary) {
    return primary;
  }
  const secondary = widths.secondary;
  return secondary === undefined ? null : primary + CARD_ACTION_GAP + secondary;
}

/**
 * Stack at a large text size, or once the measured buttons don't fit the card's
 * width side by side. Until both are known the buttons stay in the row, where
 * they can be measured.
 */
export function cardActionsStack({
  fontScale,
  containerWidth,
  neededWidth,
}: {
  fontScale: number;
  containerWidth: number | null;
  neededWidth: number | null;
}): boolean {
  if (fontScale >= CARD_ACTIONS_STACK_FONT_SCALE) {
    return true;
  }
  if (containerWidth === null || neededWidth === null) {
    return false;
  }
  return neededWidth - containerWidth > FIT_TOLERANCE;
}
