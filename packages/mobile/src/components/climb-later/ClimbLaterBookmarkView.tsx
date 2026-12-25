import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { swipePanelAccessibility } from '../swipe-action-model';

const GLYPH_SIZE = 20;
const TOUCH_SIZE = 44;
/** The row's own trailing padding. The bookmark sits in it, so the grade moves in by 40 pt, not 52. */
const ROW_EDGE = spacing[3];
/**
 * What is left of that padding on the body. Its hold menu lifts the body
 * without the bookmark, and the grade must not touch the edge of that copy.
 */
export const ROW_BODY_END = spacing[2];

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
 * `rowBodyBeforeBookmark`, which hands most of its trailing padding to the bookmark.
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

/**
 * A card's climb with the bookmark beside it, so a tap on the one never opens
 * the other. `bookmarkTop` puts the bookmark by the line with the name and the
 * grade. The text is centred beside the art, so that line sits lower with a
 * short name than with one on two lines: take the middle of the two, which is
 * within 8 pt of both at the default text size. It depends on how many lines
 * the card has around the name. At most 60, or the bookmark makes the card
 * taller.
 */
export function CardClimbWithBookmark({
  bookmark,
  bookmarkTop,
  children,
}: {
  bookmark: ReactNode;
  bookmarkTop: number;
  children: ReactNode;
}) {
  if (!bookmark) {
    return children;
  }
  return (
    <View style={styles.cardClimb}>
      <View style={styles.body}>{children}</View>
      <View style={{ marginTop: bookmarkTop }}>{bookmark}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { flexDirection: 'row', alignItems: 'stretch', paddingEnd: ROW_EDGE },
  body: { flex: 1, minWidth: 0 },
  cardClimb: { flexDirection: 'row', alignItems: 'flex-start' },
  row: {
    width: TOUCH_SIZE,
    minHeight: TOUCH_SIZE,
    marginEnd: -ROW_EDGE,
    // The glyph stands toward the body, by as much as the grade moved. A held
    // row is lifted 8% larger over the bookmark, and with the glyph in the
    // middle a strip of it showed past that copy's edge.
    paddingEnd: 2 * ROW_BODY_END,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    width: TOUCH_SIZE,
    height: TOUCH_SIZE,
    // What a card's climb reaches past its own edge to highlight a press.
    marginStart: spacing[1],
    // The glyph on the card's own padding, as the grade was. The rest of the
    // touch area lies inside: a page of a carousel cuts off what sticks out.
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
});

/** For the body inside `RowWithBookmark`. */
export const { rowBodyBeforeBookmark } = StyleSheet.create({
  rowBodyBeforeBookmark: { paddingEnd: ROW_BODY_END },
});
