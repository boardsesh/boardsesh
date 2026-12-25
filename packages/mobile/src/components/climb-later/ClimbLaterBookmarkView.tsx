import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { swipePanelAccessibility } from '../swipe-action-model';

const GLYPH_SIZE = 20;
const TOUCH_SIZE = 44;
/** The row's own trailing padding. The bookmark sits in it, so the grade moves in by 32 pt, not 44. */
const ROW_EDGE = spacing[3];

const NOT_SPOKEN = swipePanelAccessibility(false);
const SPOKEN = swipePanelAccessibility(true);

export type ClimbLaterBookmarkViewProps = {
  isSaved: boolean;
  onPress: () => void;
  /** `row`: as tall as the row it ends. `card`: a square at the card's edge. */
  place: 'row' | 'card';
  /** What a screen reader says. Left out where the row's menu action does it, which hides the button from one. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
};

/** The quiet bookmark on someone else's climb: an outline, filled once the climb is saved for later. */
export function ClimbLaterBookmarkView({
  isSaved,
  onPress,
  place,
  accessibilityLabel,
  accessibilityHint,
}: ClimbLaterBookmarkViewProps) {
  const { systemColors, brandColors } = useTheme();
  return (
    <PressableSurface
      {...(accessibilityLabel ? SPOKEN : NOT_SPOKEN)}
      testID="climb-later-bookmark"
      onPress={onPress}
      feedback="opacity"
      rippleBorderless
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={isSaved ? SELECTED : NOT_SELECTED}
      style={place === 'row' ? styles.row : styles.card}
    >
      <Icon
        name={isSaved ? 'saved.fill' : 'save'}
        size={GLYPH_SIZE}
        color={isSaved ? brandColors.primary : systemColors.tertiaryLabel}
      />
    </PressableSurface>
  );
}

const SELECTED = { selected: true };
const NOT_SELECTED = { selected: false };

/** The bookmark's width on a row that has none, so the grades of a mixed list stay in one column. */
export function ClimbLaterBookmarkSpace() {
  return <View testID="climb-later-bookmark-space" style={styles.row} />;
}

/**
 * A row's body with the bookmark beside it. Beside, not inside and not over it:
 * the body owns the row's tap, its hold menu and its swipes, and on Android a
 * gesture under an overlapping button would run as well. Give the body
 * `rowBodyBeforeBookmark`, which hands its trailing padding to the bookmark.
 * `isPlain` is for a body with no fill of its own.
 */
export function RowWithBookmark({
  bookmark,
  isPlain = false,
  children,
}: {
  bookmark: ReactNode;
  isPlain?: boolean;
  children: ReactNode;
}) {
  const { systemColors } = useTheme();
  return (
    <View style={[styles.host, isPlain ? null : { backgroundColor: systemColors.secondaryBackground }]}>
      <View style={styles.body}>{children}</View>
      {bookmark}
    </View>
  );
}

/** A card's climb with the bookmark beside it, so a tap on the one never opens the other. */
export function CardClimbWithBookmark({ bookmark, children }: { bookmark: ReactNode; children: ReactNode }) {
  if (!bookmark) {
    return children;
  }
  return (
    <View style={styles.cardClimb}>
      <View style={styles.body}>{children}</View>
      {bookmark}
    </View>
  );
}

const styles = StyleSheet.create({
  host: { flexDirection: 'row', alignItems: 'stretch', paddingEnd: ROW_EDGE },
  body: { flex: 1, minWidth: 0 },
  // The gap is what a card's climb reaches past its own edge to highlight a press.
  cardClimb: { flexDirection: 'row', alignItems: 'center', columnGap: spacing[1] },
  row: {
    width: TOUCH_SIZE,
    minHeight: TOUCH_SIZE,
    marginEnd: -ROW_EDGE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    width: TOUCH_SIZE,
    height: TOUCH_SIZE,
    // The glyph on the card's own padding, as the grade was. The rest of the
    // touch area lies inside: a page of a carousel cuts off what sticks out.
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
});

/** For the body inside `RowWithBookmark`. */
export const { rowBodyBeforeBookmark } = StyleSheet.create({ rowBodyBeforeBookmark: { paddingEnd: 0 } });
