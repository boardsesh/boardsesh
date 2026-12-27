import { useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../providers/theme-provider';
import { cardCorners, spacing } from '../theme/tokens';
import { ROW_GUTTER, artRowTextStart, type ArtSize } from './art-slot';

/** Where an inset-grouped hairline starts: at the text after an art slot, or at the 16pt gutter. */
export const SEPARATOR_INSETS = {
  compact: artRowTextStart('compact'),
  regular: artRowTextStart('regular'),
  large: artRowTextStart('large'),
  gutter: ROW_GUTTER,
} as const satisfies Record<ArtSize | 'gutter', number>;

/** Where a virtualized row sits in its card: rounds the card's ends and drops the last hairline. */
export type InsetGroupedCellPosition = 'first' | 'middle' | 'last' | 'only';

export function insetGroupedPosition(index: number, count: number): InsetGroupedCellPosition {
  if (count === 1) {
    return 'only';
  }
  if (index === 0) {
    return 'first';
  }
  return index === count - 1 ? 'last' : 'middle';
}

export type InsetGroupedCellProps = {
  position: InsetGroupedCellPosition;
  /** Where the hairline under the row starts, as on `InsetGroupedList`. */
  separatorInset?: ArtSize | 'gutter';
  children: ReactNode;
};

/**
 * One row's slice of an inset-grouped card, for a `FlashList` that cannot wrap
 * a section's rows in one `InsetGroupedList` without losing virtualization.
 * The list lays the card out cell by cell: each cell keeps the 16pt screen
 * gutter, the first and last round the card's corners, and every cell but the
 * last draws the hairline under its row. No shadow: a card split across cells
 * can't carry one.
 */
export function InsetGroupedCell({ position, separatorInset = 'regular', children }: InsetGroupedCellProps) {
  const { systemColors } = useTheme();
  const roundTop = position === 'first' || position === 'only';
  const roundBottom = position === 'last' || position === 'only';
  const cellStyle = useMemo(
    () => [
      styles.cell,
      { backgroundColor: systemColors.secondaryGroupedBackground },
      roundTop ? styles.roundTop : null,
      roundBottom ? styles.roundBottom : null,
    ],
    [systemColors.secondaryGroupedBackground, roundTop, roundBottom],
  );
  const separatorStyle = useMemo(
    () => [
      styles.separator,
      { marginStart: SEPARATOR_INSETS[separatorInset], backgroundColor: systemColors.separator },
    ],
    [separatorInset, systemColors.separator],
  );
  return (
    <View style={styles.cellGutter}>
      <View style={cellStyle}>
        {children}
        {roundBottom ? null : <View style={separatorStyle} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  cellGutter: {
    paddingHorizontal: spacing[4],
  },
  cell: {
    overflow: 'hidden',
  },
  roundTop: {
    borderTopLeftRadius: cardCorners.borderRadius,
    borderTopRightRadius: cardCorners.borderRadius,
    borderCurve: cardCorners.borderCurve,
  },
  roundBottom: {
    borderBottomLeftRadius: cardCorners.borderRadius,
    borderBottomRightRadius: cardCorners.borderRadius,
    borderCurve: cardCorners.borderCurve,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
  },
});
