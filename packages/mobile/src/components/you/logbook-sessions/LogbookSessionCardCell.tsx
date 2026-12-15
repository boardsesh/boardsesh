// One row's slice of a session's inset grouped card. FlashList cells are
// separate views, so the card is drawn per cell: side margins, the card
// surface, and corners only on the first and last row. Corners come from
// props, so a recycled cell takes its new position's corners on rebind.

import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';
import type { LogbookCardPosition } from './logbook-session-screen-rows';

const CARD_RADIUS = borderRadius.lg;

export const LogbookSessionCardCell = memo(function LogbookSessionCardCell({
  position,
  children,
}: {
  position: LogbookCardPosition;
  children: ReactNode;
}) {
  const { systemColors } = useTheme();
  const top = position === 'first' || position === 'only';
  const bottom = position === 'last' || position === 'only';
  return (
    <View
      style={[
        styles.cell,
        { backgroundColor: systemColors.secondaryBackground },
        top && styles.top,
        bottom && styles.bottom,
      ]}
    >
      {/* The last row's own hairline separator falls outside the clip. */}
      <View style={bottom ? styles.hideTrailingSeparator : null}>{children}</View>
    </View>
  );
});

const styles = StyleSheet.create({
  cell: { marginHorizontal: spacing[4], overflow: 'hidden' },
  top: { borderTopLeftRadius: CARD_RADIUS, borderTopRightRadius: CARD_RADIUS, marginTop: spacing[2] },
  bottom: { borderBottomLeftRadius: CARD_RADIUS, borderBottomRightRadius: CARD_RADIUS },
  hideTrailingSeparator: { marginBottom: -StyleSheet.hairlineWidth },
});
